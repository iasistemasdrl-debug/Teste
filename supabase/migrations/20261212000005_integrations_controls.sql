-- Integrações: segredos no Supabase Vault; leitura exclusiva de administradores e sempre auditada
alter table public.integration_configs add column if not exists secret_id uuid;
alter table public.integration_configs drop column if exists secret_enc;

create or replace function public.save_integration(org uuid, p_provider text, p_settings jsonb, p_secret text default null)
returns void language plpgsql security definer set search_path = public, vault as $$
declare cfg integration_configs; sid uuid;
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  select * into cfg from integration_configs where organization_id = org and provider = p_provider;
  sid := cfg.secret_id;
  if p_secret is not null and p_secret <> '' then
    if sid is not null then perform vault.update_secret(sid, p_secret);
    else sid := vault.create_secret(p_secret, 'lara:' || org || ':' || p_provider, 'segredo de integração'); end if;
  end if;
  insert into integration_configs(organization_id, provider, settings, secret_id, status, enabled)
    values (org, p_provider, coalesce(p_settings,'{}'), sid, 'untested', false)
  on conflict (organization_id, provider) do update
    set settings = excluded.settings, secret_id = excluded.secret_id, status = 'untested', last_error = null, enabled = false;
  perform log_audit(org, 'integration.save', 'integration', p_provider, jsonb_build_object('secret_changed', coalesce(p_secret,'') <> ''));
end $$;

create or replace function public.get_integration_secret(org uuid, p_provider text) returns text
language plpgsql security definer set search_path = public, vault as $$
declare s text;
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  select ds.decrypted_secret into s from integration_configs c join vault.decrypted_secrets ds on ds.id = c.secret_id
    where c.organization_id = org and c.provider = p_provider;
  perform log_audit(org, 'integration.secret_read', 'integration', p_provider, '{}');
  return s;
end $$;

create or replace function public.list_integrations(org uuid)
returns table(provider text, enabled boolean, settings jsonb, status text, last_checked_at timestamptz, last_error text, has_secret boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(org) then raise exception 'não autorizado'; end if;
  return query select c.provider, c.enabled, c.settings, c.status, c.last_checked_at, c.last_error, c.secret_id is not null
    from integration_configs c where c.organization_id = org;
end $$;

create or replace function public.record_integration_check(org uuid, p_provider text, p_ok boolean, p_message text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  update integration_configs set status = case when p_ok then 'connected' else 'error' end, last_checked_at = now(),
    last_error = case when p_ok then null else left(p_message, 300) end, enabled = case when p_ok then enabled else false end
    where organization_id = org and provider = p_provider;
  insert into channel_health_metrics(organization_id, channel, resource, metric, value, source)
    values (org, 'integration', p_provider, 'connection_ok', case when p_ok then 1 else 0 end, 'teste manual de conexão');
  perform log_audit(org, 'integration.test', 'integration', p_provider, jsonb_build_object('ok', p_ok, 'message', left(coalesce(p_message,''), 200)));
end $$;

create or replace function public.set_integration_enabled(org uuid, p_provider text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  if p_enabled and not exists (select 1 from integration_configs where organization_id = org and provider = p_provider and status = 'connected') then
    raise exception 'só é possível ativar uma integração com conexão testada';
  end if;
  update integration_configs set enabled = p_enabled where organization_id = org and provider = p_provider;
  perform log_audit(org, 'integration.' || case when p_enabled then 'enable' else 'disable' end, 'integration', p_provider, '{}');
end $$;

-- Controle por canal/fornecedor/campanha: qualquer supervisor pode PARAR; só admin RETOMA (com motivo)
create or replace function public.set_breaker(org uuid, p_scope text, p_key text, p_open boolean, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare prev text;
begin
  if p_scope not in ('organization','channel','provider','campaign') then raise exception 'escopo inválido'; end if;
  if p_open and not has_role(org, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'não autorizado'; end if;
  if not p_open and not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'somente administrador retoma'; end if;
  if coalesce(length(trim(p_reason)),0) < 5 then raise exception 'informe o motivo'; end if;
  select state into prev from circuit_breakers where organization_id = org and scope = p_scope and key = p_key;
  insert into circuit_breakers(organization_id, scope, key, state, reason, changed_by)
    values (org, p_scope, p_key, case when p_open then 'open' else 'closed' end, p_reason, auth.uid()::text)
  on conflict (organization_id, scope, key) do update set state = excluded.state, reason = excluded.reason, changed_by = excluded.changed_by, changed_at = now();
  insert into circuit_breaker_events(organization_id, scope, key, from_state, to_state, reason, actor)
    values (org, p_scope, p_key, prev, case when p_open then 'open' else 'closed' end, p_reason, auth.uid()::text);
  if p_open and p_scope = 'campaign' then update campaigns set status = 'suspended' where id::text = p_key and organization_id = org and status = 'running'; end if;
  perform log_audit(org, case when p_open then 'breaker.open' else 'breaker.close' end, p_scope, p_key, jsonb_build_object('reason', p_reason));
end $$;

do $$
declare f text;
begin
  foreach f in array array['save_integration(uuid,text,jsonb,text)','get_integration_secret(uuid,text)','list_integrations(uuid)','record_integration_check(uuid,text,boolean,text)','set_integration_enabled(uuid,text,boolean)','set_breaker(uuid,text,text,boolean,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
