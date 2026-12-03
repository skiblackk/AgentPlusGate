-- ============================================================================
-- AgentPlus Gate :: 0004_gateway_lifecycle_guard
-- Refines gateway guard rails after Phase 1 test findings.
--
-- Rule: a signed-in owner may only perform the *administrative* transitions
--   pending_approval -> approved        (owner approves enrolment)
--   any (not revoked) -> revoked        (owner revokes)
-- Every operational field (status online/offline/degraded, last_seen_at,
-- health, keys, agent version) is agent-reported and is rejected for
-- 'authenticated' sessions. There is no code path by which a browser can make
-- a gateway look alive.
-- ============================================================================

create or replace function public.gate_gateways_guard()
returns trigger
language plpgsql
as $$
declare
  v_role text := coalesce(auth.role(), 'service_role');
begin
  if tg_op = 'UPDATE' and v_role = 'authenticated' then
    -- immutable ownership
    if new.owner_id is distinct from old.owner_id
       or new.network_id is distinct from old.network_id then
      raise exception 'gateway owner and network are immutable' using errcode = '42501';
    end if;

    -- agent-owned identity / telemetry fields
    if new.hardware_id       is distinct from old.hardware_id
       or new.identity_public_key is distinct from old.identity_public_key
       or new.wg_public_key  is distinct from old.wg_public_key
       or new.wg_interface_address is distinct from old.wg_interface_address
       or new.agent_version  is distinct from old.agent_version
       or new.last_seen_at   is distinct from old.last_seen_at
       or new.health         is distinct from old.health then
      raise exception 'gateway identity and telemetry are agent-managed, not dashboard-managed'
        using errcode = '42501';
    end if;

    -- status: only approve / revoke may be initiated by the owner
    if new.status is distinct from old.status then
      if new.status = 'approved' and old.status = 'pending_approval' then
        null; -- allowed
      elsif new.status = 'revoked' and old.status <> 'revoked' then
        null; -- allowed
      else
        raise exception 'gateway status % is reported by the gateway agent', new.status
          using errcode = '42501';
      end if;
    end if;
  end if;

  -- bookkeeping stamps (any role)
  if new.status = 'revoked' and (tg_op = 'INSERT' or old.status <> 'revoked') then
    new.revoked_at := coalesce(new.revoked_at, now());
  end if;
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') then
    new.approved_at := coalesce(new.approved_at, now());
  end if;

  return new;
end $$;

drop trigger if exists gate_gateways_guard_trg on public.gate_gateways;
create trigger gate_gateways_guard_trg
  before insert or update on public.gate_gateways
  for each row execute function public.gate_gateways_guard();

-- A revoked gateway must be unusable even if a caller supplies a stale row.
alter table public.gate_gateways
  drop constraint if exists gate_gateways_approved_consistency;
alter table public.gate_gateways
  add constraint gate_gateways_approved_consistency
  check (approved_at is not null or status in ('pending_approval','revoked'));

-- Dashboard summary: treat 'approved' (approved but never seen) distinctly from
-- 'online'. A gateway is only "online" when the agent says so.
create or replace function public.gate_dashboard_summary()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with n as (select count(*)::int as total, count(*) filter (where is_active)::int as active
               from public.gate_networks where owner_id = auth.uid()),
       g as (select count(*)::int as total,
                    count(*) filter (where status = 'online')::int as online,
                    count(*) filter (where status = 'degraded')::int as degraded,
                    count(*) filter (where status = 'pending_approval')::int as pending,
                    count(*) filter (where status = 'revoked')::int as revoked,
                    count(*) filter (
                      where status in ('online','degraded')
                        and (last_seen_at is null
                             or last_seen_at < now() - interval '2 minutes'))::int as stale
               from public.gate_gateways where owner_id = auth.uid()),
       d as (select count(*)::int as total,
                    count(*) filter (where status = 'approved')::int as approved,
                    count(*) filter (where status = 'pending')::int as pending,
                    count(*) filter (where status = 'revoked')::int as revoked,
                    count(*) filter (where status in ('approved','suspended')
                                     and last_seen_at > now() - interval '5 minutes')::int as recently_seen
               from public.gate_devices where owner_id = auth.uid()),
       c as (select count(*)::int as total,
                    count(*) filter (where state in ('active','degraded'))::int as active,
                    count(*) filter (where mode = 'home_internet'
                                     and state in ('active','degraded'))::int as home_internet_active,
                    coalesce(sum(bytes_in + bytes_out), 0)::bigint as total_bytes,
                    max(started_at) filter (where state in ('active','degraded')) as last_connected_at
               from public.gate_connections where owner_id = auth.uid()),
       p as (select count(*)::int as total,
                    count(*) filter (where allowed and (expires_at is null or expires_at > now()))::int as allowed
               from public.gate_permissions
              where network_id in (select id from public.gate_networks where owner_id = auth.uid())),
       a as (select count(*)::int as events_7d
               from public.gate_activity_logs
              where owner_id = auth.uid() and created_at > now() - interval '7 days')
  select jsonb_build_object(
    'networks',      to_jsonb(n),
    'gateways',      to_jsonb(g),
    'devices',       to_jsonb(d),
    'connections',   to_jsonb(c),
    'permissions',   to_jsonb(p),
    'activity',      to_jsonb(a),
    'generated_at',  now()
  )
  from n, g, d, c, p, a;
$$;
