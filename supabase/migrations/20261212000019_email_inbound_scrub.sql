-- E-mail recebido: remetente e assunto não ficam no registro bruto do webhook (dados pessoais); só na mensagem da conversa.
create or replace function public.trg_email_inbound() returns trigger
language plpgsql security definer set search_path = public as $$
declare ct uuid; cid uuid; sender text := lower(coalesce(new.payload->>'from', ''));
begin
  if new.payload->>'kind' <> 'email.inbound' then return new; end if;
  sender := coalesce(substring(sender from '<([^>]+)>'), sender);
  select contact_id into ct from contact_emails where organization_id = new.organization_id and lower(email) = sender limit 1;
  if ct is not null then
    select id into cid from conversations where contact_id = ct and channel = 'email' and status = 'open' order by created_at desc limit 1;
    if cid is null then insert into conversations(organization_id, contact_id, channel, last_message_at) values (new.organization_id, ct, 'email', now()) returning id into cid; end if;
    insert into conversation_messages(organization_id, conversation_id, direction, author, body, external_id, delivery_status)
      values (new.organization_id, cid, 'in', 'contato', 'E-mail recebido. Assunto: ' || left(coalesce(new.payload->>'subject', '(sem assunto)'), 200) || E'\n(O texto completo do e-mail deve ser lido no provedor de e-mail.)', 'em:' || new.external_event_id, 'recorded') on conflict do nothing;
    update conversations set last_message_at = now() where id = cid;
  end if;
  update provider_webhook_events set payload = payload - 'from' - 'subject' where organization_id = new.organization_id and provider = new.provider and external_event_id = new.external_event_id;
  return new;
end $$;
