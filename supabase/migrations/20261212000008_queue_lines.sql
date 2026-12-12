-- Fila persistente (Postgres, leases, retries, DLQ), chaves do worker e cadastro de linhas (WhatsApp/SIP) no sistema.
-- Sem Redis nesta etapa: a fila é uma tabela com SKIP LOCKED; trocar por BullMQ é decisão futura (ver ARCHITECTURE.md).

create table public.channel_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('whatsapp','sip')),
  label text not null, e164 text,
  settings jsonb not null default '{}',           -- só dados não secretos (host, usuário, subdomínio…)
  secret_id uuid,                                  -- Supabase Vault (token da instância / senha SIP)
  status text not null default 'untested' check (status in ('untested','connected','failed')),
  last_checked_at timestamptz, last_error text,
  enabled boolean not null default false,
  daily_limit int not null default 60 check (daily_limit between 1 and 5000),
  created_at timestamptz not null default now(),
  unique (organization_id, kind, label)
);
alter table public.channel_lines enable row level security;
create policy lines_read on public.channel_lines for select to authenticated using (public.is_member(organization_id));
revoke all on public.channel_lines from anon;
-- escrita somente via RPC (security definer); sem política de escrita.

create table public.worker_keys (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  label text not null, key_hash text not null unique,
  created_by uuid, created_at timestamptz not null default now(),
  revoked_at timestamptz, last_seen_at timestamptz, last_info jsonb not null default '{}'
);
alter table public.worker_keys enable row level security;
create policy wk_read on public.worker_keys for select to authenticated using (public.has_role(organization_id, array['master_admin','admin','supervisor']::public.app_role[]));
revoke all on public.worker_keys from anon;

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  queue text not null check (queue in ('email','whatsapp','voice','system')),
  kind text not null, payload jsonb not null default '{}',
  idempotency_key text not null,
  trace_id uuid not null default gen_random_uuid(),
  status text not null default 'queued' check (status in ('queued','leased','done','dead','blocked','cancelled')),
  attempts int not null default 0, max_attempts int not null default 5,
  run_at timestamptz not null default now(), lease_until timestamptz, leased_by uuid,
  last_error text, result jsonb, created_at timestamptz not null default now(), finished_at timestamptz,
  unique (organization_id, idempotency_key)
);
create index jobs_claim_idx on public.jobs (queue, status, run_at);
alter table public.jobs enable row level security;
create policy jobs_read on public.jobs for select to authenticated using (public.is_member(organization_id));
revoke all on public.jobs from anon;

-- Enfileira envio quando uma mensagem humana de e-mail/WhatsApp fica "queued".
create or replace function public.trg_enqueue_message() returns trigger language plpgsql security definer set search_path = public as $$
declare ch text;
begin
  if new.direction = 'out' and new.delivery_status = 'queued' then
    select channel into ch from conversations where id = new.conversation_id;
    if ch in ('email','whatsapp') then
      insert into jobs(organization_id, queue, kind, payload, idempotency_key)
      values (new.organization_id, ch, 'message.send', jsonb_build_object('message_id', new.id), 'msg:' || new.id)
      on conflict do nothing;
    end if;
  end if;
  return new;
end $$;
create trigger enqueue_message after insert on public.conversation_messages for each row execute function public.trg_enqueue_message();

-- ===== Chaves do worker =====
create or replace function public.create_worker_key(org uuid, p_label text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text := 'lwk_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  insert into worker_keys(organization_id, label, key_hash, created_by)
    values (org, left(coalesce(nullif(trim(p_label),''),'worker'),60), encode(extensions.digest(k,'sha256'),'hex'), auth.uid());
  perform log_audit(org, 'worker_key.create', 'worker_key', null, '{}');
  return k;                                       -- única vez em que a chave aparece
end $$;
create or replace function public.revoke_worker_key(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select organization_id into o from worker_keys where id = p_id;
  if o is null or not has_role(o, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  update worker_keys set revoked_at = now() where id = p_id and revoked_at is null;
  perform log_audit(o, 'worker_key.revoke', 'worker_key', p_id::text, '{}');
end $$;

create or replace function public._wk(p_key text) returns worker_keys
language plpgsql security definer set search_path = public, extensions as $$
declare w worker_keys;
begin
  select * into w from worker_keys where key_hash = encode(extensions.digest(coalesce(p_key,''),'sha256'),'hex') and revoked_at is null;
  if not found then raise exception 'chave do worker inválida'; end if;
  return w;
end $$;
revoke all on function public._wk(text) from public, anon, authenticated;

create or replace function public.worker_heartbeat(p_key text, p_info jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare w worker_keys;
begin w := _wk(p_key); update worker_keys set last_seen_at = now(), last_info = coalesce(p_info,'{}') where id = w.id; end $$;

-- ===== Fila =====
create or replace function public.enqueue_job(org uuid, p_queue text, p_kind text, p_payload jsonb, p_idem text, p_run_at timestamptz default now()) returns uuid
language plpgsql security definer set search_path = public as $$
declare id uuid;
begin
  if not has_role(org, array['master_admin','admin','supervisor','operator']::app_role[]) then raise exception 'não autorizado'; end if;
  insert into jobs(organization_id, queue, kind, payload, idempotency_key, run_at) values (org, p_queue, p_kind, coalesce(p_payload,'{}'), p_idem, coalesce(p_run_at, now()))
  on conflict (organization_id, idempotency_key) do nothing returning jobs.id into id;
  return id;                                       -- null = duplicado ignorado
end $$;

create or replace function public.worker_claim(p_key text, p_queue text, p_limit int default 5, p_lease_s int default 120) returns setof jobs
language plpgsql security definer set search_path = public as $$
declare w worker_keys;
begin
  w := _wk(p_key);
  update worker_keys set last_seen_at = now() where id = w.id;
  return query
  with c as (
    select j.id from jobs j
    where j.organization_id = w.organization_id and j.queue = p_queue
      and ((j.status = 'queued' and j.run_at <= now()) or (j.status = 'leased' and j.lease_until < now()))
    order by j.run_at limit greatest(1, least(p_limit, 20)) for update skip locked)
  update jobs j set status = 'leased', lease_until = now() + make_interval(secs => greatest(10, least(p_lease_s, 900))), leased_by = w.id, attempts = j.attempts + 1
  from c where j.id = c.id returning j.*;
end $$;

create or replace function public._job_for(p_key text, p_job uuid) returns jobs
language plpgsql security definer set search_path = public as $$
declare w worker_keys; j jobs;
begin
  w := _wk(p_key);
  select * into j from jobs where id = p_job and organization_id = w.organization_id and status = 'leased' and leased_by = w.id;
  if not found then raise exception 'job não pertence a este worker'; end if;
  return j;
end $$;
revoke all on function public._job_for(text,uuid) from public, anon, authenticated;

create or replace function public._audit_worker(j jobs, p_action text, p_result text, p_details jsonb) returns void
language sql security definer set search_path = public as $$
  insert into audit_events(organization_id, trace_id, actor_type, actor_id, action, entity_type, entity_id, result, details)
  values (j.organization_id, j.trace_id, 'system', 'worker', p_action, 'job', j.id::text, p_result, coalesce(p_details,'{}'));
$$;
revoke all on function public._audit_worker(jobs,text,text,jsonb) from public, anon, authenticated;

create or replace function public._set_msg(p_job jobs, p_status text) returns void
language sql security definer set search_path = public as $$
  update conversation_messages set delivery_status = p_status where id = (p_job.payload->>'message_id')::uuid and p_job.kind = 'message.send';
$$;
revoke all on function public._set_msg(jobs,text) from public, anon, authenticated;

create or replace function public.worker_complete(p_key text, p_job uuid, p_result jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare j jobs;
begin
  j := _job_for(p_key, p_job);
  update jobs set status = 'done', result = coalesce(p_result,'{}'), finished_at = now(), lease_until = null, last_error = null where id = j.id;
  perform _set_msg(j, 'sent');
  perform _audit_worker(j, 'job.done', 'ok', jsonb_build_object('queue', j.queue, 'kind', j.kind, 'attempts', j.attempts, 'provider_id', p_result->>'provider_id'));
end $$;

-- transient=true: tenta de novo com backoff até max_attempts, depois vai para a DLQ (status dead).
-- transient=false: vai direto para dead (falha definitiva ou resultado incerto, que exige revisão humana).
create or replace function public.worker_fail(p_key text, p_job uuid, p_error text, p_transient boolean) returns text
language plpgsql security definer set search_path = public as $$
declare j jobs; st text;
begin
  j := _job_for(p_key, p_job);
  if p_transient and j.attempts < j.max_attempts then
    update jobs set status = 'queued', lease_until = null, leased_by = null, last_error = left(p_error, 300),
      run_at = now() + make_interval(secs => least(3600, 30 * power(2, j.attempts - 1)::int)) where id = j.id;
    st := 'queued';
  else
    update jobs set status = 'dead', finished_at = now(), lease_until = null, last_error = left(p_error, 300) where id = j.id;
    perform _set_msg(j, 'failed'); st := 'dead';
  end if;
  perform _audit_worker(j, 'job.fail', 'error', jsonb_build_object('transient', p_transient, 'attempts', j.attempts, 'to', st, 'error', left(p_error, 200)));
  return st;
end $$;

create or replace function public.worker_defer(p_key text, p_job uuid, p_reason text, p_secs int default 300) returns void
language plpgsql security definer set search_path = public as $$
declare j jobs;
begin
  j := _job_for(p_key, p_job);
  update jobs set status = 'queued', lease_until = null, leased_by = null, attempts = greatest(0, attempts - 1), last_error = left(p_reason, 300),
    run_at = now() + make_interval(secs => greatest(30, least(p_secs, 3600))) where id = j.id;
end $$;

create or replace function public.worker_block(p_key text, p_job uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare j jobs;
begin
  j := _job_for(p_key, p_job);
  update jobs set status = 'blocked', finished_at = now(), lease_until = null, last_error = left(p_reason, 300) where id = j.id;
  perform _set_msg(j, 'failed');
  perform _audit_worker(j, 'job.blocked', 'denied', jsonb_build_object('reason', left(p_reason, 200)));
end $$;

-- Revalida TUDO imediatamente antes do envio: restrição do contato, disjuntores, integração ativa, linha disponível.
-- Devolve também o segredo necessário (somente ao worker autenticado; leitura auditada).
create or replace function public.worker_precheck(p_key text, p_job uuid) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare j jobs; m conversation_messages; v conversations; ct contacts; prov text; ic integration_configs; ln channel_lines; dest text; sec text; used int; fromaddr text;
begin
  j := _job_for(p_key, p_job);
  if j.kind <> 'message.send' then return jsonb_build_object('action','block','reason','tipo de job desconhecido'); end if;
  select * into m from conversation_messages where id = (j.payload->>'message_id')::uuid;
  if not found or m.delivery_status <> 'queued' then return jsonb_build_object('action','block','reason','mensagem não está mais pendente'); end if;
  select * into v from conversations where id = m.conversation_id;
  select * into ct from contacts where id = v.contact_id;
  if ct.status = 'do_not_contact' or exists (select 1 from contact_suppressions s where s.contact_id = ct.id) then
    return jsonb_build_object('action','block','reason','contato com restrição de contato'); end if;
  prov := case v.channel when 'email' then 'resend' else 'uazapi' end;
  if exists (select 1 from circuit_breakers b where b.organization_id = j.organization_id and b.state = 'open'
             and (b.scope = 'organization' or (b.scope = 'channel' and b.key = v.channel) or (b.scope = 'provider' and b.key = prov))) then
    return jsonb_build_object('action','defer','reason','disjuntor aberto'); end if;
  select * into ic from integration_configs where organization_id = j.organization_id and provider = prov;
  if not found or not ic.enabled then return jsonb_build_object('action','defer','reason','integração ' || prov || ' não está ativa'); end if;

  if v.channel = 'email' then
    select email into dest from contact_emails where contact_id = ct.id and valid order by created_at limit 1;
    if dest is null then return jsonb_build_object('action','block','reason','sem e-mail válido'); end if;
    fromaddr := ic.settings->>'from';
    if fromaddr is null or fromaddr = '' then return jsonb_build_object('action','defer','reason','remetente (from) do Resend não configurado'); end if;
    select ds.decrypted_secret into sec from vault.decrypted_secrets ds where ds.id = ic.secret_id;
    perform _audit_worker(j, 'secret.read', 'ok', jsonb_build_object('provider', prov));
    return jsonb_build_object('action','send','channel','email','to',dest,'from',fromaddr,'subject','Reis Lobo - DRL','body',m.body,'secret',sec);
  else
    select e164 into dest from contact_phones where contact_id = ct.id and valid order by created_at limit 1;
    if dest is null then return jsonb_build_object('action','block','reason','sem telefone válido'); end if;
    select l.* into ln from channel_lines l
      where l.organization_id = j.organization_id and l.kind = 'whatsapp' and l.enabled and l.status = 'connected'
        and (select count(*) from jobs x where x.organization_id = l.organization_id and x.status = 'done' and x.result->>'line_id' = l.id::text and x.finished_at >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') < l.daily_limit
      order by (select count(*) from jobs x where x.result->>'line_id' = l.id::text and x.status = 'done' and x.finished_at > now() - interval '1 day') limit 1;
    if not found then return jsonb_build_object('action','defer','reason','nenhuma linha WhatsApp conectada com limite diário disponível'); end if;
    select ds.decrypted_secret into sec from vault.decrypted_secrets ds where ds.id = ln.secret_id;
    perform _audit_worker(j, 'secret.read', 'ok', jsonb_build_object('provider', prov, 'line_id', ln.id));
    return jsonb_build_object('action','send','channel','whatsapp','to',dest,'body',m.body,'line_id',ln.id,'subdomain',ln.settings->>'subdomain','secret',sec);
  end if;
end $$;

do $$
declare f text;
begin
  foreach f in array array['worker_heartbeat(text,jsonb)','worker_claim(text,text,int,int)','worker_complete(text,uuid,jsonb)','worker_fail(text,uuid,text,boolean)','worker_defer(text,uuid,text,int)','worker_block(text,uuid,text)','worker_precheck(text,uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);   -- autenticadas pela chave do worker
  end loop;
  foreach f in array array['create_worker_key(uuid,text)','revoke_worker_key(uuid)','enqueue_job(uuid,text,text,jsonb,text,timestamptz)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ===== Linhas (WhatsApp / SIP) cadastradas no sistema =====
create or replace function public.save_line(org uuid, p_id uuid, p_kind text, p_label text, p_e164 text, p_settings jsonb, p_secret text, p_daily_limit int default 60) returns uuid
language plpgsql security definer set search_path = public, vault as $$
declare cur channel_lines; lid uuid := p_id; sid uuid;
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  if p_kind not in ('whatsapp','sip') then raise exception 'tipo inválido'; end if;
  if coalesce(length(trim(p_label)),0) < 2 then raise exception 'informe um nome para a linha'; end if;
  if lid is not null then
    select * into cur from channel_lines where id = lid and organization_id = org;
    if not found then raise exception 'linha não encontrada'; end if;
    sid := cur.secret_id;
  end if;
  if p_secret is not null and p_secret <> '' then
    if sid is not null then perform vault.update_secret(sid, p_secret);
    else sid := vault.create_secret(p_secret, 'lara:' || org || ':line:' || gen_random_uuid(), 'segredo de linha'); end if;
  end if;
  if lid is null then
    insert into channel_lines(organization_id, kind, label, e164, settings, secret_id, daily_limit)
      values (org, p_kind, trim(p_label), nullif(trim(p_e164),''), coalesce(p_settings,'{}'), sid, coalesce(p_daily_limit,60)) returning id into lid;
  else
    update channel_lines set label = trim(p_label), e164 = nullif(trim(p_e164),''), settings = coalesce(p_settings,'{}'), secret_id = sid,
      daily_limit = coalesce(p_daily_limit, daily_limit), status = 'untested', last_error = null, enabled = false where id = lid;
  end if;
  perform log_audit(org, 'line.save', 'line', lid::text, jsonb_build_object('kind', p_kind, 'secret_changed', coalesce(p_secret,'') <> ''));
  return lid;
end $$;

create or replace function public.get_line_secret(org uuid, p_id uuid) returns text
language plpgsql security definer set search_path = public, vault as $$
declare s text;
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  select ds.decrypted_secret into s from channel_lines l join vault.decrypted_secrets ds on ds.id = l.secret_id where l.id = p_id and l.organization_id = org;
  perform log_audit(org, 'line.secret_read', 'line', p_id::text, '{}');
  return s;
end $$;

create or replace function public.record_line_check(org uuid, p_id uuid, p_ok boolean, p_message text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  update channel_lines set status = case when p_ok then 'connected' else 'failed' end, last_checked_at = now(), last_error = case when p_ok then null else left(p_message, 200) end,
    enabled = case when p_ok then enabled else false end where id = p_id and organization_id = org;
  perform log_audit(org, 'line.check', 'line', p_id::text, jsonb_build_object('ok', p_ok));
end $$;

create or replace function public.set_line_enabled(org uuid, p_id uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = public as $$
declare l channel_lines;
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  select * into l from channel_lines where id = p_id and organization_id = org;
  if not found then raise exception 'linha não encontrada'; end if;
  if p_enabled and l.status <> 'connected' then raise exception 'só é possível ativar uma linha com conexão testada'; end if;
  update channel_lines set enabled = p_enabled where id = p_id;
  perform log_audit(org, case when p_enabled then 'line.enable' else 'line.disable' end, 'line', p_id::text, '{}');
end $$;

do $$
declare f text;
begin
  foreach f in array array['save_line(uuid,uuid,text,text,text,jsonb,text,int)','get_line_secret(uuid,uuid)','record_line_check(uuid,uuid,boolean,text)','set_line_enabled(uuid,uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
