-- Escrita de auditoria controlada (nenhuma policy de INSERT direta em audit_events)
create or replace function public.log_audit(org uuid, p_action text, p_entity_type text default null, p_entity_id text default null, p_details jsonb default '{}', p_trace uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_member(org) then raise exception 'não autorizado'; end if;
  insert into audit_events(organization_id, trace_id, actor_type, actor_id, action, entity_type, entity_id, result, details)
  values (org, p_trace, 'user', auth.uid()::text, p_action, p_entity_type, p_entity_id, 'ok', coalesce(p_details,'{}'));
end $$;
revoke all on function public.log_audit(uuid,text,text,text,jsonb,uuid) from public, anon;
grant execute on function public.log_audit(uuid,text,text,text,jsonb,uuid) to authenticated;

-- Funil configurável
create table public.pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  key text not null, name text not null, position int not null,
  unique (organization_id, key)
);
create table public.pipeline_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  from_stage text, to_stage text not null, actor text, source text not null default 'user',
  created_at timestamptz not null default now()
);
create index on public.pipeline_events(contact_id);
alter table public.pipeline_stages enable row level security;
alter table public.pipeline_events enable row level security;
create policy pipeline_stages_read on public.pipeline_stages for select to authenticated using (public.is_member(organization_id));
create policy pipeline_stages_write on public.pipeline_stages for all to authenticated
  using (public.has_role(organization_id, array['master_admin','admin']::public.app_role[]))
  with check (public.has_role(organization_id, array['master_admin','admin']::public.app_role[]));
create policy pipeline_events_read on public.pipeline_events for select to authenticated using (public.is_member(organization_id));
create policy pipeline_events_ins on public.pipeline_events for insert to authenticated
  with check (public.has_role(organization_id, array['master_admin','admin','supervisor','operator']::public.app_role[]));

create or replace function public.seed_pipeline(org uuid) returns void language sql security definer set search_path = public as $$
  insert into pipeline_stages(organization_id,key,name,position) values
   (org,'novo_cadastro','Novo cadastro',1),(org,'aguardando_atendimento','Aguardando atendimento',2),(org,'em_atendimento','Em atendimento',3),
   (org,'em_qualificacao','Em qualificação',4),(org,'interessado','Interessado',5),(org,'aguardando_retorno','Aguardando retorno',6),
   (org,'reuniao_marcada','Reunião marcada',7),(org,'encaminhado_humano','Encaminhado ao humano',8),(org,'em_negociacao','Em negociação',9),
   (org,'contrato_efetivado','Contrato efetivado',10),(org,'encerrado','Encerrado',11)
  on conflict do nothing;
$$;
revoke all on function public.seed_pipeline(uuid) from public, anon, authenticated;
select public.seed_pipeline(id) from public.organizations;

-- Mover etapa (RLS de contacts se aplica: função é SECURITY INVOKER)
create or replace function public.move_contact_stage(p_contact uuid, p_to text) returns void
language plpgsql set search_path = public as $$
declare c contacts; 
begin
  select * into c from contacts where id = p_contact;
  if not found then raise exception 'contato não encontrado'; end if;
  if not exists (select 1 from pipeline_stages s where s.organization_id = c.organization_id and s.key = p_to) then raise exception 'etapa inválida'; end if;
  update contacts set stage = p_to where id = p_contact;
  insert into pipeline_events(organization_id, contact_id, from_stage, to_stage, actor) values (c.organization_id, p_contact, c.stage, p_to, auth.uid()::text);
  perform log_audit(c.organization_id, 'pipeline.move', 'contact', p_contact::text, jsonb_build_object('from', c.stage, 'to', p_to));
end $$;
grant execute on function public.move_contact_stage(uuid,text) to authenticated;
revoke execute on function public.move_contact_stage(uuid,text) from anon, public;
