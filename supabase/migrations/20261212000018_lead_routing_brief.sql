-- ===== Retorno por qualquer canal vai para a responsável, com dossiê completo e resumo/sugestão da Lara =====

create or replace function public._can_work(p_conv uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from conversations c where c.id = p_conv and _ops(c.organization_id)
    and (c.assigned_to = auth.uid() or has_role(c.organization_id, array['master_admin','admin','supervisor']::app_role[])));
$$;
revoke all on function public._can_work(uuid) from public, anon;
grant execute on function public._can_work(uuid) to authenticated;

-- Abre (ou reaproveita) a conversa do canal e a coloca em atendimento humano. Dona anterior ou fila da vez decidem quem recebe (gatilho trg_distribute).
create or replace function public._open_human_conv(p_org uuid, p_contact uuid, p_channel text, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; cur text; ct contacts;
begin
  select * into ct from contacts where id = p_contact;
  if not found or ct.status = 'do_not_contact' or exists (select 1 from contact_suppressions s where s.contact_id = ct.id) then return null; end if;
  select id, mode into cid, cur from conversations where contact_id = p_contact and channel = p_channel and status = 'open' order by created_at desc limit 1;
  if cid is null then
    insert into conversations(organization_id, contact_id, channel, last_message_at) values (p_org, p_contact, p_channel, now()) returning id into cid; cur := 'ai';
  end if;
  if cur <> 'human' then update conversations set mode = 'human', last_message_at = now() where id = cid; end if;
  insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status) values (p_org, cid, 'internal', 'sistema', left(p_note, 500), 'recorded');
  return cid;
end $$;
revoke all on function public._open_human_conv(uuid, uuid, text, text) from public, anon, authenticated;

-- Ligação com retorno do credor => conversa de voz em atendimento humano (mesma dona do credor, se houver).
create or replace function public.trg_call_outcome() returns trigger
language plpgsql security definer set search_path = public as $$
declare label text;
begin
  if new.contact_id is not null and new.outcome in ('interested','callback','handoff') and new.outcome is distinct from old.outcome then
    label := case new.outcome when 'interested' then 'demonstrou interesse' when 'callback' then 'pediu retorno' else 'pediu atendente' end;
    perform _open_human_conv(new.organization_id, new.contact_id, 'voice',
      'Ligação ' || to_char(coalesce(new.ended_at, now()) at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') || ' (' || coalesce(new.duration_s, 0) || 's): o credor ' || label || '.');
  end if;
  return new;
end $$;
revoke all on function public.trg_call_outcome() from public, anon, authenticated;
create trigger calls_outcome after update of outcome on public.calls for each row execute function public.trg_call_outcome();

-- Resposta recebida em qualquer canal de um credor que JÁ tem responsável: vai direto para ela (sem Lara), com aviso na conversa.
create or replace function public.trg_route_inbound() returns trigger
language plpgsql security definer set search_path = public as $$
declare v conversations; owner uuid;
begin
  if new.direction <> 'in' or new.author <> 'contato' then return new; end if;
  select * into v from conversations where id = new.conversation_id;
  if v.mode = 'human' then return new; end if;
  select a.user_id into owner from contacts c join attendants a on a.organization_id = c.organization_id and a.user_id = c.assigned_to
    join organization_members m on m.organization_id = a.organization_id and m.user_id = a.user_id
    where c.id = v.contact_id;
  if owner is null then return new; end if;
  update conversations set mode = 'human', assigned_to = owner where id = v.id;
  insert into lead_assignments(organization_id, conversation_id, contact_id, user_id, method, reason)
    values (v.organization_id, v.id, v.contact_id, owner, 'dono_anterior', 'retorno por ' || v.channel || ' de credor já atendido por esta atendente');
  insert into conversation_messages(organization_id, conversation_id, direction, author, body, delivery_status)
    values (v.organization_id, v.id, 'internal', 'sistema', 'Retorno recebido por ' || v.channel || '. Encaminhado direto à atendente responsável por este credor (sem passar pela Lara).', 'recorded');
  perform _audit_sys(v.organization_id, 'lead.assign', 'conversation', v.id::text, jsonb_build_object('to', owner, 'method', 'dono_anterior', 'via', 'retorno ' || v.channel));
  return new;
end $$;
revoke all on function public.trg_route_inbound() from public, anon, authenticated;
create trigger a_route_inbound after insert on public.conversation_messages for each row execute function public.trg_route_inbound();

-- E-mail recebido (Resend, evento email.received): vira mensagem do credor, se o remetente for um e-mail cadastrado.
create or replace function public.trg_email_inbound() returns trigger
language plpgsql security definer set search_path = public as $$
declare ct uuid; cid uuid; sender text := lower(coalesce(new.payload->>'from', ''));
begin
  if new.payload->>'kind' <> 'email.inbound' then return new; end if;
  sender := coalesce(substring(sender from '<([^>]+)>'), sender);
  select contact_id into ct from contact_emails where organization_id = new.organization_id and lower(email) = sender limit 1;
  if ct is null then return new; end if;
  select id into cid from conversations where contact_id = ct and channel = 'email' and status = 'open' order by created_at desc limit 1;
  if cid is null then insert into conversations(organization_id, contact_id, channel, last_message_at) values (new.organization_id, ct, 'email', now()) returning id into cid; end if;
  insert into conversation_messages(organization_id, conversation_id, direction, author, body, external_id, delivery_status)
    values (new.organization_id, cid, 'in', 'contato', 'E-mail recebido. Assunto: ' || left(coalesce(new.payload->>'subject', '(sem assunto)'), 200) || E'\n(O texto completo do e-mail deve ser lido no provedor de e-mail.)', 'em:' || new.external_event_id, 'recorded') on conflict do nothing;
  update conversations set last_message_at = now() where id = cid;
  return new;
end $$;
revoke all on function public.trg_email_inbound() from public, anon, authenticated;
create trigger email_inbound after insert on public.provider_webhook_events for each row execute function public.trg_email_inbound();

-- Resumo e resposta sugerida (rascunho; nunca é enviado sozinho)
create table public.lead_briefs (
  conversation_id uuid primary key references public.conversations(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  summary text not null, suggestion text, flags text[] not null default '{}',
  based_on int not null default 0, model text, requested_by uuid, created_at timestamptz not null default now()
);
alter table public.lead_briefs enable row level security;
create policy lead_briefs_read on public.lead_briefs for select to authenticated using (exists (select 1 from public.conversations c where c.id = conversation_id));

create or replace function public._lead_dossier(p_conv uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v conversations; ct contacts;
begin
  select * into v from conversations where id = p_conv; select * into ct from contacts where id = v.contact_id;
  return jsonb_build_object(
    'contact', jsonb_build_object('name', ct.full_name, 'stage', ct.stage, 'status', ct.status, 'info', ct.creditor_info),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('campaign', cm.name, 'state', cc.state, 'attempts', cc.attempts)) from campaign_contacts cc join campaigns cm on cm.id = cc.campaign_id where cc.contact_id = ct.id), '[]'),
    'calls', coalesce((select jsonb_agg(q.x order by q.x->>'at' desc) from (select jsonb_build_object('at', started_at, 'status', status, 'outcome', outcome, 'duration_s', duration_s) x from calls where contact_id = ct.id order by started_at desc limit 15) q), '[]'),
    'conversations', coalesce((select jsonb_agg(jsonb_build_object('id', cv.id, 'channel', cv.channel, 'mode', cv.mode, 'messages',
        (select coalesce(jsonb_agg(z.m order by z.m->>'at'), '[]') from (select jsonb_build_object('dir', cm2.direction, 'author', case when cm2.author like 'user:%' then 'equipe' else cm2.author end, 'body', left(cm2.body, 1200), 'at', cm2.created_at) m
           from conversation_messages cm2 where cm2.conversation_id = cv.id order by cm2.created_at desc limit 40) z)))
      from conversations cv where cv.contact_id = ct.id), '[]'),
    'owner_history', coalesce((select jsonb_agg(jsonb_build_object('method', l.method, 'at', l.created_at)) from (select * from lead_assignments where contact_id = ct.id order by created_at desc limit 8) l), '[]'));
end $$;
revoke all on function public._lead_dossier(uuid) from public, anon, authenticated;

create or replace function public.lead_dossier(p_conv uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not _can_work(p_conv) then raise exception 'não autorizado'; end if;
  return _lead_dossier(p_conv);
end $$;

-- Contexto para a IA gerar o resumo (chave só vai para o servidor do Next). Sem telefone, e-mail ou documento no que é enviado.
create or replace function public.brief_context(p_conv uuid) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare v conversations; ic integration_configs; sec text; s lara_settings; d jsonb; n int; b lead_briefs;
begin
  if not _can_work(p_conv) then raise exception 'não autorizado'; end if;
  select * into v from conversations where id = p_conv;
  select * into ic from integration_configs where organization_id = v.organization_id and provider = 'anthropic';
  if not found or not ic.enabled then return jsonb_build_object('error', 'A integração Anthropic não está ativa. Salve, teste e ative a chave em Configurações.'); end if;
  d := _lead_dossier(p_conv);
  select (select count(*) from conversation_messages m join conversations c on c.id = m.conversation_id where c.contact_id = v.contact_id and m.direction <> 'internal')
       + (select count(*) from calls where contact_id = v.contact_id) into n;
  select * into b from lead_briefs where conversation_id = p_conv;
  if found and b.based_on >= n then return jsonb_build_object('fresh', true); end if;
  if found and b.created_at > now() - interval '45 seconds' then return jsonb_build_object('error', 'Aguarde alguns segundos antes de gerar outro resumo.'); end if;
  select ds.decrypted_secret into sec from vault.decrypted_secrets ds where ds.id = ic.secret_id;
  select * into s from lara_settings where organization_id = v.organization_id;
  perform log_audit(v.organization_id, 'lead.brief_context', 'conversation', p_conv::text, '{}');
  return jsonb_build_object('dossier', d, 'count', n, 'secret', sec, 'model', coalesce(nullif(s.model, ''), 'claude-haiku-5-5'));
end $$;

create or replace function public.brief_save(p_conv uuid, p_summary text, p_suggestion text, p_flags text[], p_model text, p_based_on int) returns void
language plpgsql security definer set search_path = public as $$
declare v conversations;
begin
  if not _can_work(p_conv) then raise exception 'não autorizado'; end if;
  select * into v from conversations where id = p_conv;
  if length(trim(coalesce(p_summary, ''))) < 5 then raise exception 'resumo vazio'; end if;
  insert into lead_briefs(conversation_id, organization_id, summary, suggestion, flags, based_on, model, requested_by)
    values (p_conv, v.organization_id, left(p_summary, 4000), left(p_suggestion, 1500), coalesce(p_flags, '{}'), greatest(0, p_based_on), left(p_model, 60), auth.uid())
    on conflict (conversation_id) do update set summary = excluded.summary, suggestion = excluded.suggestion, flags = excluded.flags, based_on = excluded.based_on, model = excluded.model, requested_by = excluded.requested_by, created_at = now();
  perform log_audit(v.organization_id, 'lead.brief', 'conversation', p_conv::text, jsonb_build_object('flags', coalesce(p_flags, '{}')));
end $$;

grant execute on function public.lead_dossier(uuid), public.brief_context(uuid), public.brief_save(uuid, text, text, text[], text, int) to authenticated;
