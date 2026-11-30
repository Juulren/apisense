-- Phase 3 of the administration (docs/PLAN_ADMIN_APIARIOS.md): administrators
-- with "Configurar nodos" link and unlink a hive's node, and with "Editar" rename
-- a hive, in any account. Owners keep what they could do before.
-- Additive: no data is changed by applying it.

-- ---------------------------------------------------------------------------
-- Who may put a DevEUI on a microphone.
--
-- Before: only the person who had claimed the node, which also refused an
-- administrator linking it for somebody else. Now the rule is about the API's
-- own writes: the node must belong to whoever is writing, on a hive of theirs.
-- Writes by the server (the service key, and the functions below, which run as
-- their owner after checking the caller's permission) are not limited here. That
-- is told by the role running the statement, which a client cannot choose, not
-- by any setting.
--
-- A write that may not happen is no longer refused: the phone uploads whole rows
-- and retries a refused one for ever, for example one saved before an
-- administrator moved the node. The server keeps its own value instead, and the
-- phone downloads it. A DevEUI already on another microphone of the same owner
-- is left to the unique index: that can pass on a retry (the removal that frees
-- it may not have been uploaded yet), so it must not be thrown away.
create function public.node_is_mine(p_dev_eui text, p_hive uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  -- Only ever answers about the caller's own node on the caller's own hive. The
  -- node's row is locked for the rest of the write: one that started just before
  -- an administrator unlinked the node waits, and then gets "no".
  perform 1 from public.hives h
    join public.apiaries a on a.id = h.apiary_id
    join public.lora_nodes n on n.owner = a.user_id
    where h.id = p_hive and a.user_id = (select auth.uid()) and n.dev_eui = p_dev_eui
    for share of n;
  return found;
end $$;
revoke all on function public.node_is_mine(text, uuid) from public, anon;
grant execute on function public.node_is_mine(text, uuid) to authenticated;

create or replace function public.guard_dev_eui() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  current_row public.iot_microphones;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.dev_eui is not distinct from old.dev_eui and new.hive_id = old.hive_id then
      return new;
    end if;
    -- A removed microphone frees its node (the app does this when a hive goes).
    if new.dev_eui is null and old.dev_eui is not null
       and new.deleted_at is not null and new.hive_id = old.hive_id then
      return new;
    end if;
    if new.dev_eui is null then
      -- Moving a microphone that never had a node changes nothing about nodes.
      if old.dev_eui is null then return new; end if;
    elsif public.node_is_mine(new.dev_eui, new.hive_id) then
      return new;
    end if;
    new.dev_eui := old.dev_eui;
    new.hive_id := old.hive_id;
    return new;
  end if;

  if new.dev_eui is null or public.node_is_mine(new.dev_eui, new.hive_id) then
    return new;
  end if;
  -- An upsert of an existing row passes here first, and what this leaves in `new`
  -- is what the update would write: it must be what the server already has.
  select * into current_row from public.iot_microphones where id = new.id;
  if current_row.id is not null then
    new.dev_eui := current_row.dev_eui;
    new.hive_id := current_row.hive_id;
  else
    new.dev_eui := null;
  end if;
  return new;
end $$;
revoke all on function public.guard_dev_eui() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- A live hive and who owns it, locked until the change is done.
create function public.admin_hive_owner(p_hive uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid;
begin
  select a.user_id into owner_id
    from public.hives h join public.apiaries a on a.id = h.apiary_id
    where h.id = p_hive and h.deleted_at is null and a.deleted_at is null
    for update of h;
  if owner_id is null then
    raise exception 'La colmena no existe' using errcode = 'P0002';
  end if;
  return owner_id;
end $$;
revoke all on function public.admin_hive_owner(uuid) from public, anon, authenticated;

-- Links a node to a hive: registers it if new, hands it to the hive's owner, and
-- leaves it on this hive only. A hive has one node. Without p_replace it stops,
-- with its own error code, if the node is in use elsewhere (AP001) or the hive
-- already has another (AP002).
create function public.admin_link_node(p_hive uuid, p_dev_eui text, p_replace boolean default false)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  eui text := lower(regexp_replace(coalesce(p_dev_eui, ''), '[[:space:]:-]', '', 'g'));
  owner_id uuid;
  node public.lora_nodes;
  target uuid;
  moved_from uuid[];
  replaced text[];
begin
  perform public.require_admin('manage_nodes');
  if eui !~ '^[0-9a-f]{16}$' then
    raise exception 'DevEUI no válido' using errcode = '22023';
  end if;
  owner_id := public.admin_hive_owner(p_hive);
  -- Make sure there is a row to lock, so two links of a new node take turns. Its
  -- code is random and told to nobody: it cannot be claimed from the app. If this
  -- link stops below, the row is rolled back with it.
  insert into public.lora_nodes(dev_eui, claim_hash)
  values (eui, encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'))
  on conflict (dev_eui) do nothing;
  select * into node from public.lora_nodes where dev_eui = eui for update;

  select array_agg(distinct m.hive_id) into moved_from
    from public.iot_microphones m
    where m.dev_eui = eui and m.hive_id <> p_hive and m.deleted_at is null;
  select array_agg(distinct m.dev_eui) into replaced
    from public.iot_microphones m
    where m.hive_id = p_hive and m.dev_eui is not null and m.dev_eui <> eui and m.deleted_at is null;

  if not coalesce(p_replace, false) then
    if moved_from is not null or (node.owner is not null and node.owner <> owner_id) then
      raise exception 'El nodo está en uso en otra colmena o cuenta' using errcode = 'AP001';
    end if;
    if replaced is not null then
      raise exception 'Esta colmena ya tiene otro nodo' using errcode = 'AP002';
    end if;
  end if;

  -- Clear first, set last: the phone downloads changes in this order.
  update public.iot_microphones set dev_eui = null
    where dev_eui = eui and hive_id <> p_hive;
  -- The nodes this hive had stop belonging to anyone.
  update public.lora_nodes set owner = null
    where dev_eui <> eui and dev_eui in
      (select m.dev_eui from public.iot_microphones m
        where m.hive_id = p_hive and m.dev_eui is not null and m.deleted_at is null);

  -- The microphone that will carry it: the one that already does, or the newest.
  select m.id into target from public.iot_microphones m
    where m.hive_id = p_hive and m.deleted_at is null
    order by (m.dev_eui is not distinct from eui) desc, (m.dev_eui is not null) desc, m.updated_at desc, m.id
    limit 1;
  update public.iot_microphones set dev_eui = null
    where hive_id = p_hive and dev_eui is not null
      and (dev_eui <> eui or id is distinct from target);

  update public.lora_nodes set owner = owner_id, failed_attempts = 0, last_failed_at = null
    where dev_eui = eui;

  if target is null then
    target := gen_random_uuid();
    insert into public.iot_microphones(id, hive_id, mac_address, firmware_version, battery_level, sampling_rate_hz, is_online, dev_eui)
    values (target, p_hive, 'LORA-' || upper(right(eui, 6)), 'lorawan', 0, 16000, 0, eui);
  else
    update public.iot_microphones set dev_eui = eui where id = target;
  end if;

  insert into public.admin_actions(actor, action, target_user, details)
  values (me, 'link_node', owner_id, jsonb_build_object(
    'hive', p_hive, 'dev_eui', eui, 'moved_from', to_jsonb(moved_from), 'replaced', to_jsonb(replaced),
    'previous_owner', node.owner));
  return target;
end $$;

create function public.admin_unlink_node(p_hive uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  owner_id uuid;
  removed text[];
begin
  perform public.require_admin('manage_nodes');
  owner_id := public.admin_hive_owner(p_hive);
  select array_agg(m.dev_eui) into removed
    from public.iot_microphones m where m.hive_id = p_hive and m.dev_eui is not null and m.deleted_at is null;
  if removed is null then return; end if;
  update public.iot_microphones set dev_eui = null where hive_id = p_hive and dev_eui = any(removed);
  update public.lora_nodes set owner = null where dev_eui = any(removed);
  insert into public.admin_actions(actor, action, target_user, details)
  values (me, 'unlink_node', owner_id, jsonb_build_object('hive', p_hive, 'dev_eui', to_jsonb(removed)));
end $$;

-- A name already used in the same apiary is refused (AP003).
create function public.admin_rename_hive(p_hive uuid, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  wanted text := btrim(coalesce(p_code, ''));
  owner_id uuid;
  before_row public.hives;
begin
  perform public.require_admin('manage_apiaries');
  if char_length(wanted) not between 1 and 40 or wanted ~ '[[:cntrl:]]' then
    raise exception 'Nombre no válido' using errcode = '22023';
  end if;
  owner_id := public.admin_hive_owner(p_hive);
  select * into before_row from public.hives where id = p_hive;
  if exists (select 1 from public.hives h where h.apiary_id = before_row.apiary_id and h.id <> p_hive
             and h.deleted_at is null and lower(h.code) = lower(wanted)) then
    raise exception 'Ese nombre ya existe en el apiario' using errcode = 'AP003';
  end if;
  if before_row.code = wanted then return; end if;
  update public.hives set code = wanted where id = p_hive;
  insert into public.admin_actions(actor, action, target_user, details)
  values (me, 'rename_hive', owner_id, jsonb_build_object('hive', p_hive, 'before', before_row.code, 'after', wanted));
end $$;

revoke all on function public.admin_link_node(uuid, text, boolean), public.admin_unlink_node(uuid),
  public.admin_rename_hive(uuid, text) from public, anon;
grant execute on function public.admin_link_node(uuid, text, boolean), public.admin_unlink_node(uuid),
  public.admin_rename_hive(uuid, text) to authenticated;
