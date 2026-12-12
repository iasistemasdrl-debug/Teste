-- Desempenho e ritmo do worker no Supabase (Edge Function + pg_cron).
-- 1) Ritmo por número de WhatsApp (anti-rajada): min_interval_s entre envios da mesma linha, reservado de forma atômica no banco.
alter table public.channel_lines add column if not exists min_interval_s int not null default 10 check (min_interval_s between 0 and 600);
alter table public.channel_lines add column if not exists last_send_at timestamptz;

-- 2) Índices do caminho quente
drop index if exists public.jobs_claim_idx;
create index jobs_claim_idx on public.jobs (queue, run_at) where status in ('queued','leased');
create index jobs_line_done_idx on public.jobs ((result->>'line_id'), finished_at) where status = 'done';
create index jobs_provider_id_idx on public.jobs (organization_id, (result->>'provider_id')) where result ? 'provider_id';
create index jobs_org_created_idx on public.jobs (organization_id, created_at desc);

-- 3) Adiar rápido (ritmo de linha) sem cair no mínimo de 30 s
create or replace function public.worker_defer(p_key text, p_job uuid, p_reason text, p_secs int default 300) returns void
language plpgsql security definer set search_path = public as $$
declare j jobs;
begin
  j := _job_for(p_key, p_job);
  update jobs set status = 'queued', lease_until = null, leased_by = null, attempts = greatest(0, attempts - 1), last_error = left(p_reason, 300),
    run_at = now() + make_interval(secs => greatest(3, least(p_secs, 3600))) where id = j.id;
end $$;

-- 4) precheck: escolhe a linha reservando o horário de envio (FOR UPDATE SKIP LOCKED), respeitando limite diário e intervalo mínimo
create or replace function public.worker_precheck(p_key text, p_job uuid) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare j jobs; m conversation_messages; v conversations; ct contacts; prov text; ic integration_configs; ln channel_lines; dest text; sec text; fromaddr text; lid uuid;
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
    select l.id into lid from channel_lines l
      where l.organization_id = j.organization_id and l.kind = 'whatsapp' and l.enabled and l.status = 'connected'
        and (l.last_send_at is null or l.last_send_at <= now() - make_interval(secs => l.min_interval_s))
        and (select count(*) from jobs x where x.status = 'done' and x.result->>'line_id' = l.id::text and x.finished_at >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') < l.daily_limit
      order by l.last_send_at nulls first limit 1 for update skip locked;
    if lid is null then
      -- distingue "em ritmo" (tentar logo) de "sem linha/limite" (tentar mais tarde)
      if exists (select 1 from channel_lines l where l.organization_id = j.organization_id and l.kind = 'whatsapp' and l.enabled and l.status = 'connected') then
        return jsonb_build_object('action','defer','reason','linhas em ritmo ou no limite diário','retry_s',10);
      end if;
      return jsonb_build_object('action','defer','reason','nenhuma linha WhatsApp conectada e ativa','retry_s',300);
    end if;
    update channel_lines set last_send_at = now() where id = lid returning * into ln;
    select ds.decrypted_secret into sec from vault.decrypted_secrets ds where ds.id = ln.secret_id;
    perform _audit_worker(j, 'secret.read', 'ok', jsonb_build_object('provider', prov, 'line_id', ln.id));
    return jsonb_build_object('action','send','channel','whatsapp','to',dest,'body',m.body,'line_id',ln.id,'subdomain',ln.settings->>'subdomain','secret',sec);
  end if;
end $$;
revoke all on function public.worker_precheck(text,uuid) from public;
grant execute on function public.worker_precheck(text,uuid) to anon, authenticated;
revoke all on function public.worker_defer(text,uuid,text,int) from public;
grant execute on function public.worker_defer(text,uuid,text,int) to anon, authenticated;

-- 5) Limpeza de jobs antigos (concluídos há mais de 90 dias); falhas ficam para auditoria.
create or replace function public.purge_old_jobs() returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin delete from jobs where status in ('done','cancelled') and finished_at < now() - interval '90 days'; get diagnostics n = row_count; return n; end $$;
revoke all on function public.purge_old_jobs() from public, anon, authenticated;

-- 6) Agendador: chama a Edge Function a cada 30 s, somente se existir chave de worker "supabase-edge" ativa.
create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.unschedule('lara-worker') where exists (select 1 from cron.job where jobname = 'lara-worker');
select cron.schedule('lara-worker', '30 seconds', $cron$
  select net.http_post(
    url := 'https://edtemooekymhexhmotps.supabase.co/functions/v1/worker',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-token', k.key_hash),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
  from (select key_hash from public.worker_keys where revoked_at is null and label = 'supabase-edge' order by created_at desc limit 1) k
  where exists (select 1 from public.jobs where status in ('queued','leased') and run_at <= now() + interval '5 seconds')
     or (extract(epoch from now())::bigint % 300) < 30   -- sinal de vida a cada ~5 min mesmo sem fila
$cron$);
select cron.unschedule('lara-purge-jobs') where exists (select 1 from cron.job where jobname = 'lara-purge-jobs');
select cron.schedule('lara-purge-jobs', '17 6 * * *', 'select public.purge_old_jobs()');
