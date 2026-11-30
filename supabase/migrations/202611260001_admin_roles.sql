-- Roles for administration. Every account is a normal user; one superadministrator
-- names administrators and sets what they may do. Roles live only here and every
-- server function reads them again on each call: never from the session token.
-- Naming the superadministrator is a one-off statement run by the project owner in
-- the SQL editor (docs/PLAN_ADMIN_APIARIOS.md): no account is named in this repository.
-- Additive: nothing here widens row level security, because the app downloads
-- every row it can see.

create table public.app_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('user','admin','superadmin')),
  can_view boolean not null default false,
  can_manage_apiaries boolean not null default false,
  can_manage_nodes boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  -- The switches only mean something for an administrator (the superadministrator
  -- may do everything), and the last two need the first.
  constraint app_roles_permissions check (
    (role = 'admin' or not (can_view or can_manage_apiaries or can_manage_nodes))
    and (can_view or not (can_manage_apiaries or can_manage_nodes))
  )
);
alter table public.app_roles enable row level security;
revoke all on public.app_roles from public, anon, authenticated;
-- No server function needs to write it directly either.
revoke insert, update, delete, truncate on public.app_roles from service_role;
-- The app reads its own row, to know whether to show the administration.
grant select on public.app_roles to authenticated;
create policy app_roles_select_own on public.app_roles
  for select to authenticated using (user_id = (select auth.uid()));

-- Registering creates a normal user. Nothing is read from the sign-up data (the
-- client controls it), and a problem here must never stop a sign-up: an account
-- without a row counts as a normal user.
create function public.handle_new_role() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    insert into public.app_roles(user_id) values (new.id) on conflict (user_id) do nothing;
  exception when others then
    null;
  end;
  return new;
end $$;
revoke all on function public.handle_new_role() from public, anon, authenticated;
create trigger on_auth_user_created_role after insert on auth.users
  for each row execute function public.handle_new_role();

insert into public.app_roles(user_id) select id from auth.users on conflict (user_id) do nothing;
create unique index app_roles_one_superadmin on public.app_roles(role) where role = 'superadmin';

-- ---------------------------------------------------------------------------
-- The superadministrator cannot be destroyed.

-- True for anything that arrives through the API (a signed-in user or the service
-- key); false for a statement typed in the SQL editor.
create function public.from_the_api() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(current_setting('request.jwt.claims', true), '') <> ''
      or coalesce(current_setting('request.jwt.claim.sub', true), '') <> ''
      or coalesce(current_setting('request.jwt.claim.role', true), '') <> ''
$$;
revoke all on function public.from_the_api() from public, anon, authenticated;

create function public.guard_superadmin() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    -- Also stops the cascade from deleting that auth user, whoever asks.
    if old.role = 'superadmin' then
      raise exception 'La cuenta del superadministrador no se puede borrar' using errcode = '42501';
    end if;
    return old;
  end if;
  if public.from_the_api() then
    -- Nobody gains or loses the role through the API. Other columns may change:
    -- deleting a former holder empties `updated_by` on rows it had touched.
    if (tg_op = 'INSERT' and new.role = 'superadmin')
       or (tg_op = 'UPDATE' and (old.role = 'superadmin') <> (new.role = 'superadmin'))
       or (tg_op = 'UPDATE' and old.role = 'superadmin' and new.user_id <> old.user_id) then
      raise exception 'El superadministrador no se cambia desde la app' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_superadmin() from public, anon, authenticated;
create trigger app_roles_guard before insert or update or delete on public.app_roles
  for each row execute function public.guard_superadmin();

-- TRUNCATE does not fire row triggers.
create function public.guard_superadmin_truncate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.app_roles where role = 'superadmin') then
    raise exception 'La tabla de roles no se puede vaciar' using errcode = '42501';
  end if;
  return null;
end $$;
revoke all on function public.guard_superadmin_truncate() from public, anon, authenticated;
create trigger app_roles_no_truncate before truncate on public.app_roles
  for each statement execute function public.guard_superadmin_truncate();

-- Once named, there is always one: handing it over takes both changes in the same
-- transaction (the old one first).
create function public.keep_one_superadmin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'superadmin' and not exists (select 1 from public.app_roles where role = 'superadmin') then
    raise exception 'Debe quedar un superadministrador: traspasa el rol en la misma transacción' using errcode = '23514';
  end if;
  return null;
end $$;
revoke all on function public.keep_one_superadmin() from public, anon, authenticated;
create constraint trigger app_roles_keep_superadmin after update on public.app_roles
  deferrable initially deferred for each row execute function public.keep_one_superadmin();

-- "Borrar mi cuenta" removes files, then rows, then the user: the check has to
-- come before the first of those. The Edge Function asks this first.
create function public.is_protected_account(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_roles where user_id = target and role = 'superadmin')
$$;
revoke all on function public.is_protected_account(uuid) from public, anon, authenticated;
grant execute on function public.is_protected_account(uuid) to service_role;

-- And the wipe itself refuses as well. Same body as 202611110002 after the check.
create or replace function public.delete_account_data(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if target is null then
    raise exception 'target required' using errcode = '22004';
  end if;
  -- The row is locked so the role cannot be handed to this account meanwhile.
  perform 1 from public.app_roles where user_id = target for update;
  if public.is_protected_account(target) then
    raise exception 'La cuenta del superadministrador no se puede borrar' using errcode = '42501';
  end if;
  perform 1 from public.apiaries where user_id = target for update;

  delete from public.edge_verdicts where hive_id in (select h.id from public.hives h join public.apiaries a on a.id = h.apiary_id where a.user_id = target);
  delete from public.brood_cycles where hive_id in (select h.id from public.hives h join public.apiaries a on a.id = h.apiary_id where a.user_id = target);
  delete from public.inspections where hive_id in (select h.id from public.hives h join public.apiaries a on a.id = h.apiary_id where a.user_id = target);
  delete from public.ai_summaries where hive_id in (select h.id from public.hives h join public.apiaries a on a.id = h.apiary_id where a.user_id = target);
  delete from public.audio_samples where hive_id in (select h.id from public.hives h join public.apiaries a on a.id = h.apiary_id where a.user_id = target);
  delete from public.iot_microphones where hive_id in (select h.id from public.hives h join public.apiaries a on a.id = h.apiary_id where a.user_id = target);
  delete from public.hives where apiary_id in (select id from public.apiaries where user_id = target);
  delete from public.apiaries where user_id = target;
  -- A claimed node goes back to "unclaimed" (the column is also nulled by the FK).
  update public.lora_nodes set owner = null where owner = target;
end $$;
revoke all on function public.delete_account_data(uuid) from public, anon, authenticated;
grant execute on function public.delete_account_data(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- What administrators did. No foreign keys: keeping the history must never stop
-- an account, apiary or hive from being deleted.
create table public.admin_actions (
  id bigint generated always as identity primary key,
  actor uuid not null,
  action text not null,
  target_user uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.admin_actions enable row level security;
revoke all on public.admin_actions from public, anon, authenticated;
-- Only the functions below write it, and nothing reads it through the API.
revoke all on public.admin_actions from service_role;

-- The caller's role, or an error if it may not do `needed`
-- ('view', 'manage_apiaries', 'manage_nodes' or 'superadmin').
create function public.require_admin(needed text) returns text
language plpgsql security definer set search_path = '' as $$
declare me public.app_roles;
begin
  select * into me from public.app_roles where user_id = (select auth.uid());
  if me.role = 'superadmin' then return me.role; end if;
  if me.role = 'admin' and me.can_view and (
       needed = 'view'
       or (needed = 'manage_apiaries' and me.can_manage_apiaries)
       or (needed = 'manage_nodes' and me.can_manage_nodes)) then
    return me.role;
  end if;
  raise exception 'No tienes permiso para esto' using errcode = '42501';
end $$;
revoke all on function public.require_admin(text) from public, anon, authenticated;

create function public.mask_email(email text) returns text
language sql immutable set search_path = '' as $$
  select case when email is null or position('@' in email) = 0 then null
    else left(email, 1) || '•••@' || split_part(email, '@', 2) end
$$;
revoke all on function public.mask_email(text) from public, anon, authenticated;

-- The accounts, with how much each one has. Only the superadministrator sees full
-- e-mail addresses. An administrator may find an account by its whole address, not
-- by pieces of it: searching by pieces would give away the hidden part.
create function public.admin_list_users(p_search text default null, p_limit integer default 50, p_offset integer default 0)
returns table (user_id uuid, display_name text, email text, role text, apiary_count integer, hive_count integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  caller text := public.require_admin('view');
  wanted text := lower(nullif(btrim(coalesce(p_search, '')), ''));
begin
  return query
  select u.id,
    p.display_name,
    case when caller = 'superadmin' then u.email::text else public.mask_email(u.email::text) end,
    coalesce(r.role, 'user'),
    (select count(*)::integer from public.apiaries a where a.user_id = u.id and a.deleted_at is null),
    (select count(*)::integer from public.hives h join public.apiaries a on a.id = h.apiary_id
      where a.user_id = u.id and a.deleted_at is null and h.deleted_at is null)
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.app_roles r on r.user_id = u.id
  where wanted is null
    or position(wanted in lower(coalesce(p.display_name, ''))) > 0
    or (caller = 'superadmin' and position(wanted in lower(coalesce(u.email::text, ''))) > 0)
    or lower(u.email::text) = wanted
  order by case coalesce(r.role, 'user') when 'superadmin' then 0 when 'admin' then 1 else 2 end,
    lower(p.display_name) nulls last, u.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- One account: its apiaries, their hives and each hive's microphone node, with the
-- node's last message. No notes, logbooks or apiary coordinates.
create function public.admin_user_detail(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  caller text := public.require_admin('view');
  account jsonb;
begin
  select jsonb_build_object(
      'id', u.id,
      'display_name', p.display_name,
      'email', case when caller = 'superadmin' then u.email::text else public.mask_email(u.email::text) end,
      'role', coalesce(r.role, 'user'),
      -- Permissions are the superadministrator's business.
      'permissions', case when caller = 'superadmin' then jsonb_build_object(
        'can_view', coalesce(r.can_view, false),
        'can_manage_apiaries', coalesce(r.can_manage_apiaries, false),
        'can_manage_nodes', coalesce(r.can_manage_nodes, false)) end)
    into account
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.app_roles r on r.user_id = u.id
  where u.id = p_user;
  if account is null then
    raise exception 'La cuenta no existe' using errcode = 'P0002';
  end if;
  return jsonb_build_object('user', account, 'apiaries', coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'hives', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'code', h.code, 'microphones', coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', m.id,
            'dev_eui', m.dev_eui,
            'firmware_version', m.firmware_version,
            'sampling_rate_hz', m.sampling_rate_hz,
            -- Whether the node is registered to this hive's owner.
            'registered', exists (select 1 from public.lora_nodes n where n.dev_eui = m.dev_eui and n.owner = a.user_id),
            'last_message', (
              select jsonb_build_object('recorded_at', v.recorded_at, 'class_code', v.class_code,
                'confidence', v.confidence, 'temperature_c', v.temperature_c, 'battery_v', v.battery_v, 'flags', v.flags)
              from public.edge_verdicts v
              where v.hive_id = h.id and v.device_id = m.id and v.source = 'lora' and v.deleted_at is null
              order by v.recorded_at desc limit 1)
          ) order by m.updated_at desc, m.id)
        from public.iot_microphones m where m.hive_id = h.id and m.deleted_at is null), '[]'::jsonb)
      ) order by lower(h.code), h.id)
      from public.hives h where h.apiary_id = a.id and h.deleted_at is null), '[]'::jsonb)
    ) order by lower(a.name), a.id)
    from public.apiaries a where a.user_id = p_user and a.deleted_at is null), '[]'::jsonb));
end $$;

-- Only the superadministrator names administrators and sets their permissions. Its
-- own row, and the superadministrator role, are out of reach.
create function public.admin_set_access(
  p_user uuid, p_role text,
  p_can_view boolean default false, p_can_manage_apiaries boolean default false, p_can_manage_nodes boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  before public.app_roles;
  admin boolean;
  sees boolean;
begin
  perform public.require_admin('superadmin');
  if p_user is null or p_role is null or p_role not in ('user', 'admin') then
    raise exception 'Rol no válido' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'La cuenta no existe' using errcode = 'P0002';
  end if;
  select * into before from public.app_roles where user_id = p_user for update;
  if p_user = me or before.role = 'superadmin' then
    raise exception 'El superadministrador no se cambia desde la app' using errcode = '42501';
  end if;
  admin := p_role = 'admin';
  sees := admin and coalesce(p_can_view, false);
  insert into public.app_roles as r (user_id, role, can_view, can_manage_apiaries, can_manage_nodes, updated_at, updated_by)
  values (p_user, p_role, sees,
    sees and coalesce(p_can_manage_apiaries, false), sees and coalesce(p_can_manage_nodes, false), now(), me)
  on conflict (user_id) do update set role = excluded.role, can_view = excluded.can_view,
    can_manage_apiaries = excluded.can_manage_apiaries, can_manage_nodes = excluded.can_manage_nodes,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  insert into public.admin_actions(actor, action, target_user, details)
  values (me, 'set_access', p_user, jsonb_build_object(
    'before', case when before.user_id is null then null else to_jsonb(before) end,
    'after', (select to_jsonb(r) from public.app_roles r where r.user_id = p_user)));
end $$;

-- Supabase lets signed-in users run new functions by default: say who may.
revoke all on function public.admin_list_users(text, integer, integer), public.admin_user_detail(uuid),
  public.admin_set_access(uuid, text, boolean, boolean, boolean) from public, anon;
grant execute on function public.admin_list_users(text, integer, integer), public.admin_user_detail(uuid),
  public.admin_set_access(uuid, text, boolean, boolean, boolean) to authenticated;
