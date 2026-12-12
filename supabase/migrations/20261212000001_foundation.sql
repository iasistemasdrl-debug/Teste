-- Lara | Fundação: multi-organização, perfis, RLS, contatos, supressão, auditoria
create extension if not exists pgcrypto;
create extension if not exists vector;

create type public.app_role as enum ('master_admin','admin','supervisor','operator','lawyer','finance','viewer');

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  brand jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  created_at timestamptz not null default now()
);

create table public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null default 'viewer',
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index on public.organization_members(user_id);

-- Funções auxiliares (SECURITY DEFINER, search_path fixo)
create or replace function public.is_member(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from organization_members m where m.organization_id = org and m.user_id = auth.uid());
$$;
create or replace function public.has_role(org uuid, roles public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from organization_members m where m.organization_id = org and m.user_id = auth.uid() and m.role = any(roles));
$$;
revoke all on function public.is_member(uuid), public.has_role(uuid, public.app_role[]) from public, anon;
grant execute on function public.is_member(uuid), public.has_role(uuid, public.app_role[]) to authenticated;

-- Contatos (ficha única)
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  full_name text not null,
  document_hash text,               -- hash do CPF (nunca o CPF em claro em logs)
  document_enc bytea,               -- CPF criptografado (aplicação)
  creditor_info jsonb not null default '{}'::jsonb, -- processo, precatório, ente devedor, titularidade
  source_import_id uuid,
  status text not null default 'new',
  assigned_to uuid references auth.users(id),
  stage text not null default 'novo_cadastro',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index contacts_org_document_uq on public.contacts(organization_id, document_hash) where document_hash is not null;
create index on public.contacts(organization_id, stage);
create index on public.contacts(organization_id, full_name);

create table public.contact_phones (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  e164 text not null,
  is_whatsapp boolean,
  valid boolean not null default true,       -- inválida só o telefone, não a pessoa
  invalid_reason text,
  created_at timestamptz not null default now(),
  unique (organization_id, e164)
);
create index on public.contact_phones(contact_id);

create table public.contact_emails (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  email text not null,
  verification_status text not null default 'unverified',
  valid boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, email)
);
create index on public.contact_emails(contact_id);

create table public.contact_permissions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  channel text not null check (channel in ('voice','whatsapp','email','all')),
  basis text not null,                 -- base legal / origem da autorização
  source text,
  granted_at timestamptz not null default now()
);
create index on public.contact_permissions(contact_id);

-- Lista permanente de restrição: nunca reativada automaticamente
create table public.contact_suppressions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  channel text not null default 'all' check (channel in ('voice','whatsapp','email','all')),
  identifier_hash text,                -- hash de telefone/e-mail/CPF, sobrevive à anonimização
  reason text not null,
  source text not null,
  created_at timestamptz not null default now()
);
create index on public.contact_suppressions(organization_id, identifier_hash);
create index on public.contact_suppressions(contact_id);

-- Auditoria imutável
create table public.audit_events (
  id bigint generated always as identity primary key,
  organization_id uuid references public.organizations(id) on delete set null,
  trace_id uuid,
  correlation_id uuid,
  actor_type text not null default 'user' check (actor_type in ('user','agent','system','provider')),
  actor_id text,
  action text not null,
  entity_type text,
  entity_id text,
  channel text,
  provider text,
  result text,
  external_id text,
  duration_ms integer,
  cost_cents integer,
  details jsonb not null default '{}'::jsonb,  -- sem senhas/tokens/PII desnecessária
  created_at timestamptz not null default now()
);
create index on public.audit_events(organization_id, created_at desc);
create index on public.audit_events(trace_id);
create index on public.audit_events(entity_type, entity_id);

create or replace function public.block_audit_mutation() returns trigger
language plpgsql as $$ begin raise exception 'audit_events é imutável'; end $$;
create trigger audit_no_update before update or delete on public.audit_events
  for each row execute function public.block_audit_mutation();

-- updated_at
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger contacts_touch before update on public.contacts for each row execute function public.touch_updated_at();

-- Novo usuário -> profile
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, full_name) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- RLS
alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.organization_members enable row level security;
alter table public.contacts enable row level security;
alter table public.contact_phones enable row level security;
alter table public.contact_emails enable row level security;
alter table public.contact_permissions enable row level security;
alter table public.contact_suppressions enable row level security;
alter table public.audit_events enable row level security;

create policy org_select on public.organizations for select to authenticated using (public.is_member(id));
create policy profile_self on public.profiles for select to authenticated using (id = auth.uid());
create policy profile_self_upd on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy members_select on public.organization_members for select to authenticated using (public.is_member(organization_id));
create policy members_admin_all on public.organization_members for all to authenticated
  using (public.has_role(organization_id, array['master_admin','admin']::public.app_role[]))
  with check (public.has_role(organization_id, array['master_admin','admin']::public.app_role[]));

do $$
declare t text;
begin
  foreach t in array array['contacts','contact_phones','contact_emails','contact_permissions'] loop
    execute format('create policy %I_read on public.%I for select to authenticated using (public.is_member(organization_id))', t, t);
    execute format($p$create policy %I_write on public.%I for all to authenticated
      using (public.has_role(organization_id, array['master_admin','admin','supervisor','operator']::public.app_role[]))
      with check (public.has_role(organization_id, array['master_admin','admin','supervisor','operator']::public.app_role[]))$p$, t, t);
  end loop;
end $$;

create policy audit_read on public.audit_events for select to authenticated
  using (public.has_role(organization_id, array['master_admin','admin','supervisor']::public.app_role[]));

-- Supressões: operadores só inserem; remoção apenas por admin (nunca automática)
create policy contact_suppressions_read on public.contact_suppressions for select to authenticated using (public.is_member(organization_id));
create policy contact_suppressions_ins on public.contact_suppressions for insert to authenticated
  with check (public.has_role(organization_id, array['master_admin','admin','supervisor','operator']::public.app_role[]));
create policy contact_suppressions_del on public.contact_suppressions for delete to authenticated
  using (public.has_role(organization_id, array['master_admin','admin']::public.app_role[]));
