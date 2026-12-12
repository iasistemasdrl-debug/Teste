-- ===== Conversas =====
alter table public.conversations add column if not exists status text not null default 'open' check (status in ('open','closed'));
alter table public.conversations add column if not exists labels text[] not null default '{}';
alter table public.conversations drop constraint if exists conversations_channel_check;
alter table public.conversations add constraint conversations_channel_check check (channel in ('whatsapp','email','voice'));
alter table public.conversation_messages add column if not exists delivery_status text not null default 'recorded' check (delivery_status in ('recorded','queued','sent','delivered','failed'));
create index if not exists conversations_org_last on public.conversations(organization_id, last_message_at desc);
create index if not exists conv_messages_conv on public.conversation_messages(conversation_id, created_at);

create or replace function public._ops(org uuid) returns boolean language sql stable security definer set search_path = public as $$
  select has_role(org, array['master_admin','admin','supervisor','operator']::app_role[]);
$$;
revoke all on function public._ops(uuid) from public, anon;
grant execute on function public._ops(uuid) to authenticated;

create or replace function public.list_staff(org uuid) returns table(user_id uuid, full_name text, role app_role)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_member(org) then raise exception 'não autorizado'; end if;
  return query select m.user_id, coalesce(p.full_name, 'Usuário'), m.role from organization_members m left join profiles p on p.id = m.user_id where m.organization_id = org order by 2;
end $$;

create or replace function public.open_conversation(p_contact uuid, p_channel text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c contacts; cid uuid;
begin
  select * into c from contacts where id = p_contact;
  if not found or not _ops(c.organization_id) then raise exception 'não autorizado'; end if;
  if p_channel not in ('whatsapp','email','voice') then raise exception 'canal inválido'; end if;
  select id into cid from conversations where contact_id = p_contact and channel = p_channel and status = 'open' limit 1;
  if cid is null then
    insert into conversations(organization_id, contact_id, channel, last_message_at) values (c.organization_id, p_contact, p_channel, now()) returning id into cid;
    perform log_audit(c.organization_id, 'conversation.open', 'conversation', cid::text, jsonb_build_object('channel', p_channel));
  end if;
  return cid;
end $$;

-- Envio humano: só fica "queued" (nenhum canal real existe ainda). Bloqueia contato restrito e canal/operação parados.
create or replace function public.post_message(p_conv uuid, p_body text, p_internal boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare v conversations; ct contacts; mid uuid; body text := trim(coalesce(p_body,''));
begin
  select * into v from conversations where id = p_conv;
  if not found or not _ops(v.organization_id) then raise exception 'não autorizado'; end if;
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
    update conversations set mode = 'human', assigned_to = coalesce(assigned_to, auth.uid()) where id = p_conv;
  end if;
  update conversations set last_message_at = now() where id = p_conv;
  perform log_audit(v.organization_id, case when p_internal then 'message.note' else 'message.queue' end, 'conversation', p_conv::text, jsonb_build_object('message_id', mid));
  return mid;
end $$;

create or replace function public.record_inbound(p_conv uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v conversations; mid uuid; body text := trim(coalesce(p_body,''));
begin
  select * into v from conversations where id = p_conv;
  if not found or not _ops(v.organization_id) then raise exception 'não autorizado'; end if;
  if length(body) < 1 or length(body) > 4000 then raise exception 'mensagem vazia ou longa demais'; end if;
  insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status)
    values (v.organization_id, p_conv, 'in', 'contato (registro manual)', body, 'recorded') returning id into mid;
  update conversations set last_message_at = now() where id = p_conv;
  perform log_audit(v.organization_id, 'message.inbound_manual', 'conversation', p_conv::text, jsonb_build_object('message_id', mid));
  return mid;
end $$;

create or replace function public.set_conversation_mode(p_conv uuid, p_mode text) returns void
language plpgsql security definer set search_path = public as $$
declare v conversations;
begin
  select * into v from conversations where id = p_conv;
  if not found or not _ops(v.organization_id) then raise exception 'não autorizado'; end if;
  if p_mode not in ('ai','human') then raise exception 'modo inválido'; end if;
  update conversations set mode = p_mode, assigned_to = case when p_mode = 'human' then coalesce(assigned_to, auth.uid()) else assigned_to end where id = p_conv;
  insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status)
    values (v.organization_id, p_conv, 'internal', 'sistema', case when p_mode = 'human' then 'Atendimento assumido por humano. A Lara não responde nesta conversa.' else 'Atendimento devolvido à Lara.' end, 'recorded');
  perform log_audit(v.organization_id, 'conversation.mode', 'conversation', p_conv::text, jsonb_build_object('from', v.mode, 'to', p_mode));
end $$;

create or replace function public.assign_conversation(p_conv uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v conversations;
begin
  select * into v from conversations where id = p_conv;
  if not found or not _ops(v.organization_id) then raise exception 'não autorizado'; end if;
  if p_user is not null and not exists (select 1 from organization_members where organization_id = v.organization_id and user_id = p_user) then raise exception 'usuário fora da organização'; end if;
  update conversations set assigned_to = p_user where id = p_conv;
  perform log_audit(v.organization_id, 'conversation.assign', 'conversation', p_conv::text, jsonb_build_object('to', p_user));
end $$;

-- ===== Agenda =====
alter table public.appointments add column if not exists created_by uuid, add column if not exists cancel_reason text, add column if not exists minutes int not null default 30;
create table if not exists public.staff_availability (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null, end_time time not null, slot_minutes int not null default 30 check (slot_minutes between 10 and 240),
  check (end_time > start_time)
);
alter table public.staff_availability enable row level security;
create policy staff_av_read on public.staff_availability for select to authenticated using (public.is_member(organization_id));
create policy staff_av_write on public.staff_availability for all to authenticated
  using (public.has_role(organization_id, array['master_admin','admin','supervisor']::public.app_role[]) or (user_id = auth.uid() and public.is_member(organization_id)))
  with check (public.has_role(organization_id, array['master_admin','admin','supervisor']::public.app_role[]) or (user_id = auth.uid() and public.is_member(organization_id)));

create or replace function public.free_slots(p_staff uuid, p_from date, p_to date, p_minutes int default 30) returns table(slot_start timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare a staff_availability; d date; t timestamp; e timestamp; st timestamptz;
begin
  if p_minutes < 10 or p_minutes > 240 then raise exception 'duração inválida'; end if;
  for a in select * from staff_availability where user_id = p_staff and is_member(organization_id) loop
    for d in select g::date from generate_series(p_from, least(p_to, p_from + 14), interval '1 day') g loop
      if extract(dow from d)::int = a.weekday then
        t := d + a.start_time; e := d + a.end_time;
        while t + make_interval(mins => p_minutes) <= e loop
          st := t at time zone 'America/Sao_Paulo';
          if st > now() and not exists (select 1 from appointments ap where ap.staff_id = p_staff and ap.status = 'scheduled' and ap.slot && tstzrange(st, st + make_interval(mins => p_minutes))) then
            slot_start := st; return next;
          end if;
          t := t + make_interval(mins => a.slot_minutes);
        end loop;
      end if;
    end loop;
  end loop;
end $$;

create or replace function public.book_appointment(p_contact uuid, p_staff uuid, p_start timestamptz, p_minutes int default 30) returns uuid
language plpgsql security definer set search_path = public as $$
declare c contacts; aid uuid;
begin
  select * into c from contacts where id = p_contact;
  if not found or not _ops(c.organization_id) then raise exception 'não autorizado'; end if;
  if not exists (select 1 from organization_members where organization_id = c.organization_id and user_id = p_staff) then raise exception 'profissional inválido'; end if;
  if c.status = 'do_not_contact' or exists (select 1 from contact_suppressions s where s.contact_id = c.id) then raise exception 'pessoa com restrição de contato'; end if;
  if p_start <= now() then raise exception 'horário no passado'; end if;
  if not exists (select 1 from free_slots(p_staff, (p_start at time zone 'America/Sao_Paulo')::date, (p_start at time zone 'America/Sao_Paulo')::date, p_minutes) f where f.slot_start = p_start) then
    raise exception 'horário indisponível';
  end if;
  begin
    insert into appointments(organization_id, contact_id, staff_id, slot, status, created_by, minutes)
      values (c.organization_id, p_contact, p_staff, tstzrange(p_start, p_start + make_interval(mins => p_minutes)), 'scheduled', auth.uid(), p_minutes) returning id into aid;
  exception when exclusion_violation then raise exception 'horário indisponível';
  end;
  update campaign_contacts set state = 'cancelled' where contact_id = p_contact and state = 'pending';
  if c.stage <> 'reuniao_marcada' then
    update contacts set stage = 'reuniao_marcada' where id = p_contact;
    insert into pipeline_events(organization_id, contact_id, from_stage, to_stage, actor, source) values (c.organization_id, p_contact, c.stage, 'reuniao_marcada', auth.uid()::text, 'agenda');
  end if;
  perform log_audit(c.organization_id, 'appointment.book', 'contact', p_contact::text, jsonb_build_object('appointment', aid, 'staff', p_staff, 'start', p_start));
  return aid;
end $$;

create or replace function public.cancel_appointment(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare ap appointments;
begin
  select * into ap from appointments where id = p_id;
  if not found or not _ops(ap.organization_id) then raise exception 'não autorizado'; end if;
  if ap.status <> 'scheduled' then raise exception 'reunião não está agendada'; end if;
  if coalesce(length(trim(p_reason)),0) < 3 then raise exception 'informe o motivo'; end if;
  update appointments set status = 'cancelled', cancel_reason = p_reason where id = p_id;
  if not exists (select 1 from appointments where contact_id = ap.contact_id and status = 'scheduled') then
    update contacts set stage = 'aguardando_retorno' where id = ap.contact_id and stage = 'reuniao_marcada';
    insert into pipeline_events(organization_id, contact_id, from_stage, to_stage, actor, source) values (ap.organization_id, ap.contact_id, 'reuniao_marcada', 'aguardando_retorno', auth.uid()::text, 'agenda');
  end if;
  perform log_audit(ap.organization_id, 'appointment.cancel', 'contact', ap.contact_id::text, jsonb_build_object('appointment', p_id, 'reason', p_reason));
end $$;

create or replace function public.reschedule_appointment(p_id uuid, p_start timestamptz, p_staff uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare ap appointments; nid uuid;
begin
  select * into ap from appointments where id = p_id;
  if not found or not _ops(ap.organization_id) then raise exception 'não autorizado'; end if;
  if ap.status <> 'scheduled' then raise exception 'reunião não está agendada'; end if;
  update appointments set status = 'rescheduled' where id = p_id;           -- libera o horário antigo
  nid := book_appointment(ap.contact_id, coalesce(p_staff, ap.staff_id), p_start, ap.minutes);  -- falha => tudo é desfeito
  perform log_audit(ap.organization_id, 'appointment.reschedule', 'contact', ap.contact_id::text, jsonb_build_object('from', p_id, 'to', nid));
  return nid;
end $$;

do $$
declare f text;
begin
  foreach f in array array['list_staff(uuid)','open_conversation(uuid,text)','post_message(uuid,text,boolean)','record_inbound(uuid,text)','set_conversation_mode(uuid,text)','assign_conversation(uuid,uuid)','free_slots(uuid,date,date,int)','book_appointment(uuid,uuid,timestamptz,int)','cancel_appointment(uuid,text)','reschedule_appointment(uuid,timestamptz,uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
