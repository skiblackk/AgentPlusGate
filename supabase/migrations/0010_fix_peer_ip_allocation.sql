-- 0010_fix_peer_ip_allocation.sql
--
-- The address allocator in 0008 started at 100.64.0.1 — which is the address the
-- GATEWAY itself holds. The first client on a network was therefore handed the
-- gateway's own IP, and every packet it sent looped straight back into the host
-- instead of into the tunnel. The symptom is a peer that shows "no handshake"
-- and traffic that is silently delivered to the wrong machine.
--
-- Caught by tests/connect.e2e.test.mjs, which routes a generated client config
-- through a real interface rather than inspecting it.
--
-- Fix: clients start at .2, the gateway's address is reserved, and the allocator
-- fills the lowest free address rather than "max + 1" so a deleted peer's address
-- is reused instead of leaking.

create or replace function public.gate_allocate_peer_ip(p_network_id uuid)
returns inet
language plpgsql
security definer
set search_path = public
as $$
declare
  v_candidate inet;
  v_n         integer := 2;
begin
  -- 100.64.0.1 is always the gateway. Never allocate it.
  loop
    if v_n > 4194302 then
      raise exception 'tunnel address pool exhausted for network %', p_network_id
        using errcode = '54000';
    end if;

    v_candidate := ('100.64.0.0'::inet + v_n)::inet;

    if not exists (
      select 1 from public.gate_tunnel_peers
       where network_id = p_network_id
         and assigned_ip = v_candidate
    ) then
      return v_candidate;
    end if;

    v_n := v_n + 1;
  end loop;
end $$;

revoke all on function public.gate_allocate_peer_ip(uuid) from public, anon, authenticated;
grant execute on function public.gate_allocate_peer_ip(uuid) to service_role;

-- Belt and braces: refuse a peer that tries to take the gateway's address.
alter table public.gate_tunnel_peers
  drop constraint if exists gate_tunnel_peers_not_gateway_ip;
alter table public.gate_tunnel_peers
  add constraint gate_tunnel_peers_not_gateway_ip
  check (assigned_ip <> '100.64.0.1'::inet);

comment on constraint gate_tunnel_peers_not_gateway_ip on public.gate_tunnel_peers is
  '100.64.0.1 belongs to the gateway; a peer holding it would route its own traffic into itself.';
