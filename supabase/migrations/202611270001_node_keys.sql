-- A node that reaches the internet by itself (Wi-Fi) authenticates with its own
-- key, never with the shared LORA_UPLINK_SECRET. See docs/PLAN_NODO_SOLAR.md.
-- Additive, except that old measurements stop creating push events.

-- Only the SHA-256 of each key is stored. It is a table of its own so creating or
-- revoking a key never touches who owns the node (lora_nodes) or which hive it is
-- linked to (iot_microphones). The counters bound what one key can send.
create table public.node_keys (
  dev_eui text primary key check(dev_eui ~ '^[0-9a-f]{16}$'),
  key_hash text not null check(key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  revoked_at timestamptz,
  window_start timestamptz not null default now(),
  window_requests integer not null default 0,
  day_start timestamptz not null default now(),
  day_messages integer not null default 0
);
alter table public.node_keys enable row level security;
revoke all on public.node_keys from anon, authenticated;
-- What the Edge Function reads; writing goes through node_take_budget or the owner's tool.
grant select on public.node_keys to service_role;

-- One request carries up to 50 messages. 60 requests in 10 minutes empty a queue
-- of ten days (about 1440 messages, 29 requests) at once; 5000 messages a day
-- leave room to send that queue more than once and cap what a stolen key stores.
create function public.node_take_budget(p_dev_eui text, p_messages integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare k public.node_keys;
begin
  if p_messages is null or p_messages not between 1 and 50 then return false; end if;
  select * into k from public.node_keys
    where dev_eui = p_dev_eui and revoked_at is null for update;
  if not found then return false; end if;
  if k.window_start <= now() - interval '10 minutes' then
    k.window_start := now(); k.window_requests := 0;
  end if;
  if k.day_start <= now() - interval '24 hours' then
    k.day_start := now(); k.day_messages := 0;
  end if;
  if k.window_requests >= 60 or k.day_messages + p_messages > 5000 then return false; end if;
  update public.node_keys set
    window_start = k.window_start, window_requests = k.window_requests + 1,
    day_start = k.day_start, day_messages = k.day_messages + p_messages
  where dev_eui = p_dev_eui;
  return true;
end $$;
revoke all on function public.node_take_budget(text, integer) from public, anon, authenticated;
grant execute on function public.node_take_budget(text, integer) to service_role;

-- A node can now deliver measurements hours or days late (it was without internet).
-- Those are stored, but they must not notify as if they had just happened.
create or replace function public.alert_on_different_verdict() returns trigger
language plpgsql security definer set search_path = '' as $$
declare owner uuid; code text;
begin
  begin
    if new.class_code <> 0 and (new.flags & 8) = 0 and new.source = 'lora'
       and new.recorded_at >= now() - interval '2 hours' then
      select a.user_id, h.code into owner, code
      from public.hives h join public.apiaries a on a.id = h.apiary_id
      where h.id = new.hive_id and h.deleted_at is null and a.deleted_at is null;
      if owner is not null and not exists (
        select 1 from public.alert_events e
        where e.hive_id = new.hive_id and e.kind = 'verdict'
          and e.created_at > now() - interval '2 hours'
      ) then
        insert into public.alert_events(user_id, hive_id, kind, title, body)
        values (owner, new.hive_id, 'verdict', 'Sonido diferente al habitual',
                left(code, 40) || ': el nodo reportó un sonido diferente al habitual. Revisa la colmena.');
      end if;
    end if;
  exception when others then
    null;
  end;
  return new;
end $$;
