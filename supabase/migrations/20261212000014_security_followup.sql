-- Funções de gatilho não devem ser chamáveis via API; _rep_sec com search_path fixo.
revoke all on function public.trg_enqueue_ai() from public, anon, authenticated;
revoke all on function public.trg_enqueue_message() from public, anon, authenticated;
alter function public._rep_sec(text, text[], jsonb) set search_path = public;
