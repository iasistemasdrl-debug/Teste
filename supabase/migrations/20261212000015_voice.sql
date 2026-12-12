-- Voz/SIP: ligações, travas de proteção e contrato com o gateway de telefonia (processo separado; Supabase Edge não faz SIP/RTP).
create table public.calls (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  job_id uuid, contact_id uuid references public.contacts(id) on delete set null, campaign_id uuid references public.campaigns(id) on delete set null,
  line_id uuid references public.channel_lines(id) on delete set null,
  status text not null default 'dialing' check (status in ('dialing','ringing','answered','completed','no_answer','busy','failed','voicemail')),
  outcome text check (outcome in ('none','interested','not_interested','callback','optout','wrong_number','handoff')),
  provider_call_id text, hangup_cause text, started_at timestamptz not null default now(), answered_at timestamptz, ended_at timestamptz, duration_s int,
  created_at timestamptz not null default now()
);
create index calls_org_idx on public.calls (organization_id, created_at desc);
create index calls_line_day_idx on public.calls (line_id, started_at);
create index calls_contact_idx on public.calls (contact_id, campaign_id);
alter table public.calls enable row level security;
revoke all on public.calls from anon;
create policy calls_read on public.calls for select to authenticated using (public.has_role(organization_id, array['master_admin','admin','supervisor','operator']::public.app_role[]));

-- Enfileirar ligação (supervisor+). Não liga para quem tem restrição nem sem telefone válido; no máximo 1 pedido por contato/campanha/hora.
create or replace function public.enqueue_call(org uuid, p_contact uuid, p_campaign uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare ct contacts; jid uuid;
begin
  if not has_role(org, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'não autorizado'; end if;
  select * into ct from contacts where id = p_contact and organization_id = org;
  if not found then raise exception 'contato não encontrado'; end if;
  if ct.status = 'do_not_contact' or exists (select 1 from contact_suppressions s where s.contact_id = ct.id) then raise exception 'contato com restrição de contato'; end if;
  if not exists (select 1 from contact_phones where contact_id = ct.id and valid) then raise exception 'contato sem telefone válido'; end if;
  insert into jobs(organization_id, queue, kind, payload, idempotency_key)
  values (org, 'voice', 'call.dial', jsonb_build_object('contact_id', p_contact, 'campaign_id', p_campaign), 'call:' || p_contact || ':' || coalesce(p_campaign::text,'-') || ':' || to_char(now() at time zone 'utc','YYYYMMDDHH24'))
  on conflict (organization_id, idempotency_key) do nothing returning jobs.id into jid;
  perform log_audit(org, 'call.enqueue', 'contact', p_contact::text, jsonb_build_object('duplicate', jid is null));
  return jid;
end $$;

-- Teste de registro SIP (admin): quem executa é o gateway.
create or replace function public.request_line_test(org uuid, p_line uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare l channel_lines; jid uuid;
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  select * into l from channel_lines where id = p_line and organization_id = org and kind = 'sip';
  if not found then raise exception 'linha SIP não encontrada'; end if;
  insert into jobs(organization_id, queue, kind, payload, idempotency_key, max_attempts)
  values (org, 'voice', 'sip.test', jsonb_build_object('line_id', p_line), 'siptest:' || p_line || ':' || extract(epoch from date_trunc('minute', now()))::bigint, 2)
  on conflict (organization_id, idempotency_key) do nothing returning jobs.id into jid;
  perform log_audit(org, 'line.test_requested', 'line', p_line::text, '{}');
  return jid;
end $$;

create or replace function public.worker_sip_test_context(p_key text, p_job uuid) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare j jobs; l channel_lines; sec text;
begin
  j := _job_for(p_key, p_job);
  if j.kind <> 'sip.test' then return jsonb_build_object('action','block','reason','tipo de job desconhecido'); end if;
  select * into l from channel_lines where id = (j.payload->>'line_id')::uuid and organization_id = j.organization_id and kind = 'sip';
  if not found then return jsonb_build_object('action','block','reason','linha não encontrada'); end if;
  select ds.decrypted_secret into sec from vault.decrypted_secrets ds where ds.id = l.secret_id;
  perform _audit_worker(j, 'secret.read', 'ok', jsonb_build_object('line_id', l.id, 'purpose', 'sip.test'));
  return jsonb_build_object('action','test','line_id', l.id, 'host', l.settings->>'host', 'port', coalesce((l.settings->>'port')::int, 5060), 'transport', coalesce(l.settings->>'transport','udp'), 'username', l.settings->>'username', 'secret', sec);
end $$;

create or replace function public.worker_line_check(p_key text, p_job uuid, p_ok boolean, p_message text) returns void
language plpgsql security definer set search_path = public as $$
declare j jobs; lid uuid;
begin
  j := _job_for(p_key, p_job); lid := (j.payload->>'line_id')::uuid;
  update channel_lines set status = case when p_ok then 'connected' else 'failed' end, last_checked_at = now(), last_error = case when p_ok then null else left(p_message, 200) end,
    enabled = case when p_ok then enabled else false end where id = lid and organization_id = j.organization_id;
  update jobs set status = 'done', result = jsonb_build_object('ok', p_ok), finished_at = now(), lease_until = null where id = j.id;
  perform _audit_worker(j, 'line.check', case when p_ok then 'ok' else 'error' end, jsonb_build_object('line_id', lid, 'ok', p_ok));
end $$;

-- Antes de discar: revalida tudo no banco (restrição, disjuntores, janela de horário, linha, limite diário, canais simultâneos, ritmo).
create or replace function public.worker_call_precheck(p_key text, p_job uuid) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare j jobs; ct contacts; cp campaigns; ln channel_lines; dest text; sec text; lid uuid; cid uuid; wstart time := '09:00'; wend time := '20:00'; nowl time; secs int; prev calls; cpid uuid;
begin
  j := _job_for(p_key, p_job);
  if j.kind <> 'call.dial' then return jsonb_build_object('action','block','reason','tipo de job desconhecido'); end if;
  -- reentrega após queda: a ligação anterior pode ter sido feita; NÃO rediscar automaticamente
  select * into prev from calls where job_id = j.id and status in ('dialing','ringing','answered') order by created_at desc limit 1;
  if found then
    update calls set status = 'failed', hangup_cause = 'gateway interrompido (resultado incerto)', ended_at = now() where id = prev.id;
    return jsonb_build_object('action','block','reason','ligação anterior com resultado incerto; não rediscada automaticamente');
  end if;
  select * into ct from contacts where id = (j.payload->>'contact_id')::uuid and organization_id = j.organization_id;
  if not found then return jsonb_build_object('action','block','reason','contato não encontrado'); end if;
  if ct.status = 'do_not_contact' or exists (select 1 from contact_suppressions s where s.contact_id = ct.id) then return jsonb_build_object('action','block','reason','contato com restrição de contato'); end if;
  if exists (select 1 from circuit_breakers b where b.organization_id = j.organization_id and b.state = 'open' and (b.scope = 'organization' or (b.scope = 'channel' and b.key = 'voice') or (b.scope = 'provider' and b.key = 'sip'))) then
    return jsonb_build_object('action','defer','reason','disjuntor aberto','retry_s',120); end if;
  if (j.payload->>'campaign_id') is not null then
    select * into cp from campaigns where id = (j.payload->>'campaign_id')::uuid and organization_id = j.organization_id;
    if found then
      if cp.status <> 'running' then return jsonb_build_object('action','defer','reason','campanha não está ativa','retry_s',300); end if;
      cpid := cp.id; wstart := cp.window_start; wend := cp.window_end;
    end if;
  end if;
  nowl := (now() at time zone 'America/Sao_Paulo')::time;
  if nowl < wstart or nowl >= wend then
    secs := case when nowl < wstart then extract(epoch from (wstart - nowl)) else extract(epoch from (interval '24 hours' - (nowl - wstart))) end::int;
    return jsonb_build_object('action','defer','reason','fora da janela de horário (' || wstart || '–' || wend || ', Brasília)','retry_s', greatest(60, least(secs, 3600)));
  end if;
  select e164 into dest from contact_phones where contact_id = ct.id and valid order by created_at limit 1;
  if dest is null then return jsonb_build_object('action','block','reason','sem telefone válido'); end if;
  select l.id into lid from channel_lines l
    where l.organization_id = j.organization_id and l.kind = 'sip' and l.enabled and l.status = 'connected'
      and (l.last_send_at is null or l.last_send_at <= now() - make_interval(secs => l.min_interval_s))
      and (select count(*) from calls c where c.line_id = l.id and c.started_at >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') < l.daily_limit
      and (select count(*) from calls c where c.line_id = l.id and c.status in ('dialing','ringing','answered') and c.started_at > now() - interval '30 minutes') < coalesce((l.settings->>'max_channels')::int, 1)
    order by l.last_send_at nulls first limit 1 for update skip locked;
  if lid is null then
    if exists (select 1 from channel_lines l where l.organization_id = j.organization_id and l.kind = 'sip' and l.enabled and l.status = 'connected') then
      return jsonb_build_object('action','defer','reason','linhas SIP ocupadas, em ritmo ou no limite diário','retry_s',15); end if;
    return jsonb_build_object('action','defer','reason','nenhuma linha SIP conectada e ativa','retry_s',300);
  end if;
  update channel_lines set last_send_at = now() where id = lid returning * into ln;
  insert into calls(organization_id, job_id, contact_id, campaign_id, line_id) values (j.organization_id, j.id, ct.id, cpid, ln.id) returning id into cid;
  select ds.decrypted_secret into sec from vault.decrypted_secrets ds where ds.id = ln.secret_id;
  perform _audit_worker(j, 'secret.read', 'ok', jsonb_build_object('line_id', ln.id, 'purpose', 'call.dial'));
  return jsonb_build_object('action','dial','call_id', cid, 'to', dest, 'from', ln.e164, 'line', jsonb_build_object('id', ln.id, 'host', ln.settings->>'host', 'port', coalesce((ln.settings->>'port')::int, 5060), 'transport', coalesce(ln.settings->>'transport','udp'), 'username', ln.settings->>'username', 'secret', sec));
end $$;

create or replace function public.worker_call_update(p_key text, p_job uuid, p_call uuid, p_status text, p_provider_call_id text default null) returns void
language plpgsql security definer set search_path = public as $$
declare j jobs;
begin
  j := _job_for(p_key, p_job);
  if p_status not in ('ringing','answered') then raise exception 'status inválido'; end if;
  update calls set status = p_status, provider_call_id = coalesce(left(p_provider_call_id, 120), provider_call_id), answered_at = case when p_status = 'answered' then now() else answered_at end
    where id = p_call and job_id = j.id and organization_id = j.organization_id and status in ('dialing','ringing');
end $$;

create or replace function public.worker_call_finish(p_key text, p_job uuid, p_call uuid, p_status text, p_outcome text, p_duration_s int, p_cause text, p_transient boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare j jobs; c calls; cp campaigns; tries int; maxa int := 3; res text;
begin
  j := _job_for(p_key, p_job);
  if p_status not in ('completed','no_answer','busy','failed','voicemail') then raise exception 'status inválido'; end if;
  if p_outcome is not null and p_outcome not in ('none','interested','not_interested','callback','optout','wrong_number','handoff') then raise exception 'resultado inválido'; end if;
  select * into c from calls where id = p_call and job_id = j.id and organization_id = j.organization_id;
  if not found then raise exception 'ligação não pertence a este job'; end if;
  update calls set status = p_status, outcome = coalesce(p_outcome, 'none'), duration_s = greatest(0, p_duration_s), hangup_cause = left(p_cause, 120), ended_at = now() where id = c.id;
  if p_outcome = 'optout' and c.contact_id is not null then
    perform _restrict_contact(j.organization_id, c.contact_id, '{}', 'pedido de não contato por telefone', 'voz');
    update jobs set status = 'done', result = jsonb_build_object('status', p_status, 'outcome', p_outcome), finished_at = now(), lease_until = null where id = j.id; res := 'done';
  elsif p_status in ('no_answer','busy') then
    if c.campaign_id is not null then select * into cp from campaigns where id = c.campaign_id; maxa := coalesce(cp.max_attempts, 3); end if;
    select count(*) into tries from calls where contact_id = c.contact_id and campaign_id is not distinct from c.campaign_id and status in ('no_answer','busy','failed');
    if tries < maxa then
      update jobs set status = 'queued', run_at = now() + interval '2 hours', lease_until = null, leased_by = null, last_error = 'sem atendimento; nova tentativa agendada' where id = j.id; res := 'retry';
    else
      update jobs set status = 'done', result = jsonb_build_object('status', p_status, 'exhausted', true), finished_at = now(), lease_until = null where id = j.id; res := 'exhausted';
    end if;
  elsif p_status = 'failed' then
    if p_transient and j.attempts < j.max_attempts then
      update jobs set status = 'queued', run_at = now() + interval '5 minutes', lease_until = null, leased_by = null, last_error = left(p_cause, 200) where id = j.id; res := 'retry';
    else
      update jobs set status = 'dead', finished_at = now(), lease_until = null, last_error = left(p_cause, 200) where id = j.id; res := 'dead';
    end if;
  else
    update jobs set status = 'done', result = jsonb_build_object('status', p_status, 'outcome', coalesce(p_outcome,'none')), finished_at = now(), lease_until = null where id = j.id; res := 'done';
  end if;
  perform _audit_worker(j, 'call.finish', case when p_status = 'failed' then 'error' else 'ok' end, jsonb_build_object('status', p_status, 'outcome', p_outcome, 'duration_s', p_duration_s, 'to', res));
  return res;
end $$;

do $$ declare f text; begin
  foreach f in array array['worker_sip_test_context(text,uuid)','worker_line_check(text,uuid,boolean,text)','worker_call_precheck(text,uuid)','worker_call_update(text,uuid,uuid,text,text)','worker_call_finish(text,uuid,uuid,text,text,int,text,boolean)'] loop
    execute format('revoke all on function public.%s from public', f); execute format('grant execute on function public.%s to anon, authenticated', f); end loop;
  foreach f in array array['enqueue_call(uuid,uuid,uuid)','request_line_test(uuid,uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f); end loop;
end $$;

-- O agendador da Edge Function não deve acordar por jobs de voz (quem os processa é o gateway).
select cron.unschedule('lara-worker') where exists (select 1 from cron.job where jobname = 'lara-worker');
select cron.schedule('lara-worker', '30 seconds', $cron$
  select net.http_post(
    url := 'https://edtemooekymhexhmotps.supabase.co/functions/v1/worker',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-token', k.key_hash),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
  from (select key_hash from public.worker_keys where revoked_at is null and label = 'supabase-edge' order by created_at desc limit 1) k
  where exists (select 1 from public.jobs where queue <> 'voice' and status in ('queued','leased') and run_at <= now() + interval '5 seconds')
     or (extract(epoch from now())::bigint % 300) < 30
$cron$);
