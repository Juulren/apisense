-- "Reportar una falla" (30 Nov 2026). A signed-in person writes what went wrong;
-- only the superadministrator reads it, inside the app. Nobody touches the table
-- directly: every read and write goes through the three functions below.
-- Additive: applying it changes no data. A report goes away with its account.
create table public.bug_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  message text not null check (char_length(message) between 10 and 1000),
  app_version text not null default '' check (char_length(app_version) <= 20),
  device text not null default '' check (char_length(device) <= 80),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index on public.bug_reports(user_id, created_at desc);
create index on public.bug_reports(created_at desc);
alter table public.bug_reports enable row level security;
revoke all on public.bug_reports from public, anon, authenticated;

create function public.submit_bug_report(p_message text, p_app_version text default '', p_device text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  clean text := btrim(coalesce(p_message, ''), E' \t\r\n');
  made uuid;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if char_length(clean) not between 10 and 1000 then
    raise exception 'Escribe entre 10 y 1000 caracteres' using errcode = '22023';
  end if;
  -- One at a time per account, so two sends cannot both pass the daily limit.
  perform pg_advisory_xact_lock(hashtextextended('bug_report:' || me::text, 0));
  if (select count(*) from public.bug_reports b
       where b.user_id = me and b.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'Demasiados reportes hoy' using errcode = 'AP004';
  end if;
  insert into public.bug_reports(user_id, message, app_version, device)
  values (me, clean, left(coalesce(p_app_version, ''), 20), left(coalesce(p_device, ''), 80))
  returning id into made;
  return made;
end $$;
revoke all on function public.submit_bug_report(text, text, text) from public, anon, authenticated;
grant execute on function public.submit_bug_report(text, text, text) to authenticated;

-- Pending first, newest first.
create function public.admin_list_bug_reports(p_limit integer default 50)
returns table (id uuid, created_at timestamptz, email text, display_name text, message text,
               app_version text, device text, resolved_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin('superadmin');
  return query
  select b.id, b.created_at, u.email::text, p.display_name, b.message, b.app_version, b.device, b.resolved_at
  from public.bug_reports b
  join auth.users u on u.id = b.user_id
  left join public.profiles p on p.id = b.user_id
  order by (b.resolved_at is not null), b.created_at desc, b.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
end $$;
revoke all on function public.admin_list_bug_reports(integer) from public, anon, authenticated;
grant execute on function public.admin_list_bug_reports(integer) to authenticated;

create function public.admin_resolve_bug_report(p_report uuid, p_resolved boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin('superadmin');
  update public.bug_reports set resolved_at = case when p_resolved then now() end where id = p_report;
  if not found then raise exception 'Ese reporte ya no existe' using errcode = 'P0002'; end if;
end $$;
revoke all on function public.admin_resolve_bug_report(uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_resolve_bug_report(uuid, boolean) to authenticated;
