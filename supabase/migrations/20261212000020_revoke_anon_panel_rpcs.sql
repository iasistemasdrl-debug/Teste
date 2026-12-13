-- Funções do painel (equipe, fila da vez, resumo da Lara, identidade) não são chamáveis sem login.
-- (worker_* e webhook_ingest continuam abertas a anon DE PROPÓSITO: validam chave de worker / token por hash dentro da função.)
revoke execute on function
  public.assign_conversation(uuid, uuid, text), public.attendant_enroll(uuid, uuid, boolean), public.attendant_set_available(uuid, uuid, boolean),
  public.brief_context(uuid), public.brief_save(uuid, text, text, text[], text, int), public.distribute_waiting(uuid),
  public.distribution_overview(uuid, date, date), public.lead_dossier(uuid), public.org_set_brand(uuid, jsonb),
  public.team_create_user(uuid, text, text, app_role, text, text), public.team_list(uuid),
  public.team_update(uuid, uuid, text, app_role, text, text, text, boolean)
from public, anon;
