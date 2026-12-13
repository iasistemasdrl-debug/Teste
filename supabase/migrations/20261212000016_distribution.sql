-- ===== Distribuição de credores entre atendentes comissionadas (fila da vez) =====
-- Regras (alteráveis pelo cliente):
--  1. "Fila da vez": quem tem MENOS atendimentos recebidos (turns) e está disponível recebe o próximo; empate = sorteio.
--     Ninguém recebe o 2º antes de todas as disponíveis receberem o 1º.
--  2. Dono anterior: credor que já tem responsável volta para ela, sem gastar a vez de ninguém.
--  3. Atendente que entra na fila ou volta de pausa começa na vez mínima atual (não recebe "retroativo").
--  4. Sem atendente disponível: conversa fica "aguardando" e é distribuída quando alguém ficar disponível.
--  5. Titular possivelmente falecido NÃO entra na fila comissionada: vai para a supervisão.
--  6. Operadora só age em conversa atribuída a ela; só supervisor+ reatribui, com motivo, tudo auditado.

create table public.attendants (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  available boolean not null default false,
  turns bigint not null default 0,
  last_assigned_at timestamptz,
  enrolled_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create table public.lead_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  user_id uuid references auth.users(id),
  method text not null check (method in ('rodizio','dono_anterior','supervisor')),
  turn bigint,
  reason text,
  by_user uuid,
  created_at timestamptz not null default now()
);
create index on public.lead_assignments(organization_id, created_at desc);
create index on public.lead_assignments(organization_id, user_id, created_at desc);
alter table public.attendants enable row level security;
alter table public.lead_assignments enable row level security;
create policy attendants_read on public.attendants for select to authenticated using (public.is_member(organization_id));
create policy lead_assignments_read on public.lead_assignments for select to authenticated
  using (public.has_role(organization_id, array['master_admin','admin','supervisor']::app_role[]) or user_id = auth.uid());

-- Operadora só enxerga as próprias conversas (comissão é por carteira).
drop policy if exists conversations_read on public.conversations;
create policy conversations_read on public.conversations for select to authenticated using (
  public.is_member(organization_id) and (
    public.has_role(organization_id, array['master_admin','admin','supervisor','lawyer','finance','viewer']::app_role[]) or assigned_to = auth.uid()));
drop policy if exists conversation_messages_read on public.conversation_messages;
create policy conversation_messages_read on public.conversation_messages for select to authenticated using (
  public.is_member(organization_id) and (
    public.has_role(organization_id, array['master_admin','admin','supervisor','lawyer','finance','viewer']::app_role[])
    or exists (select 1 from public.conversations c where c.id = conversation_id and c.assigned_to = auth.uid())));

create or replace function public._audit_sys(org uuid, p_action text, p_type text, p_id text, p_details jsonb) returns void
language sql security definer set search_path = public as $$
  insert into audit_events(organization_id, actor_type, actor_id, action, entity_type, entity_id, result, details)
  values (org, case when auth.uid() is null then 'system' else 'user' end, coalesce(auth.uid()::text, 'sistema'), p_action, p_type, p_id, 'ok', coalesce(p_details, '{}'));
$$;
revoke all on function public._audit_sys(uuid, text, text, text, jsonb) from public, anon, authenticated;

-- Única função que decide a atribuição automática. Serializada por organização.
create or replace function public._pick_attendant(p_org uuid, p_conv uuid, p_contact uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare owner uuid; pick uuid; t bigint;
begin
  perform pg_advisory_xact_lock(hashtext('dist:' || p_org::text));
  select assigned_to into owner from contacts where id = p_contact;
  if owner is not null and exists (select 1 from attendants a join organization_members m on m.organization_id = a.organization_id and m.user_id = a.user_id
                                   where a.organization_id = p_org and a.user_id = owner) then
    insert into lead_assignments(organization_id, conversation_id, contact_id, user_id, method, reason)
      values (p_org, p_conv, p_contact, owner, 'dono_anterior', 'credor já atendido por esta atendente');
    perform _audit_sys(p_org, 'lead.assign', 'conversation', p_conv::text, jsonb_build_object('to', owner, 'method', 'dono_anterior'));
    return owner;
  end if;
  select a.user_id, a.turns into pick, t from attendants a
    join organization_members m on m.organization_id = a.organization_id and m.user_id = a.user_id
    where a.organization_id = p_org and a.available order by a.turns, random() limit 1;
  if pick is null then return null; end if;
  update attendants set turns = turns + 1, last_assigned_at = now() where organization_id = p_org and user_id = pick;
  update contacts set assigned_to = pick where id = p_contact and assigned_to is null;
  insert into lead_assignments(organization_id, conversation_id, contact_id, user_id, method, turn, reason)
    values (p_org, p_conv, p_contact, pick, 'rodizio', t + 1, p_reason);
  perform _audit_sys(p_org, 'lead.assign', 'conversation', p_conv::text, jsonb_build_object('to', pick, 'method', 'rodizio', 'turn', t + 1));
  return pick;
end $$;
revoke all on function public._pick_attendant(uuid, uuid, uuid, text) from public, anon, authenticated;

-- Gatilho: conversa vira "humano" sem responsável => fila da vez (exceto falecido, que vai para a supervisão).
create or replace function public.trg_distribute() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.mode = 'human' and old.mode is distinct from 'human' and new.assigned_to is null
     and coalesce(current_setting('lara.skip_rotation', true), '') <> '1' then
    new.assigned_to := _pick_attendant(new.organization_id, new.id, new.contact_id, 'encaminhada para atendimento humano');
  end if;
  return new;
end $$;
revoke all on function public.trg_distribute() from public, anon, authenticated;
create trigger conversations_distribute before update of mode on public.conversations for each row execute function public.trg_distribute();

-- Lara: falecido não entra no rodízio comissionado (demais ações iguais à versão anterior).
create or replace function public.worker_ai_commit(p_key text, p_job uuid, p_r jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare j jobs; m conversation_messages; v conversations; ct contacts; act text := coalesce(p_r->>'action','handoff'); mid uuid; ev jsonb := p_r->'evaluation'; note text;
begin
  j := _job_for(p_key, p_job);
  select * into m from conversation_messages where id = (j.payload->>'message_id')::uuid;
  select * into v from conversations where id = m.conversation_id;
  select * into ct from contacts where id = v.contact_id;
  if v.mode <> 'ai' or ct.status = 'do_not_contact' or exists (select 1 from contact_suppressions x where x.contact_id = ct.id) then
    update jobs set status = 'cancelled', finished_at = now(), lease_until = null, last_error = 'condição mudou antes de responder' where id = j.id; return;
  end if;
  if act = 'optout' then
    perform _restrict_contact(j.organization_id, ct.id, '{}', 'pedido de não contato (detectado pela Lara)', 'lara');
    insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status) values (j.organization_id, v.id, 'internal', 'sistema', 'Pedido de não contato detectado pela Lara: contato restrito em todos os canais. Nenhuma resposta foi enviada.', 'recorded');
  else
    insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status)
      values (j.organization_id, v.id, 'out', 'lara', left(p_r->>'reply', 1500), 'queued') returning id into mid;
    if act in ('handoff','deceased') then
      if act = 'deceased' then perform set_config('lara.skip_rotation', '1', true); end if;
      update conversations set mode = 'human' where id = v.id;
      perform set_config('lara.skip_rotation', '', true);
      note := case act when 'deceased' then 'Lara: titular possivelmente falecido. Atendimento humano necessário (supervisão); fora do rodízio; sem novos contatos automáticos.' else 'Lara encaminhou para atendimento humano.' end;
      insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status) values (j.organization_id, v.id, 'internal', 'sistema', note, 'recorded');
    end if;
  end if;
  update conversations set last_message_at = now() where id = v.id;
  insert into ai_interactions(organization_id, conversation_id, message_id, prompt_version_id, model, action, via, guard_flags, in_tokens, out_tokens, latency_ms, trace_id)
    values (j.organization_id, v.id, coalesce(mid, m.id), nullif(p_r->>'prompt_version_id','')::uuid, p_r->>'model', act, p_r->>'via',
      coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p_r->'violations','[]')) x), '{}'), coalesce((p_r->>'in_tokens')::int,0), coalesce((p_r->>'out_tokens')::int,0), coalesce((p_r->>'ms')::int,0), j.trace_id);
  if ev is not null and ev <> 'null'::jsonb then
    insert into ai_evaluations(organization_id, conversation_id, message_id, prompt_version_id, model, score, criteria, flags, violations, raw_ok, human_status)
      values (j.organization_id, v.id, coalesce(mid, m.id), nullif(p_r->>'prompt_version_id','')::uuid, p_r->>'judge_model', coalesce((ev->>'score')::int,0), coalesce(ev->'criteria','{}'),
        coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(ev->'flags','[]')) x), '{}'), coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(ev->'violations','[]')) x), '{}'), coalesce((ev->>'raw_ok')::boolean,false),
        case when coalesce((ev->>'score')::int,0) >= 85 and coalesce((ev->>'raw_ok')::boolean,false) and jsonb_array_length(coalesce(ev->'violations','[]')) = 0 and act <> 'optout' then 'not_required' else 'pending' end);
  end if;
  update jobs set status = 'done', result = jsonb_build_object('action', act, 'via', p_r->>'via'), finished_at = now(), lease_until = null, last_error = null where id = j.id;
  perform _audit_worker(j, 'ai.reply', 'ok', jsonb_build_object('action', act, 'via', p_r->>'via', 'guard_flags', p_r->'violations'));
end $$;

-- Envio humano: operadora só em conversa dela; conversa sem dono não é "pega" por quem digita primeiro.
create or replace function public.post_message(p_conv uuid, p_body text, p_internal boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare v conversations; ct contacts; mid uuid; body text := trim(coalesce(p_body,'')); sup boolean;
begin
  select * into v from conversations where id = p_conv;
  if not found or not _ops(v.organization_id) then raise exception 'não autorizado'; end if;
  sup := has_role(v.organization_id, array['master_admin','admin','supervisor']::app_role[]);
  if not sup and v.assigned_to is distinct from auth.uid() then raise exception 'esta conversa não está atribuída a você'; end if;
  if length(body) < 1 or length(body) > 4000 then raise exception 'mensagem vazia ou longa demais'; end if;
  if p_internal then
    insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status)
      values (v.organization_id, p_conv, 'internal', 'user:' || auth.uid(), body, 'recorded') returning id into mid;
  else
    select * into ct from contacts where id = v.contact_id;
    if ct.status = 'do_not_contact' or exists (select 1 from contact_suppressions s where s.contact_id = ct.id) then raise exception 'contato com restrição: envio bloqueado'; end if;
    if exists (select 1 from circuit_breakers b where b.organization_id = v.organization_id and b.state = 'open'
               and ((b.scope = 'organization') or (b.scope = 'channel' and b.key = v.channel))) then raise exception 'canal ou operação parados: envio bloqueado'; end if;
    insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status)
      values (v.organization_id, p_conv, 'out', 'user:' || auth.uid(), body, 'queued') returning id into mid;
    update conversations set mode = 'human' where id = p_conv;
  end if;
  update conversations set last_message_at = now() where id = p_conv;
  perform log_audit(v.organization_id, case when p_internal then 'message.note' else 'message.queue' end, 'conversation', p_conv::text, jsonb_build_object('message_id', mid));
  return mid;
end $$;

create or replace function public.set_conversation_mode(p_conv uuid, p_mode text) returns void
language plpgsql security definer set search_path = public as $$
declare v conversations; sup boolean;
begin
  select * into v from conversations where id = p_conv;
  if not found or not _ops(v.organization_id) then raise exception 'não autorizado'; end if;
  sup := has_role(v.organization_id, array['master_admin','admin','supervisor']::app_role[]);
  if not sup and v.assigned_to is distinct from auth.uid() then raise exception 'esta conversa não está atribuída a você'; end if;
  if p_mode not in ('ai','human') then raise exception 'modo inválido'; end if;
  update conversations set mode = p_mode where id = p_conv;   -- sem dono + humano => fila da vez (gatilho)
  insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status)
    values (v.organization_id, p_conv, 'internal', 'sistema', case when p_mode = 'human' then 'Atendimento humano. A Lara não responde nesta conversa.' else 'Atendimento devolvido à Lara.' end, 'recorded');
  perform log_audit(v.organization_id, 'conversation.mode', 'conversation', p_conv::text, jsonb_build_object('from', v.mode, 'to', p_mode));
end $$;

-- Reatribuição manual: só supervisão, com motivo, auditada e registrada na trilha de comissão.
drop function if exists public.assign_conversation(uuid, uuid);
create or replace function public.assign_conversation(p_conv uuid, p_user uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v conversations; why text := trim(coalesce(p_reason,''));
begin
  select * into v from conversations where id = p_conv;
  if not found or not has_role(v.organization_id, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'somente supervisão reatribui conversas'; end if;
  if length(why) < 10 then raise exception 'informe o motivo (mínimo 10 caracteres)'; end if;
  if p_user is not null and not exists (select 1 from organization_members where organization_id = v.organization_id and user_id = p_user) then raise exception 'usuário fora da organização'; end if;
  update conversations set assigned_to = p_user where id = p_conv;
  insert into lead_assignments(organization_id, conversation_id, contact_id, user_id, method, reason, by_user)
    values (v.organization_id, p_conv, v.contact_id, p_user, 'supervisor', why, auth.uid());
  perform log_audit(v.organization_id, 'conversation.assign', 'conversation', p_conv::text, jsonb_build_object('from', v.assigned_to, 'to', p_user, 'reason', why));
end $$;
grant execute on function public.assign_conversation(uuid, uuid, text) to authenticated;

-- Distribui as conversas humanas sem dono (fila "aguardando"), exceto as que a Lara marcou como falecido.
create or replace function public._distribute_waiting(p_org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare c record; who uuid; n int := 0;
begin
  for c in select id, contact_id from conversations
           where organization_id = p_org and mode = 'human' and assigned_to is null and status = 'open'
             and not exists (select 1 from ai_interactions i where i.conversation_id = conversations.id and i.action = 'deceased')
           order by last_message_at nulls first, created_at loop
    who := _pick_attendant(p_org, c.id, c.contact_id, 'distribuição de conversa em espera');
    exit when who is null;
    update conversations set assigned_to = who where id = c.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public._distribute_waiting(uuid) from public, anon, authenticated;

create or replace function public.attendant_enroll(org uuid, p_user uuid, p_enrolled boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'não autorizado'; end if;
  if not exists (select 1 from organization_members where organization_id = org and user_id = p_user) then raise exception 'usuário fora da organização'; end if;
  perform pg_advisory_xact_lock(hashtext('dist:' || org::text));
  if p_enrolled then
    insert into attendants(organization_id, user_id, turns) values (org, p_user,
      coalesce((select min(turns) from attendants where organization_id = org and available), 0)) on conflict do nothing;
  else
    delete from attendants where organization_id = org and user_id = p_user;
  end if;
  perform log_audit(org, case when p_enrolled then 'attendant.enroll' else 'attendant.remove' end, 'user', p_user::text, '{}');
end $$;

-- Disponível/Pausa: a própria atendente ou a supervisão. Ao voltar, começa na vez mínima atual (sem retroativo).
create or replace function public.attendant_set_available(org uuid, p_user uuid, p_available boolean) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; minturn bigint;
begin
  if not (p_user = auth.uid() or has_role(org, array['master_admin','admin','supervisor']::app_role[])) then raise exception 'não autorizado'; end if;
  if not exists (select 1 from attendants where organization_id = org and user_id = p_user) then raise exception 'não está na fila de atendimento'; end if;
  perform pg_advisory_xact_lock(hashtext('dist:' || org::text));
  if p_available then
    select min(turns) into minturn from attendants where organization_id = org and available and user_id <> p_user;
    update attendants set available = true, turns = greatest(turns, coalesce(minturn, turns)) where organization_id = org and user_id = p_user;
    n := _distribute_waiting(org);
  else
    update attendants set available = false where organization_id = org and user_id = p_user;
  end if;
  perform log_audit(org, case when p_available then 'attendant.available' else 'attendant.pause' end, 'user', p_user::text, jsonb_build_object('distributed', n));
  return n;
end $$;

create or replace function public.distribute_waiting(org uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not has_role(org, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'não autorizado'; end if;
  n := _distribute_waiting(org);
  perform log_audit(org, 'lead.distribute_waiting', 'organization', org::text, jsonb_build_object('distributed', n));
  return n;
end $$;

-- Painel de transparência (comissão): por atendente, recebidos no período e carteira aberta.
create or replace function public.distribution_overview(org uuid, p_from date, p_to date)
returns table(user_id uuid, full_name text, available boolean, turns bigint, received bigint, via_rodizio bigint, via_dono bigint, via_supervisor bigint, open_cases bigint, last_assigned_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'não autorizado'; end if;
  return query select a.user_id, coalesce(p.full_name, 'Usuário'), a.available, a.turns,
    count(l.id), count(l.id) filter (where l.method = 'rodizio'), count(l.id) filter (where l.method = 'dono_anterior'), count(l.id) filter (where l.method = 'supervisor'),
    (select count(*) from conversations c where c.organization_id = org and c.assigned_to = a.user_id and c.mode = 'human' and c.status = 'open'),
    a.last_assigned_at
  from attendants a left join profiles p on p.id = a.user_id
  left join lead_assignments l on l.organization_id = a.organization_id and l.user_id = a.user_id and l.created_at >= p_from and l.created_at < (p_to + 1)
  where a.organization_id = org group by a.user_id, p.full_name, a.available, a.turns, a.last_assigned_at order by 2;
end $$;

grant execute on function public.attendant_enroll(uuid, uuid, boolean), public.attendant_set_available(uuid, uuid, boolean), public.distribute_waiting(uuid),
  public.distribution_overview(uuid, date, date) to authenticated;
