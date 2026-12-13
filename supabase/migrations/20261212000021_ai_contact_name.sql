-- A Lara recebe o nome cadastrado do credor (o worker usa só o primeiro nome, validado).
create or replace function public.worker_ai_context(p_key text, p_job uuid) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare j jobs; m conversation_messages; v conversations; ct contacts; s lara_settings; pv ai_prompt_versions; ic integration_configs; sec text; hist jsonb; fname text; kbj jsonb;
begin
  j := _job_for(p_key, p_job);
  select * into m from conversation_messages where id = (j.payload->>'message_id')::uuid;
  if not found then return jsonb_build_object('action','skip','reason','mensagem não encontrada'); end if;
  select * into v from conversations where id = m.conversation_id;
  select * into ct from contacts where id = v.contact_id;
  select * into s from lara_settings where organization_id = j.organization_id;
  if not found or not s.autoreply then return jsonb_build_object('action','skip','reason','atendimento automático desligado'); end if;
  if v.mode <> 'ai' then return jsonb_build_object('action','skip','reason','conversa em atendimento humano'); end if;
  if ct.status = 'do_not_contact' or exists (select 1 from contact_suppressions x where x.contact_id = ct.id) then return jsonb_build_object('action','skip','reason','contato com restrição'); end if;
  if exists (select 1 from conversation_messages x where x.conversation_id = v.id and x.direction = 'in' and x.created_at > m.created_at) then return jsonb_build_object('action','skip','reason','há mensagem mais recente'); end if;
  if exists (select 1 from conversation_messages x where x.conversation_id = v.id and x.direction = 'out' and x.author like 'user:%' and x.created_at > m.created_at) then return jsonb_build_object('action','skip','reason','humano já respondeu'); end if;
  if exists (select 1 from circuit_breakers b where b.organization_id = j.organization_id and b.state = 'open' and (b.scope = 'organization' or (b.scope = 'channel' and b.key = v.channel) or (b.scope = 'provider' and b.key = 'anthropic'))) then
    return jsonb_build_object('action','defer','reason','disjuntor aberto','retry_s',60); end if;
  select * into ic from integration_configs where organization_id = j.organization_id and provider = 'anthropic';
  if not found or not ic.enabled then return jsonb_build_object('action','defer','reason','integração anthropic inativa','retry_s',300); end if;
  select * into pv from ai_prompt_versions where organization_id = j.organization_id and kind = 'lara' and status = 'published';
  if not found then return jsonb_build_object('action','skip','reason','sem prompt publicado'); end if;
  select ds.decrypted_secret into sec from vault.decrypted_secrets ds where ds.id = ic.secret_id;
  select coalesce(jsonb_agg(q.h order by q.t), '[]') into hist from (
    select x.created_at as t, jsonb_build_object('role', case when x.direction = 'in' then 'user' else 'assistant' end, 'content', left(x.body, 1500)) as h
    from conversation_messages x where x.conversation_id = v.id and x.direction in ('in','out') and x.id <> m.id and x.created_at <= m.created_at order by x.created_at desc limit 14) q;
  kbj := _kb_search(j.organization_id, m.body, true, 4);
  perform _audit_worker(j, 'secret.read', 'ok', jsonb_build_object('provider','anthropic', 'kb_ids', (select coalesce(jsonb_agg(x->>'id'),'[]'::jsonb) from jsonb_array_elements(kbj) x)));
  return jsonb_build_object('action','run','system', pv.content, 'prompt_version_id', pv.id, 'model', coalesce(nullif(s.model,''), pv.model), 'judge_model', s.judge_model, 'audit_pct', s.audit_pct,
    'history', hist, 'inbound', m.body, 'kb', kbj, 'conversation_id', v.id, 'channel', v.channel, 'contact_name', ct.full_name, 'secret', sec);
end $$;
