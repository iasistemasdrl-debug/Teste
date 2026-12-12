-- Base de conhecimento (busca textual em português, sem provedor externo) e "Pergunte à Lara".
-- Só documentos PUBLICADOS são usados. Editar um documento publicado o devolve a rascunho (precisa ser aprovado de novo).
create table public.kb_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  title text not null check (length(title) between 3 and 200),
  category text not null check (category in ('roteiro','faq','politica','objecao','juridico_aprovado','outro')),
  content text not null check (length(content) between 20 and 20000),
  use_in_lara boolean not null default false,          -- pode embasar respostas automáticas ao contato
  status text not null default 'draft' check (status in ('draft','published','archived')),
  version int not null default 1,
  tsv tsvector generated always as (setweight(to_tsvector('portuguese', coalesce(title,'')),'A') || setweight(to_tsvector('portuguese', coalesce(content,'')),'B')) stored,
  created_by uuid, approved_by uuid, approved_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index kb_documents_tsv_idx on public.kb_documents using gin (tsv);
create index kb_documents_org_idx on public.kb_documents (organization_id, status, updated_at desc);
create table public.kb_questions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid, question text not null, source_ids uuid[] not null default '{}', answered boolean not null default false,
  in_tokens int not null default 0, out_tokens int not null default 0, created_at timestamptz not null default now()
);
create index on public.kb_questions (organization_id, created_at desc);
alter table public.kb_documents enable row level security;
alter table public.kb_questions enable row level security;
revoke all on public.kb_documents, public.kb_questions from anon;
create policy kb_documents_read on public.kb_documents for select to authenticated using (public.has_role(organization_id, array['master_admin','admin','supervisor','operator','lawyer','finance']::public.app_role[]));
create policy kb_questions_read on public.kb_questions for select to authenticated using (public.has_role(organization_id, array['master_admin','admin','supervisor']::public.app_role[]));

-- Busca interna: OR entre as palavras úteis da pergunta, ordenada por relevância. Só publicados.
create or replace function public._kb_search(org uuid, q text, only_lara boolean, lim int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare tq tsquery; words text[];
begin
  select array_agg(w) into words from (select distinct w from regexp_split_to_table(lower(coalesce(q,'')), '[^[:alnum:]áàâãéêíóôõúç]+') w where length(w) >= 3 limit 12) s;
  if words is null then return '[]'::jsonb; end if;
  begin tq := to_tsquery('portuguese', array_to_string(words, ' | ')); exception when others then return '[]'::jsonb; end;
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'category', r.category, 'content', left(r.content, 1500)))
    from (select d.id, d.title, d.category, d.content from kb_documents d
          where d.organization_id = org and d.status = 'published' and (not only_lara or d.use_in_lara) and d.tsv @@ tq
          order by ts_rank(d.tsv, tq) desc limit greatest(1, least(lim, 8))) r), '[]'::jsonb);
end $$;
revoke all on function public._kb_search(uuid,text,boolean,int) from public, anon, authenticated;

create or replace function public.kb_save_document(org uuid, p_id uuid, p_title text, p_category text, p_content text, p_use_in_lara boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not has_role(org, array['master_admin','admin','supervisor','lawyer']::app_role[]) then raise exception 'não autorizado'; end if;
  if length(trim(coalesce(p_title,''))) < 3 or length(trim(coalesce(p_content,''))) < 20 then raise exception 'título (3+) e conteúdo (20+ caracteres) são obrigatórios'; end if;
  if p_id is null then
    insert into kb_documents(organization_id, title, category, content, use_in_lara, created_by) values (org, trim(p_title), p_category, trim(p_content), coalesce(p_use_in_lara,false), auth.uid()) returning id into rid;
  else
    update kb_documents set title = trim(p_title), category = p_category, content = trim(p_content), use_in_lara = coalesce(p_use_in_lara,false),
      status = 'draft', version = version + 1, approved_by = null, approved_at = null, updated_at = now()
      where id = p_id and organization_id = org returning id into rid;
    if rid is null then raise exception 'documento não encontrado'; end if;
  end if;
  perform log_audit(org, 'kb.save', 'kb_document', rid::text, jsonb_build_object('use_in_lara', coalesce(p_use_in_lara,false)));
  return rid;
end $$;

create or replace function public.kb_set_status(org uuid, p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin','supervisor','lawyer']::app_role[]) then raise exception 'não autorizado'; end if;
  if p_status not in ('published','archived','draft') then raise exception 'status inválido'; end if;
  update kb_documents set status = p_status, updated_at = now(),
    approved_by = case when p_status = 'published' then auth.uid() else null end, approved_at = case when p_status = 'published' then now() else null end
    where id = p_id and organization_id = org;
  if not found then raise exception 'documento não encontrado'; end if;
  perform log_audit(org, 'kb.' || p_status, 'kb_document', p_id::text, '{}');
end $$;

-- "Pergunte à Lara": devolve as fontes publicadas + a chave (somente ao servidor do sistema, nunca ao navegador).
create or replace function public.kb_ask_context(org uuid, q text) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare ic integration_configs; sec text; s lara_settings;
begin
  if not has_role(org, array['master_admin','admin','supervisor','operator','lawyer']::app_role[]) then raise exception 'não autorizado'; end if;
  select * into ic from integration_configs where organization_id = org and provider = 'anthropic';
  if not found or not ic.enabled then return jsonb_build_object('error', 'A integração Anthropic não está ativa. Salve, teste e ative a chave em Configurações.'); end if;
  select ds.decrypted_secret into sec from vault.decrypted_secrets ds where ds.id = ic.secret_id;
  select * into s from lara_settings where organization_id = org;
  perform log_audit(org, 'kb.ask', 'kb', null, '{}');
  return jsonb_build_object('sources', _kb_search(org, q, false, 5), 'secret', sec, 'model', coalesce(nullif(s.model,''), 'claude-haiku-5-5'));
end $$;

create or replace function public.kb_log_ask(org uuid, q text, p_sources uuid[], p_answered boolean, p_in int, p_out int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin','supervisor','operator','lawyer']::app_role[]) then raise exception 'não autorizado'; end if;
  insert into kb_questions(organization_id, user_id, question, source_ids, answered, in_tokens, out_tokens) values (org, auth.uid(), left(q, 500), coalesce(p_sources,'{}'), p_answered, greatest(0,p_in), greatest(0,p_out));
end $$;

do $$ declare f text; begin
  foreach f in array array['kb_save_document(uuid,uuid,text,text,text,boolean)','kb_set_status(uuid,uuid,text)','kb_ask_context(uuid,text)','kb_log_ask(uuid,text,uuid[],boolean,int,int)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f); end loop;
end $$;

-- Atendimento automático passa a receber trechos PUBLICADOS e liberados para a Lara; os ids usados ficam na trilha de auditoria.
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
    'history', hist, 'inbound', m.body, 'kb', kbj, 'conversation_id', v.id, 'channel', v.channel, 'secret', sec);
end $$;

revoke all on function public.worker_ai_context(text,uuid) from public;
grant execute on function public.worker_ai_context(text,uuid) to anon, authenticated;
