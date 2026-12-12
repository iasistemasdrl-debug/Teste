-- Relatórios: números agregados por RPC (sem nomes, telefones, e-mails ou documentos). Cada geração fica na auditoria.
create or replace function public._rep_sec(p_name text, p_cols text[], p_rows jsonb) returns jsonb
language sql immutable as $$ select jsonb_build_object('name', p_name, 'columns', to_jsonb(p_cols), 'rows', coalesce(p_rows, '[]'::jsonb)) $$;
revoke all on function public._rep_sec(text,text[],jsonb) from public, anon, authenticated;

create or replace function public.report_data(org uuid, p_kind text, p_from date, p_to date, p_fmt text default 'tela') returns jsonb
language plpgsql security definer set search_path = public as $$
declare f timestamptz := p_from::timestamptz; t timestamptz := (p_to + 1)::timestamptz; secs jsonb := '[]'; title text; pv jsonb;
begin
  if p_kind not in ('executivo','fila','protecao','ia','custos','auditoria') then raise exception 'relatório inválido'; end if;
  if p_to < p_from or p_to - p_from > 366 then raise exception 'período inválido (máximo 366 dias)'; end if;
  if not has_role(org, case p_kind when 'custos' then array['master_admin','admin','finance']::app_role[] when 'auditoria' then array['master_admin','admin']::app_role[] else array['master_admin','admin','supervisor']::app_role[] end) then raise exception 'não autorizado'; end if;

  if p_kind = 'executivo' then
    title := 'Relatório executivo';
    secs := secs
      || _rep_sec('Contatos por etapa do funil (situação atual)', array['Etapa','Contatos'], (select jsonb_agg(jsonb_build_array(coalesce(stage,'(sem etapa)'), n) order by n desc) from (select stage, count(*) n from contacts where organization_id = org group by stage) x))
      || _rep_sec('Contatos por situação (atual)', array['Situação','Contatos'], (select jsonb_agg(jsonb_build_array(status, n) order by n desc) from (select status, count(*) n from contacts where organization_id = org group by status) x))
      || _rep_sec('Campanhas (situação atual)', array['Campanha','Situação','Canais','Contatos'], (select jsonb_agg(jsonb_build_array(c.name, c.status, array_to_string(c.channels, ', '), (select count(*) from campaign_contacts cc where cc.campaign_id = c.id)) order by c.created_at desc) from campaigns c where c.organization_id = org))
      || _rep_sec('Conversas iniciadas no período', array['Canal','Modo','Conversas'], (select jsonb_agg(jsonb_build_array(channel, mode, n) order by n desc) from (select channel, mode, count(*) n from conversations where organization_id = org and created_at >= f and created_at < t group by channel, mode) x))
      || _rep_sec('Mensagens enviadas no período', array['Autor','Situação de entrega','Mensagens'], (select jsonb_agg(jsonb_build_array(a, s, n) order by n desc) from (select case when author like 'user:%' then 'equipe' else author end a, coalesce(delivery_status,'-') s, count(*) n from conversation_messages where organization_id = org and direction = 'out' and created_at >= f and created_at < t group by 1,2) x))
      || _rep_sec('Pedidos de não contato registrados no período', array['Motivo','Origem','Registros'], (select jsonb_agg(jsonb_build_array(reason, source, n) order by n desc) from (select reason, source, count(*) n from contact_suppressions where organization_id = org and created_at >= f and created_at < t group by reason, source) x));
  elsif p_kind = 'fila' then
    title := 'Relatório de filas e envios';
    secs := secs
      || _rep_sec('Jobs criados no período, por fila e situação', array['Fila','Situação','Jobs'], (select jsonb_agg(jsonb_build_array(queue, status, n) order by queue, status) from (select queue, status, count(*) n from jobs where organization_id = org and created_at >= f and created_at < t group by queue, status) x))
      || _rep_sec('Falhas definitivas e bloqueios (principais motivos)', array['Fila','Situação','Motivo','Jobs'], (select jsonb_agg(jsonb_build_array(queue, status, m, n) order by n desc) from (select queue, status, left(coalesce(last_error,'(sem motivo)'), 90) m, count(*) n from jobs where organization_id = org and created_at >= f and created_at < t and status in ('dead','cancelled') group by 1,2,3 order by n desc limit 30) x))
      || _rep_sec('Linhas de envio (situação atual)', array['Tipo','Situação','Ativa','Linhas'], (select jsonb_agg(jsonb_build_array(kind, status, enabled, n)) from (select kind, status, enabled, count(*) n from channel_lines where organization_id = org group by 1,2,3) x));
  elsif p_kind = 'protecao' then
    title := 'Relatório de proteção e incidentes';
    secs := secs
      || _rep_sec('Disjuntores (situação atual)', array['Escopo','Chave','Estado','Motivo','Alterado em'], (select jsonb_agg(jsonb_build_array(scope, key, state, coalesce(reason,''), changed_at) order by scope, key) from circuit_breakers where organization_id = org))
      || _rep_sec('Mudanças de disjuntor no período', array['Escopo','Chave','Novo estado','Motivo','Quando'], (select jsonb_agg(jsonb_build_array(scope, key, to_state, coalesce(reason,''), created_at) order by created_at desc) from (select * from circuit_breaker_events where organization_id = org and created_at >= f and created_at < t order by created_at desc limit 200) x))
      || _rep_sec('Incidentes abertos no período', array['Nº','Gravidade','Situação','Canal','Provedor','Descrição','Aberto em','Resolvido em'], (select jsonb_agg(jsonb_build_array(id, severity, status, coalesce(channel,''), coalesce(provider,''), left(description,200), opened_at, resolved_at) order by opened_at desc) from (select * from operational_incidents where organization_id = org and opened_at >= f and opened_at < t order by opened_at desc limit 300) x))
      || _rep_sec('Números (situação atual)', array['Situação','Números'], (select jsonb_agg(jsonb_build_array(status, n)) from (select status, count(*) n from phone_numbers where organization_id = org group by status) x))
      || _rep_sec('Alertas enviados no período', array['Canal','Alertas'], (select jsonb_agg(jsonb_build_array(channel, n)) from (select channel, count(*) n from alert_history where organization_id = org and sent_at >= f and sent_at < t group by channel) x));
  elsif p_kind = 'ia' then
    title := 'Relatório de qualidade da Lara (IA)';
    secs := secs
      || _rep_sec('Respostas da Lara no período', array['Ação','Origem','Respostas','Tokens de entrada','Tokens de saída'], (select jsonb_agg(jsonb_build_array(action, via, n, ti, "to") order by n desc) from (select action, via, count(*) n, sum(in_tokens) ti, sum(out_tokens) "to" from ai_interactions where organization_id = org and created_at >= f and created_at < t group by action, via) x))
      || _rep_sec('Auditoria das respostas no período', array['Avaliadas','Nota média','Aguardando revisão','Aprovadas','Reprovadas','Sem revisão necessária'], (select jsonb_build_array(jsonb_build_array(count(*), coalesce(round(avg(score)),0), count(*) filter (where human_status = 'pending'), count(*) filter (where human_status = 'approved'), count(*) filter (where human_status = 'rejected'), count(*) filter (where human_status = 'not_required'))) from ai_evaluations where organization_id = org and created_at >= f and created_at < t))
      || _rep_sec('Violações detectadas por regra', array['Violação','Ocorrências'], (select jsonb_agg(jsonb_build_array(v, n) order by n desc) from (select v, count(*) n from ai_evaluations e, unnest(e.violations) v where e.organization_id = org and e.created_at >= f and e.created_at < t group by v) x))
      || _rep_sec('Versões do prompt e cenários aprovados (última execução de cada cenário)', array['Versão','Nome','Situação','Cenários aprovados','Cenários rodados'], (select jsonb_agg(jsonb_build_array(v.version, v.name, v.status, coalesce(r.ok,0), coalesce(r.total,0)) order by v.version desc) from ai_prompt_versions v left join lateral (select count(*) filter (where passed) ok, count(*) total from (select distinct on (scenario) passed from ai_sim_runs where prompt_version_id = v.id order by scenario, created_at desc) z) r on true where v.organization_id = org and v.kind = 'lara'))
      || _rep_sec('Base de conhecimento (situação atual)', array['Situação','Liberado para a Lara','Documentos'], (select jsonb_agg(jsonb_build_array(status, use_in_lara, n)) from (select status, use_in_lara, count(*) n from kb_documents where organization_id = org group by 1,2) x))
      || _rep_sec('Perguntas internas no período', array['Perguntas','Respondidas com a base','Sem resposta na base'], (select jsonb_build_array(jsonb_build_array(count(*), count(*) filter (where answered), count(*) filter (where not answered))) from kb_questions where organization_id = org and created_at >= f and created_at < t));
  elsif p_kind = 'custos' then
    title := 'Relatório de custos';
    secs := secs
      || _rep_sec('Custos por provedor e tipo (R$)', array['Provedor','Tipo','Eventos','Total (R$)'], (select jsonb_agg(jsonb_build_array(provider, kind, n, round(total / 100.0, 2)) order by provider, kind) from (select provider, kind, count(*) n, sum(amount_cents) total from cost_events where organization_id = org and occurred_at >= f and occurred_at < t group by 1,2) x))
      || _rep_sec('Custos por mês (R$)', array['Mês','Tipo','Total (R$)'], (select jsonb_agg(jsonb_build_array(m, kind, round(total / 100.0, 2)) order by m, kind) from (select to_char(occurred_at, 'YYYY-MM') m, kind, sum(amount_cents) total from cost_events where organization_id = org and occurred_at >= f and occurred_at < t group by 1,2) x));
  else
    title := 'Relatório de auditoria';
    secs := secs
      || _rep_sec('Ações registradas no período', array['Ação','Origem','Eventos'], (select jsonb_agg(jsonb_build_array(action, actor_type, n) order by n desc) from (select action, actor_type, count(*) n from audit_events where organization_id = org and created_at >= f and created_at < t group by 1,2 order by n desc limit 200) x))
      || _rep_sec('Últimos 500 eventos do período', array['Nº','Quando','Origem','Ação','Entidade'], (select jsonb_agg(jsonb_build_array(id, created_at, actor_type, action, coalesce(entity_type,'')) order by id desc) from (select * from audit_events where organization_id = org and created_at >= f and created_at < t order by id desc limit 500) x));
  end if;
  perform log_audit(org, 'report.generate', 'report', p_kind, jsonb_build_object('fmt', p_fmt, 'from', p_from, 'to', p_to));
  return jsonb_build_object('kind', p_kind, 'title', title, 'from', p_from, 'to', p_to, 'generated_at', now(), 'sections', secs);
end $$;
revoke all on function public.report_data(uuid,text,date,date,text) from public, anon;
grant execute on function public.report_data(uuid,text,date,date,text) to authenticated;
