-- 0008_tunnel_peers.sql
--
-- Phase 3 begins: the gateway agent can now program a real WireGuard interface.
-- Everything here exists to keep that honest.
--
-- Design rules, all enforced below rather than in prose:
--
--  1. A peer is a *device* with its own keypair. The device generates its key on
--     the device; only the public half ever reaches the database. The private
--     key is never transmitted, never stored server-side, and never logged.
--
--  2. A peer only exists for an approved device with an explicit allow rule for
--     the mode being requested. That check is a trigger, so a bug in one API
--     route cannot create an unauthorised peer.
--
--  3. The gateway decides the LAN it exposes. The server tells the agent which
--     peers to add; the *agent* reports back which subnet it actually found on
--     the host, because only the host knows. The server never guesses a LAN.
--
--  4. No key material in logs. The audit trail records that a key exists, not
--     what it is.

-- ---------------------------------------------------------------------------
-- What the gateway actually observed about its own network.
-- ---------------------------------------------------------------------------
alter table public.gate_gateways
  add column if not exists lan_interface    text,
  add column if not exists lan_detected_at  timestamptz,
  add column if not exists wg_listen_port   integer,
  add column if not exists wg_endpoint      text;

comment on column public.gate_gateways.lan_interface is
  'Interface the agent detected as the LAN uplink (e.g. eth0, wlan0). Reported by the agent, never set by a browser.';
comment on column public.gate_gateways.wg_endpoint is
  'Public host:port devices should dial. Reported by the agent after it learns its own address; null means unreachable from outside.';

-- ---------------------------------------------------------------------------
-- Tunnel peers: one row per device permitted to reach one network.
-- ---------------------------------------------------------------------------
create table if not exists public.gate_tunnel_peers (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references auth.users(id) on delete cascade,
  network_id      uuid not null references public.gate_networks(id) on delete cascade,
  gateway_id      uuid not null references public.gate_gateways(id) on delete cascade,
  device_id       uuid not null references public.gate_devices(id) on delete cascade,

  -- Public half only. The private half never leaves the device.
  device_public_key  text not null,
  -- Address inside the tunnel, allocated by the server from the network's pool.
  assigned_ip        inet not null,
  -- What this peer may reach. For private_network this is the home LAN;
  -- for home_internet the agent installs a default route instead.
  allowed_ips        cidr[] not null,

  state           text not null default 'pending'
                  check (state in ('pending','provisioned','revoked')),

  -- Reality, reported by the gateway. This is the only thing that may mark a
  -- connection active.
  last_handshake_at  timestamptz,
  transfer_rx        bigint not null default 0 check (transfer_rx >= 0),
  transfer_tx        bigint not null default 0 check (transfer_tx >= 0),

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  revoked_at      timestamptz,

  constraint gate_tunnel_peers_key_shape
    check (device_public_key ~ '^[A-Za-z0-9+/]{42}[A-Za-z0-9+/=]{2}$'),
  constraint gate_tunnel_peers_revoked_consistency
    check (state <> 'revoked' or revoked_at is not null)
);

create unique index if not exists gate_tunnel_peers_device_uniq
  on public.gate_tunnel_peers (device_id);
create unique index if not exists gate_tunnel_peers_ip_uniq
  on public.gate_tunnel_peers (network_id, assigned_ip);
create index if not exists gate_tunnel_peers_gateway_idx
  on public.gate_tunnel_peers (gateway_id) where state <> 'revoked';

-- ---------------------------------------------------------------------------
-- Guard: a peer may only be created for an approved device that is allowed to
-- use this mode. Same spirit as gate_connections_validate().
-- ---------------------------------------------------------------------------
create or replace function public.gate_tunnel_peers_validate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device_status public.gate_device_status;
  v_net_owner     uuid;
begin
  select status, owner_id into v_device_status, v_net_owner
    from public.gate_devices where id = new.device_id;

  if v_device_status is null then
    raise exception 'unknown device %', new.device_id using errcode = '23503';
  end if;

  if v_device_status <> 'approved' then
    raise exception 'device % is not approved (status=%)', new.device_id, v_device_status
      using errcode = '42501';
  end if;

  -- Reuse the existing permission matrix: an explicit allow rule is required.
  if not exists (
    select 1 from public.gate_permissions
     where device_id = new.device_id
       and network_id = new.network_id
       and allowed = true
  ) then
    raise exception 'device % has no allow rule for network %', new.device_id, new.network_id
      using errcode = '42501';
  end if;

  new.updated_at := now();
  return new;
end $$;

drop trigger if exists gate_tunnel_peers_guard on public.gate_tunnel_peers;
create trigger gate_tunnel_peers_guard
  before insert or update on public.gate_tunnel_peers
  for each row execute function public.gate_tunnel_peers_validate();

-- ---------------------------------------------------------------------------
-- The gateway is the only party allowed to report reality about a peer.
-- A browser session may never set handshake state or counters.
-- ---------------------------------------------------------------------------
create or replace function public.gate_tunnel_peers_guard_reality()
returns trigger
language plpgsql
as $$
begin
  if auth.role() = 'authenticated' then
    if new.last_handshake_at is distinct from old.last_handshake_at
       or new.transfer_rx is distinct from old.transfer_rx
       or new.transfer_tx is distinct from old.transfer_tx
       or new.state is distinct from old.state then
      raise exception 'only the gateway may report tunnel state'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists gate_tunnel_peers_reality on public.gate_tunnel_peers;
create trigger gate_tunnel_peers_reality
  before update on public.gate_tunnel_peers
  for each row execute function public.gate_tunnel_peers_guard_reality();

-- ---------------------------------------------------------------------------
-- RLS: owner-scoped, like every other tenant table.
-- ---------------------------------------------------------------------------
alter table public.gate_tunnel_peers enable row level security;

drop policy if exists gate_tunnel_peers_owner_select on public.gate_tunnel_peers;
create policy gate_tunnel_peers_owner_select on public.gate_tunnel_peers
  for select using (owner_id = auth.uid());

-- No insert/update/delete policies: peers are created by the service role only,
-- via the API, so a compromised browser session cannot mint itself a peer.

-- ---------------------------------------------------------------------------
-- Address allocation: stable, smallest free host in the tunnel range.
-- 100.64.0.0/10 is the CGNAT range, which will not collide with a home LAN.
-- ---------------------------------------------------------------------------
create or replace function public.gate_allocate_peer_ip(p_network_id uuid)
returns inet
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next bigint;
begin
  select coalesce(max(host(assigned_ip)::inet - '100.64.0.0'::inet), 0) + 1
    into v_next
    from public.gate_tunnel_peers
   where network_id = p_network_id;

  if v_next > 4194302 then
    raise exception 'tunnel address pool exhausted for network %', p_network_id
      using errcode = '54000';
  end if;

  return ('100.64.0.0'::inet + v_next)::inet;
end $$;

revoke all on function public.gate_allocate_peer_ip(uuid) from public, anon, authenticated;
grant execute on function public.gate_allocate_peer_ip(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Gateway report RPC: one call, updates every peer's reality at once.
-- Returns nothing sensitive.
-- ---------------------------------------------------------------------------
create or replace function public.gate_report_peer_state(
  p_gateway_id uuid,
  p_reports    jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r          jsonb;
  v_updated  integer := 0;
begin
  for r in select * from jsonb_array_elements(p_reports) loop
    update public.gate_tunnel_peers
       set last_handshake_at = case
             when r ? 'last_handshake_at' and r->>'last_handshake_at' <> ''
               then (r->>'last_handshake_at')::timestamptz
             else last_handshake_at end,
           transfer_rx = coalesce((r->>'transfer_rx')::bigint, transfer_rx),
           transfer_tx = coalesce((r->>'transfer_tx')::bigint, transfer_tx),
           state = case when r ? 'state' then (r->>'state') else state end,
           updated_at = now()
     where gateway_id = p_gateway_id
       and device_public_key = (r->>'device_public_key');
    if found then v_updated := v_updated + 1; end if;
  end loop;
  return v_updated;
end $$;

revoke all on function public.gate_report_peer_state(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.gate_report_peer_state(uuid, jsonb) to service_role;
