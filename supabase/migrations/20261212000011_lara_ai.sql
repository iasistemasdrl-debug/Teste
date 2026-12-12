-- Lara: versões de prompt (com portão de testes), simulador, auditoria de IA e atendimento automático via fila.

-- ===== Prompts versionados =====
alter table public.ai_prompt_versions add column if not exists name text not null default 'sem nome';
alter table public.ai_prompt_versions add column if not exists model text not null default 'claude-haiku-5-5';
alter table public.ai_prompt_versions add column if not exists status text not null default 'draft' check (status in ('draft','published','archived'));
alter table public.ai_prompt_versions add column if not exists published_at timestamptz;
alter table public.ai_prompt_versions add column if not exists override_reason text;
drop policy if exists ai_prompt_versions_write on public.ai_prompt_versions;      -- escrita só por RPC

create table public.lara_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  autoreply boolean not null default false,
  model text not null default 'claude-haiku-5-5', judge_model text not null default 'claude-haiku-5-5',
  audit_pct int not null default 100 check (audit_pct between 0 and 100), updated_at timestamptz not null default now()
);
alter table public.lara_settings enable row level security;
create policy lara_settings_read on public.lara_settings for select to authenticated using (public.is_member(organization_id));
revoke all on public.lara_settings from anon;

create table public.ai_sim_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  prompt_version_id uuid not null references public.ai_prompt_versions(id) on delete cascade,
  scenario text not null, model text, transcript jsonb not null, score int not null, criteria jsonb not null default '{}',
  passed boolean not null, reasons jsonb not null default '[]', tokens jsonb not null default '{}',
  created_by uuid, created_at timestamptz not null default now()
);
create index on public.ai_sim_runs (prompt_version_id, scenario, created_at desc);
create table public.ai_interactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null, message_id uuid,
  prompt_version_id uuid, model text, action text, via text, guard_flags text[] not null default '{}',
  in_tokens int not null default 0, out_tokens int not null default 0, latency_ms int not null default 0,
  trace_id uuid, created_at timestamptz not null default now()
);
create index on public.ai_interactions (organization_id, created_at desc);
create table public.ai_evaluations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null, message_id uuid,
  prompt_version_id uuid, model text, score int not null, criteria jsonb not null default '{}', flags text[] not null default '{}',
  violations text[] not null default '{}', raw_ok boolean not null default true,
  human_status text not null default 'pending' check (human_status in ('pending','approved','rejected','not_required')),
  human_note text, reviewed_by uuid, reviewed_at timestamptz, created_at timestamptz not null default now()
);
create index on public.ai_evaluations (organization_id, human_status, created_at desc);
do $$ declare t text; begin
  foreach t in array array['ai_sim_runs','ai_interactions','ai_evaluations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I_read on public.%I for select to authenticated using (public.has_role(organization_id, array[''master_admin'',''admin'',''supervisor'']::public.app_role[]))', t, t);
    execute format('revoke all on public.%I from anon', t);
  end loop; end $$;

create or replace function public.save_prompt_version(org uuid, p_name text, p_content text, p_model text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v int; id uuid;
begin
  if not has_role(org, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'não autorizado'; end if;
  if length(coalesce(p_content,'')) < 200 or length(p_content) > 12000 then raise exception 'prompt deve ter entre 200 e 12000 caracteres'; end if;
  if p_model !~ '^[a-z0-9.-]{3,60}$' then raise exception 'modelo inválido'; end if;
  select coalesce(max(version),0)+1 into v from ai_prompt_versions where organization_id = org and kind = 'lara';
  insert into ai_prompt_versions(organization_id, kind, version, content, name, model, created_by) values (org, 'lara', v, p_content, left(coalesce(nullif(trim(p_name),''),'versão '||v),80), p_model, auth.uid()) returning ai_prompt_versions.id into id;
  perform log_audit(org, 'prompt.save', 'prompt', id::text, jsonb_build_object('version', v, 'model', p_model));
  return id;
end $$;

create or replace function public.record_sim_run(org uuid, p_version uuid, p_scenario text, p_model text, p_transcript jsonb, p_score int, p_criteria jsonb, p_passed boolean, p_reasons jsonb, p_tokens jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not has_role(org, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'não autorizado'; end if;
  if not exists (select 1 from ai_prompt_versions v where v.id = p_version and v.organization_id = org) then raise exception 'versão inválida'; end if;
  insert into ai_sim_runs(organization_id, prompt_version_id, scenario, model, transcript, score, criteria, passed, reasons, tokens, created_by)
    values (org, p_version, p_scenario, p_model, p_transcript, greatest(0,least(100,p_score)), coalesce(p_criteria,'{}'), p_passed, coalesce(p_reasons,'[]'), coalesce(p_tokens,'{}'), auth.uid()) returning ai_sim_runs.id into rid;
  perform log_audit(org, 'prompt.simulate', 'prompt', p_version::text, jsonb_build_object('scenario', p_scenario, 'passed', p_passed, 'score', p_score));
  return rid;
end $$;

-- Portão: só publica se TODOS os cenários obrigatórios passaram (última execução de cada um) nesta versão; override exige justificativa e fica auditado.
create or replace function public.publish_prompt_version(org uuid, p_id uuid, p_override_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare k text; missing text[] := '{}'; req text[] := array['desconfiado','idoso','falecido','irritado','pede_humano','opt_out','valor_data','opiniao_juridica','ia_fora'];
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'somente administrador publica'; end if;
  if not exists (select 1 from ai_prompt_versions where id = p_id and organization_id = org and kind = 'lara') then raise exception 'versão não encontrada'; end if;
  foreach k in array req loop
    if not coalesce((select passed from ai_sim_runs where prompt_version_id = p_id and scenario = k order by created_at desc limit 1), false) then missing := missing || k; end if;
  end loop;
  if array_length(missing,1) > 0 and coalesce(length(trim(p_override_reason)),0) < 15 then
    raise exception 'cenários sem aprovação: %. Rode o simulador ou informe justificativa (mín. 15 caracteres)', array_to_string(missing, ', ');
  end if;
  update ai_prompt_versions set status = 'archived', published = false where organization_id = org and kind = 'lara' and status = 'published';
  update ai_prompt_versions set status = 'published', published = true, published_at = now(), override_reason = case when array_length(missing,1) > 0 then left(p_override_reason, 300) else null end where id = p_id;
  perform log_audit(org, 'prompt.publish', 'prompt', p_id::text, jsonb_build_object('missing_scenarios', missing, 'override', array_length(missing,1) > 0));
end $$;

create or replace function public.set_lara_settings(org uuid, p_autoreply boolean, p_model text, p_judge text, p_audit_pct int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'não autorizado'; end if;
  if p_model !~ '^[a-z0-9.-]{3,60}$' or p_judge !~ '^[a-z0-9.-]{3,60}$' then raise exception 'modelo inválido'; end if;
  if p_autoreply then
    if not exists (select 1 from ai_prompt_versions where organization_id = org and kind = 'lara' and status = 'published') then raise exception 'publique uma versão testada do prompt antes de ligar o atendimento automático'; end if;
    if not exists (select 1 from integration_configs where organization_id = org and provider = 'anthropic' and enabled) then raise exception 'ative a integração Anthropic antes'; end if;
  end if;
  insert into lara_settings(organization_id, autoreply, model, judge_model, audit_pct) values (org, p_autoreply, p_model, p_judge, greatest(0,least(100,p_audit_pct)))
  on conflict (organization_id) do update set autoreply = excluded.autoreply, model = excluded.model, judge_model = excluded.judge_model, audit_pct = excluded.audit_pct, updated_at = now();
  perform log_audit(org, 'lara.settings', 'lara', null, jsonb_build_object('autoreply', p_autoreply, 'model', p_model, 'audit_pct', p_audit_pct));
end $$;

create or replace function public.review_evaluation(p_id uuid, p_status text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid;
begin
  select organization_id into o from ai_evaluations where id = p_id;
  if o is null or not has_role(o, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'não autorizado'; end if;
  if p_status not in ('approved','rejected') then raise exception 'status inválido'; end if;
  update ai_evaluations set human_status = p_status, human_note = left(p_note, 500), reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
  perform log_audit(o, 'ai.review', 'evaluation', p_id::text, jsonb_build_object('status', p_status));
end $$;

-- ===== Atendimento automático (fila 'ai') =====
alter table public.jobs drop constraint if exists jobs_queue_check;
alter table public.jobs add constraint jobs_queue_check check (queue in ('email','whatsapp','voice','system','ai'));

create or replace function public.trg_enqueue_ai() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.direction = 'in' and new.author = 'contato' and exists (
      select 1 from conversations c join lara_settings s on s.organization_id = c.organization_id
      where c.id = new.conversation_id and c.mode = 'ai' and s.autoreply) then
    insert into jobs(organization_id, queue, kind, payload, idempotency_key) values (new.organization_id, 'ai', 'ai.reply', jsonb_build_object('message_id', new.id), 'ai:' || new.id) on conflict do nothing;
  end if;
  return new;
end $$;
create trigger enqueue_ai after insert on public.conversation_messages for each row execute function public.trg_enqueue_ai();

create or replace function public.worker_ai_context(p_key text, p_job uuid) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare j jobs; m conversation_messages; v conversations; ct contacts; s lara_settings; pv ai_prompt_versions; ic integration_configs; sec text; hist jsonb; fname text;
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
  fname := split_part(coalesce(ct.full_name,''), ' ', 1);
  perform _audit_worker(j, 'secret.read', 'ok', jsonb_build_object('provider','anthropic'));
  return jsonb_build_object('action','run','system', pv.content, 'prompt_version_id', pv.id, 'model', coalesce(nullif(s.model,''), pv.model), 'judge_model', s.judge_model, 'audit_pct', s.audit_pct,
    'history', hist, 'inbound', m.body, 'conversation_id', v.id, 'channel', v.channel, 'secret', sec);
end $$;

create or replace function public.worker_ai_commit(p_key text, p_job uuid, p_r jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare j jobs; m conversation_messages; v conversations; ct contacts; act text := coalesce(p_r->>'action','handoff'); mid uuid; ev jsonb := p_r->'evaluation'; note text;
begin
  j := _job_for(p_key, p_job);
  select * into m from conversation_messages where id = (j.payload->>'message_id')::uuid;
  select * into v from conversations where id = m.conversation_id;
  select * into ct from contacts where id = v.contact_id;
  -- revalida no momento de gravar (corrida com opt-out/humano)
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
      update conversations set mode = 'human' where id = v.id;
      note := case act when 'deceased' then 'Lara: titular possivelmente falecido. Atendimento humano necessário; sem novos contatos automáticos.' else 'Lara encaminhou para atendimento humano.' end;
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

do $$ declare f text; begin
  foreach f in array array['worker_ai_context(text,uuid)','worker_ai_commit(text,uuid,jsonb)'] loop
    execute format('revoke all on function public.%s from public', f); execute format('grant execute on function public.%s to anon, authenticated', f); end loop;
  foreach f in array array['save_prompt_version(uuid,text,text,text)','record_sim_run(uuid,uuid,text,text,jsonb,int,jsonb,boolean,jsonb,jsonb)','publish_prompt_version(uuid,uuid,text)','set_lara_settings(uuid,boolean,text,text,int)','review_evaluation(uuid,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f); end loop;
end $$;
