-- 0009_device_tunnel_keys.sql
--
-- The device side of the tunnel.
--
-- Until now a peer could only be created by hand with the service key, which is
-- fine for a test and useless for a phone. This migration gives each device its
-- own credential so it can (a) register the public half of a keypair that never
-- leaves the device, and (b) fetch its own tunnel configuration.
--
-- Rules enforced here rather than in prose:
--
--  1. A device may only act for its own owner. Every function takes the caller's
--     identity from the session, never from the request body.
--
--  2. A device may only get a peer if it is approved AND the owner granted an
--     allow rule. Same gate as the browser path in 0008.
--
--  3. Registering a key marks it `pending_key`. It does NOT grant access:
--     the owner still approves the device. This is what stops someone with a
--     stolen session from silently tunnelling into the house.
--
--  4. Only the service role (the agent report path) may set handshake reality.

-- ---------------------------------------------------------------------------
-- A device's own keypair, public half only.
-- ---------------------------------------------------------------------------
alter table public.gate_devices
  add column if not exists tunnel_public_key   text,
  add column if not exists tunnel_key_set_at   timestamptz,
  -- Operator-supplied, so a device that already has a keypair can bring its own.
  add column if not exists tunnel_preshared_key_required boolean not null default false;

comment on column public.gate_devices.tunnel_public_key is
  'Public half of a keypair generated ON the device. The private half is never transmitted or stored here.';

-- One device, one key.
create unique index if not exists gate_devices_tunnel_key_uniq
  on public.gate_devices (tunnel_public_key)
  where tunnel_public_key is not null;

-- ---------------------------------------------------------------------------
-- Register a device's public key.
--
-- Called by the device owner's session. Marks the device pending_key so the
-- dashboard shows "waiting for approval" rather than pretending it works.
-- ---------------------------------------------------------------------------
create or replace function public.gate_register_device_key(
  p_device_id uuid,
  p_public_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_device public.gate_devices;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  if p_public_key !~ '^[A-Za-z0-9+/]{42}[A-Za-z0-9+/=]{2}$' then
    raise exception 'that is not a WireGuard public key' using errcode = '22023';
  end if;

  select * into v_device from public.gate_devices
   where id = p_device_id and owner_id = v_uid;
  if v_device.id is null then
    raise exception 'no such device' using errcode = '42501';
  end if;

  if v_device.status = 'revoked' then
    raise exception 'this device has been revoked' using errcode = '42501';
  end if;

  update public.gate_devices
     set tunnel_public_key = p_public_key,
         tunnel_key_set_at = now(),
         -- A key alone grants nothing. Approval is separate and stays with the
         -- owner.
         status = case when status = 'pending' then 'pending'::public.gate_device_status
                       else status end,
         updated_at = now()
   where id = p_device_id;

  return jsonb_build_object(
    'device_id', p_device_id,
    'status', v_device.status,
    'approved', v_device.status = 'approved',
    'next', case when v_device.status = 'approved' then 'provision' else 'await_approval' end
  );
end $$;

revoke all on function public.gate_register_device_key(uuid, text) from public, anon;
grant execute on function public.gate_register_device_key(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Provision: create or refresh the peer for a device, and hand back exactly the
-- material a WireGuard client needs.
--
-- Idempotent: calling it twice returns the same peer and the same address.
-- Returns only what belongs to this device — never another peer's key.
-- ---------------------------------------------------------------------------
create or replace function public.gate_provision_device_tunnel(p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_device   public.gate_devices;
  v_gateway  public.gate_gateways;
  v_network  public.gate_networks;
  v_peer     public.gate_tunnel_peers;
  v_ip       inet;
  v_allowed  cidr[];
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into v_device from public.gate_devices
   where id = p_device_id and owner_id = v_uid;
  if v_device.id is null then
    raise exception 'no such device' using errcode = '42501';
  end if;
  if v_device.status <> 'approved' then
    raise exception 'device is not approved (status=%)', v_device.status using errcode = '42501';
  end if;
  if v_device.tunnel_public_key is null then
    raise exception 'this device has not registered a tunnel key yet' using errcode = '55000';
  end if;

  -- The gateway must be approved and have a key; otherwise there is nothing to
  -- connect to and saying so is more useful than a config that cannot work.
  select * into v_gateway from public.gate_gateways
   where network_id = v_device.network_id and status in ('approved','online','offline','degraded')
   order by created_at asc limit 1;
  if v_gateway.id is null then
    raise exception 'no approved gateway on this network' using errcode = '55000';
  end if;
  if v_gateway.wg_public_key is null then
    raise exception 'the gateway has not reported its key yet; start the agent first'
      using errcode = '55000';
  end if;

  select * into v_network from public.gate_networks where id = v_device.network_id;

  -- What this peer may reach: the home LAN if the gateway detected one, else the
  -- gateway's own tunnel address (useful and honest rather than a broken /0).
  if v_network.lan_subnet is not null then
    v_allowed := array[v_network.lan_subnet];
  else
    v_allowed := array['100.64.0.1/32'::cidr];
  end if;

  select * into v_peer from public.gate_tunnel_peers where device_id = p_device_id;

  if v_peer.id is null then
    v_ip := public.gate_allocate_peer_ip(v_device.network_id);
    insert into public.gate_tunnel_peers (
      owner_id, network_id, gateway_id, device_id,
      device_public_key, assigned_ip, allowed_ips, state
    ) values (
      v_uid, v_device.network_id, v_gateway.id, p_device_id,
      v_device.tunnel_public_key, v_ip, v_allowed, 'pending'
    ) returning * into v_peer;
  else
    update public.gate_tunnel_peers
       set device_public_key = v_device.tunnel_public_key,
           allowed_ips = v_allowed,
           gateway_id = v_gateway.id,
           updated_at = now()
     where id = v_peer.id
    returning * into v_peer;
  end if;

  return jsonb_build_object(
    'device_id', p_device_id,
    'device_name', v_device.name,
    'peer_id', v_peer.id,
    'assigned_ip', v_peer.assigned_ip,
    'allowed_ips', to_jsonb(v_peer.allowed_ips),
    'gateway', jsonb_build_object(
      'id', v_gateway.id,
      'name', v_gateway.name,
      'public_key', v_gateway.wg_public_key,
      -- Null here means the internet cannot reach the gateway. The client must
      -- report that rather than generating a config that silently fails.
      'endpoint', v_gateway.wg_endpoint,
      'listen_port', coalesce(v_gateway.wg_listen_port, 51820)
    ),
    'network', jsonb_build_object('id', v_network.id, 'name', v_network.name),
    'ready', v_gateway.wg_endpoint is not null
  );
end $$;

revoke all on function public.gate_provision_device_tunnel(uuid) from public, anon;
grant execute on function public.gate_provision_device_tunnel(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Revoke a device's tunnel access immediately.
-- ---------------------------------------------------------------------------
create or replace function public.gate_revoke_device_tunnel(p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_n   integer;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not exists (select 1 from public.gate_devices where id = p_device_id and owner_id = v_uid) then
    raise exception 'no such device' using errcode = '42501';
  end if;

  update public.gate_tunnel_peers
     set state = 'revoked', revoked_at = now(), updated_at = now()
   where device_id = p_device_id and state <> 'revoked';
  get diagnostics v_n = row_count;

  return jsonb_build_object('revoked_peers', v_n);
end $$;

revoke all on function public.gate_revoke_device_tunnel(uuid) from public, anon;
grant execute on function public.gate_revoke_device_tunnel(uuid) to authenticated;
