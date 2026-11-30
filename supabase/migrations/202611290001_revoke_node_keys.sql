-- Security audit, 29 Nov 2026. A node's key outlived a change of owner: whoever
-- had the board could read the key from its flash and keep sending to the hive of
-- the next account. Now the key is revoked whenever a node stops belonging to the
-- account it belonged to (unlinked, replaced, moved to another account, or its
-- account deleted). Giving a free node its first owner keeps the key, so a node
-- can still be set up before it is linked. Linking it again needs a new key
-- (tools/edge-ai/configurar_nodo_wifi.cmd).
-- So when a node moves from one account to another, link it first and run the
-- wizard after: a key made before the move is revoked with it.
-- Additive: applying it changes no data.
create function public.revoke_node_key_on_owner_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.owner is not null and (tg_op = 'DELETE' or new.owner is distinct from old.owner) then
    update public.node_keys
      set revoked_at = now(), changed_at = now()
      where dev_eui = old.dev_eui and revoked_at is null;
  end if;
  return null;
end $$;
revoke all on function public.revoke_node_key_on_owner_change() from public, anon, authenticated;

create trigger revoke_node_key after update of owner or delete on public.lora_nodes
  for each row execute function public.revoke_node_key_on_owner_change();
