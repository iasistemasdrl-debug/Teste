-- Webhooks de entrada (Resend, UAZAPI): autenticados por token por organização/fornecedor (guardado só como hash),
-- idempotentes (provider_webhook_events), sem guardar texto de mensagem no registro bruto.
create table public.webhook_tokens (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (provider in ('resend','uazapi')),
  token_hash text not null unique, created_by uuid, created_at timestamptz not null default now(),
  revoked_at timestamptz, last_used_at timestamptz
);
alter table public.webhook_tokens enable row level security;
create policy wt_read on public.webhook_tokens for select to authenticated using (public.has_role(organization_id, array['master_admin','admin']::public.app_role[]));
revoke all on public.webhook_tokens from anon;

create or replace function public.create_webhook_token(org uuid, p_provider text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k text := 'lwh_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  if p_provider not in ('resend','uazapi') then raise exception 'fornecedor inválido'; end if;
  insert into webhook_tokens(organization_id, provider, token_hash, created_by) values (org, p_provider, encode(extensions.digest(k,'sha256'),'hex'), auth.uid());
  perform log_audit(org, 'webhook_token.create', 'webhook', p_provider, '{}');
  return k;
end $$;
create or replace function public.revoke_webhook_token(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select organization_id into o from webhook_tokens where id = p_id;
  if o is null or not has_role(o, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  update webhook_tokens set revoked_at = now() where id = p_id and revoked_at is null;
  perform log_audit(o, 'webhook_token.revoke', 'webhook', p_id::text, '{}');
end $$;

-- Restringe o contato em todos os canais (opt-out/reclamação). Nunca reativa sozinho.
create or replace function public._restrict_contact(p_org uuid, p_contact uuid, p_hashes text[], p_reason text, p_source text) returns void
language plpgsql security definer set search_path = public as $$
declare c contacts; h text;
begin
  select * into c from contacts where id = p_contact and organization_id = p_org;
  if not found then return; end if;
  insert into contact_suppressions(organization_id, contact_id, channel, identifier_hash, reason, source) values (p_org, p_contact, 'all', null, p_reason, p_source);
  foreach h in array coalesce(p_hashes, '{}') loop
    insert into contact_suppressions(organization_id, contact_id, channel, identifier_hash, reason, source) values (p_org, p_contact, 'all', h, p_reason, p_source);
  end loop;
  update contacts set status = 'do_not_contact' where id = p_contact;
  if c.stage <> 'encerrado' then
    update contacts set stage = 'encerrado' where id = p_contact;
    insert into pipeline_events(organization_id, contact_id, from_stage, to_stage, actor, source) values (p_org, p_contact, c.stage, 'encerrado', 'webhook', 'system');
  end if;
  update campaign_contacts set state = 'cancelled' where contact_id = p_contact and state in ('pending','scheduled');
  insert into audit_events(organization_id, actor_type, actor_id, action, entity_type, entity_id, result, details)
    values (p_org, 'provider', p_source, 'contact.no_contact', 'contact', p_contact::text, 'ok', jsonb_build_object('reason', p_reason));
end $$;
revoke all on function public._restrict_contact(uuid,uuid,text[],text,text) from public, anon, authenticated;

-- Proteção automática: 3 reclamações de e-mail em 24 h abrem o disjuntor do canal e registram incidente.
create or replace function public._check_email_complaints(p_org uuid) returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  select count(*) into n from channel_health_metrics where organization_id = p_org and channel = 'email' and metric = 'complaint' and recorded_at > now() - interval '24 hours';
  if n >= 3 and not exists (select 1 from circuit_breakers where organization_id = p_org and scope = 'channel' and key = 'email' and state = 'open') then
    insert into circuit_breakers(organization_id, scope, key, state, reason, changed_by) values (p_org, 'channel', 'email', 'open', 'Suspensão automática: ' || n || ' reclamações em 24 h', 'sistema')
      on conflict (organization_id, scope, key) do update set state = 'open', reason = excluded.reason, changed_by = 'sistema', changed_at = now();
    insert into circuit_breaker_events(organization_id, scope, key, from_state, to_state, reason, actor) values (p_org, 'channel', 'email', 'closed', 'open', 'Suspensão automática: ' || n || ' reclamações em 24 h', 'sistema');
    insert into operational_incidents(organization_id, severity, channel, provider, description, evidence, impact, actions_taken)
      values (p_org, 'high', 'email', 'resend', 'Reclamações de spam acima do limite', jsonb_build_object('complaints_24h', n), 'Envios de e-mail suspensos', 'Disjuntor do canal e-mail aberto automaticamente; retomada exige administrador e justificativa');
  end if;
end $$;
revoke all on function public._check_email_complaints(uuid) from public, anon, authenticated;

create or replace function public.webhook_ingest(p_org uuid, p_provider text, p_token text, p_event jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare t webhook_tokens; kind text := p_event->>'kind'; eid text := p_event->>'event_id'; msg conversation_messages; jb jobs; ct uuid; cv uuid; ph text; em text; ins int; mid uuid; res jsonb := '{}';
begin
  select * into t from webhook_tokens where token_hash = encode(extensions.digest(coalesce(p_token,''),'sha256'),'hex') and revoked_at is null and organization_id = p_org and provider = p_provider;
  if not found then raise exception 'token inválido'; end if;
  update webhook_tokens set last_used_at = now() where id = t.id;
  if coalesce(eid,'') = '' then raise exception 'evento sem id'; end if;
  insert into provider_webhook_events(organization_id, provider, external_event_id, payload) values (p_org, p_provider, eid, p_event - 'text' - 'phone' - 'phone_hash' - 'email_hash') on conflict do nothing;
  get diagnostics ins = row_count;
  if ins = 0 then return jsonb_build_object('duplicate', true); end if;

  if kind in ('email.delivered','email.bounced','email.complained','wa.status') then
    select * into jb from jobs where organization_id = p_org and result->>'provider_id' = coalesce(p_event->>'provider_message_id','-') limit 1;
    if found then select * into msg from conversation_messages where id = (jb.payload->>'message_id')::uuid; end if;
  end if;

  if kind = 'email.delivered' and msg.id is not null then update conversation_messages set delivery_status = 'delivered' where id = msg.id and delivery_status = 'sent';
  elsif kind = 'wa.status' and msg.id is not null then
    update conversation_messages set delivery_status = case when p_event->>'status' = 'failed' then 'failed' else 'delivered' end where id = msg.id and delivery_status in ('sent','delivered');
  elsif kind = 'email.bounced' then
    if msg.id is not null then update conversation_messages set delivery_status = 'failed' where id = msg.id; end if;
    update contact_emails set valid = false, verification_status = 'bounced' where organization_id = p_org and lower(email) = lower(coalesce(p_event->>'to',''));
    insert into channel_health_metrics(organization_id, channel, resource, metric, value, source) values (p_org, 'email', 'resend', 'bounce', 1, 'webhook resend');
  elsif kind = 'email.complained' then
    select contact_id into ct from contact_emails where organization_id = p_org and lower(email) = lower(coalesce(p_event->>'to','')) limit 1;
    insert into channel_health_metrics(organization_id, channel, resource, metric, value, source) values (p_org, 'email', 'resend', 'complaint', 1, 'webhook resend');
    if ct is not null then perform _restrict_contact(p_org, ct, case when p_event->>'email_hash' is null then '{}' else array[p_event->>'email_hash'] end, 'reclamação de spam (provedor de e-mail)', 'webhook resend'); end if;
    perform _check_email_complaints(p_org);
  elsif kind = 'wa.inbound' then
    ph := p_event->>'phone';
    select contact_id into ct from contact_phones where organization_id = p_org and e164 = ph limit 1;
    if ct is null then
      res := jsonb_build_object('unmatched', true);
    else
      select id into cv from conversations where contact_id = ct and channel = 'whatsapp' and status = 'open' limit 1;
      if cv is null then insert into conversations(organization_id, contact_id, channel, last_message_at) values (p_org, ct, 'whatsapp', now()) returning id into cv; end if;
      insert into conversation_messages(organization_id, conversation_id, direction, author, body, external_id, delivery_status)
        values (p_org, cv, 'in', 'contato', left(coalesce(p_event->>'text',''), 4000), 'wa:' || coalesce(p_event->>'provider_message_id', eid), 'recorded') on conflict do nothing returning id into mid;
      update conversations set last_message_at = now() where id = cv;
      if mid is not null and (p_event->>'optout')::boolean is true then
        perform _restrict_contact(p_org, ct, case when p_event->>'phone_hash' is null then '{}' else array[p_event->>'phone_hash'] end, 'pedido de não contato por mensagem', 'webhook uazapi');
        insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status) values (p_org, cv, 'internal', 'sistema', 'Pedido de não contato detectado: contato restrito em todos os canais.', 'recorded');
      end if;
      res := jsonb_build_object('conversation', cv, 'optout', coalesce((p_event->>'optout')::boolean, false));
    end if;
  end if;
  update provider_webhook_events set processed_at = now() where provider = p_provider and external_event_id = eid;
  return res;
end $$;

do $$
declare f text;
begin
  execute 'revoke all on function public.webhook_ingest(uuid,text,text,jsonb) from public';
  execute 'grant execute on function public.webhook_ingest(uuid,text,text,jsonb) to anon, authenticated';
  foreach f in array array['create_webhook_token(uuid,text)','revoke_webhook_token(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
