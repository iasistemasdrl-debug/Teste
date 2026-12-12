alter function public.block_audit_mutation() set search_path = public;
alter function public.touch_updated_at() set search_path = public;
revoke all on function public.handle_new_user() from public, anon, authenticated;
create schema if not exists extensions;
alter extension vector set schema extensions;
alter extension btree_gist set schema extensions;
create policy integration_configs_deny on public.integration_configs for select to authenticated using (false);
