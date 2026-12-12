-- Público elegível: exclui restrições, quem já tem reunião, quem já foi encaminhado/encerrado e quem não tem canal válido
create or replace function public.enroll_campaign(p_campaign uuid, p_limit int default 5000) returns int
language plpgsql set search_path = public as $$
declare c campaigns; n int;
begin
  select * into c from campaigns where id = p_campaign;
  if not found then raise exception 'campanha não encontrada'; end if;
  with elig as (
    select ct.id from contacts ct
    where ct.organization_id = c.organization_id
      and ct.status <> 'do_not_contact'
      and ct.stage not in ('reuniao_marcada','encaminhado_humano','em_negociacao','contrato_efetivado','encerrado')
      and not exists (select 1 from contact_suppressions s where s.contact_id = ct.id)
      and not exists (select 1 from appointments a where a.contact_id = ct.id and a.status = 'scheduled')
      and ( ((('voice' = any(c.channels)) or ('whatsapp' = any(c.channels))) and exists (select 1 from contact_phones p where p.contact_id = ct.id and p.valid))
         or ('email' = any(c.channels) and exists (select 1 from contact_emails e where e.contact_id = ct.id and e.valid)) )
      and not exists (select 1 from campaign_contacts cc where cc.campaign_id = c.id and cc.contact_id = ct.id)
    order by ct.created_at limit greatest(p_limit, 0)
  ), ins as (
    insert into campaign_contacts(campaign_id, contact_id, organization_id) select c.id, id, c.organization_id from elig returning 1
  ) select count(*) into n from ins;
  perform log_audit(c.organization_id, 'campaign.enroll', 'campaign', c.id::text, jsonb_build_object('enrolled', n));
  return n;
end $$;
revoke all on function public.enroll_campaign(uuid,int) from public, anon;
grant execute on function public.enroll_campaign(uuid,int) to authenticated;
