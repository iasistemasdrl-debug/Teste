-- ===== Equipe (pessoas e responsabilidades) e identidade da assessoria =====
create table public.member_details (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  area text, responsibility text, calendar_email text,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
alter table public.member_details enable row level security;
create policy member_details_read on public.member_details for select to authenticated
  using (public.has_role(organization_id, array['master_admin','admin','supervisor']::app_role[]) or user_id = auth.uid());

create or replace function public.team_list(org uuid)
returns table(user_id uuid, email text, full_name text, role app_role, area text, responsibility text, calendar_email text, active boolean, in_queue boolean, available boolean, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_role(org, array['master_admin','admin','supervisor']::app_role[]) then raise exception 'não autorizado'; end if;
  return query select m.user_id, u.email::text, coalesce(p.full_name, 'Usuário'), m.role, d.area, d.responsibility, d.calendar_email, coalesce(d.active, true),
    a.user_id is not null, coalesce(a.available, false), u.last_sign_in_at
  from organization_members m join auth.users u on u.id = m.user_id
  left join profiles p on p.id = m.user_id
  left join member_details d on d.organization_id = m.organization_id and d.user_id = m.user_id
  left join attendants a on a.organization_id = m.organization_id and a.user_id = m.user_id
  where m.organization_id = org order by 3;
end $$;

-- Cria a pessoa (sem service role): conta com senha provisória definida pelo servidor; o login é por e-mail e senha.
create or replace function public.team_create_user(org uuid, p_email text, p_name text, p_role app_role, p_area text, p_password text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := gen_random_uuid(); em text := lower(trim(p_email));
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'somente administrador cria pessoas'; end if;
  if p_role = 'master_admin' and not has_role(org, array['master_admin']::app_role[]) then raise exception 'somente o administrador principal cria outro administrador principal'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'e-mail inválido'; end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'informe o nome'; end if;
  if length(coalesce(p_password,'')) < 12 then raise exception 'senha provisória curta demais'; end if;
  if exists (select 1 from auth.users where lower(email) = em) then raise exception 'já existe uma conta com este e-mail'; end if;
  insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change,email_change_token_new,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', em, crypt(p_password, gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', trim(p_name)), now(), now(), '', '', '', '', '', '', '', '');
  insert into auth.identities(id,user_id,provider_id,provider,identity_data,last_sign_in_at,created_at,updated_at)
    values (gen_random_uuid(), uid, uid::text, 'email', jsonb_build_object('sub', uid::text, 'email', em, 'email_verified', true), now(), now(), now());
  insert into profiles(id, full_name) values (uid, trim(p_name)) on conflict (id) do update set full_name = excluded.full_name;
  insert into organization_members(organization_id, user_id, role) values (org, uid, p_role);
  insert into member_details(organization_id, user_id, area) values (org, uid, nullif(trim(coalesce(p_area,'')),''));
  perform log_audit(org, 'team.create', 'user', uid::text, jsonb_build_object('role', p_role, 'email_domain', split_part(em, '@', 2)));
  return uid;
end $$;

create or replace function public.team_update(org uuid, p_user uuid, p_name text, p_role app_role, p_area text, p_resp text, p_calendar text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare cur app_role; masters int;
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'somente administrador altera a equipe'; end if;
  select role into cur from organization_members where organization_id = org and user_id = p_user;
  if cur is null then raise exception 'pessoa fora da organização'; end if;
  if (p_role = 'master_admin' or cur = 'master_admin') and not has_role(org, array['master_admin']::app_role[]) then raise exception 'somente o administrador principal altera administradores principais'; end if;
  if p_user = auth.uid() and (p_role is distinct from cur or p_active is false) then raise exception 'você não pode mudar o próprio perfil nem se desativar'; end if;
  if cur = 'master_admin' and p_role <> 'master_admin' then
    select count(*) into masters from organization_members where organization_id = org and role = 'master_admin';
    if masters <= 1 then raise exception 'a organização precisa de ao menos um administrador principal'; end if;
  end if;
  if length(trim(coalesce(p_name,''))) < 2 then raise exception 'informe o nome'; end if;
  update profiles set full_name = trim(p_name) where id = p_user;
  update organization_members set role = p_role where organization_id = org and user_id = p_user;
  insert into member_details(organization_id, user_id, area, responsibility, calendar_email, active, updated_at)
    values (org, p_user, nullif(trim(coalesce(p_area,'')),''), nullif(trim(coalesce(p_resp,'')),''), nullif(trim(coalesce(p_calendar,'')),''), p_active, now())
    on conflict (organization_id, user_id) do update set area = excluded.area, responsibility = excluded.responsibility, calendar_email = excluded.calendar_email, active = excluded.active, updated_at = now();
  if not p_active then
    delete from attendants where organization_id = org and user_id = p_user;
    update auth.users set banned_until = 'infinity' where id = p_user;
  else
    update auth.users set banned_until = null where id = p_user and banned_until is not null;
  end if;
  perform log_audit(org, 'team.update', 'user', p_user::text, jsonb_build_object('role_from', cur, 'role_to', p_role, 'active', p_active));
end $$;

create or replace function public.org_set_brand(org uuid, p_brand jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare clean jsonb := '{}';  k text;
begin
  if not has_role(org, array['master_admin','admin']::app_role[]) then raise exception 'somente administrador altera a identidade'; end if;
  foreach k in array array['nome_assessoria','nome_curto','whatsapp_oficial','parceiro','dominio'] loop
    if p_brand ? k and length(coalesce(p_brand->>k,'')) between 1 and 120 then clean := clean || jsonb_build_object(k, trim(p_brand->>k)); end if;
  end loop;
  update organizations set brand = coalesce(brand, '{}') || clean where id = org;
  perform log_audit(org, 'org.brand', 'organization', org::text, jsonb_build_object('campos', (select array_agg(x) from jsonb_object_keys(clean) x)));
end $$;

grant execute on function public.team_list(uuid), public.team_create_user(uuid, text, text, app_role, text, text),
  public.team_update(uuid, uuid, text, app_role, text, text, text, boolean), public.org_set_brand(uuid, jsonb) to authenticated;
