-- Lara | Operação, canais, proteção e rastreabilidade
create extension if not exists btree_gist;
create table public.phone_numbers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  e164 text not null, carrier text, ddd text,
  status text not null default 'configuring' check (status in ('active','inactive','configuring','maintenance','unavailable','restricted','expansion')),
  daily_capacity int not null default 60, whatsapp_connection_id text, cost_cents_month int,
  last_checked_at timestamptz, created_at timestamptz not null default now(),
  unique (organization_id, e164)
);
create table public.phone_number_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  phone_number_id uuid not null references public.phone_numbers(id) on delete cascade,
  kind text not null, details jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.contact_imports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  filename text, origin_declared text not null, authorization_basis text not null,
  status text not null default 'uploaded', stats jsonb not null default '{}',
  created_by uuid references auth.users(id), created_at timestamptz not null default now()
);
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  status text not null default 'draft' check (status in ('draft','running','paused','suspended','ended')),
  channels text[] not null default '{}', max_attempts int not null default 3,
  window_start time not null default '09:00', window_end time not null default '20:00',
  config jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.campaign_contacts (
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  state text not null default 'pending', attempts int not null default 0, next_attempt_at timestamptz,
  primary key (campaign_id, contact_id)
);
create table public.campaign_attempts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  channel text not null, idempotency_key text not null, trace_id uuid,
  outcome text, phone_number_id uuid references public.phone_numbers(id),
  created_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  channel text not null, mode text not null default 'ai' check (mode in ('ai','human')),
  assigned_to uuid references auth.users(id), last_message_at timestamptz, created_at timestamptz not null default now()
);
create table public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  direction text not null check (direction in ('in','out','internal')), author text not null,
  body text, external_id text, created_at timestamptz not null default now(),
  unique (organization_id, external_id)
);
create table public.call_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid references public.contacts(id), phone_number_id uuid references public.phone_numbers(id),
  trace_id uuid, status text, duration_s int, sip_code int, outcome text, cost_cents int,
  recording_path text, transcript text, summary text, created_at timestamptz not null default now()
);
create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  staff_id uuid not null references auth.users(id), slot tstzrange not null,
  status text not null default 'scheduled', created_at timestamptz not null default now(),
  constraint no_double_booking exclude using gist (staff_id with =, slot with &&) where (status = 'scheduled')
);
create table public.ai_prompt_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null, version int not null, content text not null, published boolean not null default false,
  created_by uuid references auth.users(id), created_at timestamptz not null default now(),
  unique (organization_id, kind, version)
);
create table public.integration_configs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null, enabled boolean not null default false,
  settings jsonb not null default '{}', secret_enc bytea, -- credenciais criptografadas, só backend
  status text not null default 'not_configured', last_checked_at timestamptz, last_error text,
  unique (organization_id, provider)
);
create table public.cost_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null, kind text not null check (kind in ('contracted','estimated','actual')),
  amount_cents bigint not null, currency text not null default 'BRL', trace_id uuid,
  occurred_at timestamptz not null default now()
);
-- Proteção
create table public.protection_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null, scope text not null check (scope in ('provider','channel','campaign','organization')),
  metric text not null, threshold numeric not null, window_minutes int not null default 60,
  action text not null default 'suspend' check (action in ('alert','suspend')), enabled boolean not null default true
);
create table public.circuit_breakers (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  scope text not null, key text not null,
  state text not null default 'closed' check (state in ('closed','open')),
  reason text, changed_by text, changed_at timestamptz not null default now(),
  primary key (organization_id, scope, key)
);
create table public.circuit_breaker_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  scope text not null, key text not null, from_state text, to_state text not null,
  reason text, actor text, created_at timestamptz not null default now()
);
create table public.operational_incidents (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  severity text not null check (severity in ('low','medium','high','critical')),
  channel text, provider text, resource text, description text not null, evidence jsonb not null default '{}',
  impact text, assignee uuid references auth.users(id), actions_taken text,
  status text not null default 'open' check (status in ('open','analyzing','resolved')),
  opened_at timestamptz not null default now(), resolved_at timestamptz
);
create table public.channel_health_metrics (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  channel text not null, resource text, metric text not null, value numeric not null,
  source text not null, recorded_at timestamptz not null default now()
);
create index on public.channel_health_metrics(organization_id, channel, recorded_at desc);
create table public.provider_webhook_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  provider text not null, external_event_id text not null, payload jsonb not null,
  received_at timestamptz not null default now(), processed_at timestamptz,
  unique (provider, external_event_id) -- idempotência / anti-replay
);
create table public.alert_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  incident_id bigint references public.operational_incidents(id), dedup_key text not null,
  channel text not null, message text not null, sent_at timestamptz not null default now()
);
create table public.system_settings (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  key text not null, value jsonb not null, primary key (organization_id, key)
);
create table public.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null, version int not null default 1, body text, created_at timestamptz not null default now()
);
create table public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  document_id uuid not null references public.knowledge_documents(id) on delete cascade,
  content text not null, embedding vector(1536)
);

-- RLS padrão: leitura por membro; escrita por admin/supervisor. Segredos nunca expostos ao navegador.
do $$
declare t text;
begin
  foreach t in array array['phone_numbers','phone_number_events','contact_imports','campaigns','campaign_contacts','campaign_attempts','conversations','conversation_messages','call_sessions','appointments','ai_prompt_versions','cost_events','protection_rules','circuit_breakers','circuit_breaker_events','operational_incidents','channel_health_metrics','provider_webhook_events','alert_history','system_settings','knowledge_documents','knowledge_chunks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I_read on public.%I for select to authenticated using (public.is_member(organization_id))', t, t);
    execute format($p$create policy %I_write on public.%I for all to authenticated
      using (public.has_role(organization_id, array['master_admin','admin','supervisor']::public.app_role[]))
      with check (public.has_role(organization_id, array['master_admin','admin','supervisor']::public.app_role[]))$p$, t, t);
  end loop;
end $$;
-- integration_configs: sem acesso direto do navegador (service role no backend)
alter table public.integration_configs enable row level security;
revoke all on public.integration_configs from anon, authenticated;
-- eventos de webhook crus podem conter PII: só backend
revoke all on public.provider_webhook_events from anon, authenticated;

-- Botão de emergência: abre o breaker da organização (apenas admin)
create or replace function public.emergency_stop(org uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  insert into circuit_breakers(organization_id, scope, key, state, reason, changed_by)
    values (org,'organization','all','open',why,auth.uid()::text)
    on conflict (organization_id, scope, key) do update set state='open', reason=excluded.reason, changed_by=excluded.changed_by, changed_at=now();
  insert into circuit_breaker_events(organization_id, scope, key, to_state, reason, actor) values (org,'organization','all','open',why,auth.uid()::text);
  update campaigns set status='suspended' where organization_id=org and status='running';
  insert into audit_events(organization_id, actor_type, actor_id, action, result, details)
    values (org,'user',auth.uid()::text,'emergency_stop','ok',jsonb_build_object('reason',why));
end $$;
revoke all on function public.emergency_stop(uuid,text) from public, anon;
grant execute on function public.emergency_stop(uuid,text) to authenticated;
