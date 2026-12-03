-- ============================================================================
-- AgentPlus Gate :: 0006_agent_credentials
--
-- Phase 2 — the gateway agent's credentials and replay protection.
--
-- Design rules encoded here:
--   * The agent's long-lived secret is stored ONLY as a SHA-256 hash. There is
--     no column that can return it to anyone, including the service role.
--   * WireGuard private keys are never transmitted to or stored by the server.
--     Only the *public* key lives in gate_gateways.wg_public_key.
--   * Every signed agent request carries a nonce; a reused nonce is rejected,
--     which makes a captured heartbeat useless to a replayer.
--   * A gateway becomes 'online' through exactly one path: a signature-verified
--     heartbeat. No dashboard session can set it (enforced by 0004's guard).
-- ============================================================================

-- ------------------------------------------------------- agent credentials
alter table public.gate_gateways
  add column if not exists agent_secret_hash text,
  add column if not exists agent_secret_issued_at timestamptz,
  add column if not exists agent_secret_rotated_at timestamptz,
  add column if not exists enrolled_at timestamptz;

comment on column public.gate_gateways.agent_secret_hash is
  'SHA-256 hex of the agent bearer secret. Never the secret itself.';

-- A gateway with a live credential must have been enrolled.
alter table public.gate_gateways
  drop constraint if exists gate_gateways_secret_consistency;
alter table public.gate_gateways
  add constraint gate_gateways_secret_consistency
  check (agent_secret_hash is null or enrolled_at is not null);

-- ------------------------------------------------------- replay protection
create table if not exists public.gate_agent_nonces (
  gateway_id uuid        not null references public.gate_gateways(id) on delete cascade,
  nonce      text        not null,
  seen_at    timestamptz not null default now(),
  primary key (gateway_id, nonce)
);

comment on table public.gate_agent_nonces is
  'One row per accepted agent request. Duplicate insert = replay, rejected.';

create index if not exists gate_agent_nonces_seen_at_idx
  on public.gate_agent_nonces (seen_at);

alter table public.gate_agent_nonces enable row level security;
-- No policies on purpose: only SECURITY DEFINER functions and the service key
-- may touch this table. Clients cannot read or forge nonce rows.
revoke all on public.gate_agent_nonces from anon, authenticated;

-- ------------------------------------------------------- helper functions
-- Consume a nonce. Returns true when the nonce is fresh, false when replayed.
-- SECURITY DEFINER so the API can call it without exposing the table.
create or replace function public.gate_consume_nonce(
  p_gateway_id uuid,
  p_nonce text
)
returns boolean
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if p_nonce is null or length(p_nonce) < 16 or length(p_nonce) > 128 then
    return false;
  end if;
  begin
    insert into public.gate_agent_nonces (gateway_id, nonce)
    values (p_gateway_id, p_nonce);
  exception when unique_violation then
    return false;                       -- replay
  end;
  return true;
end $$;

revoke all on function public.gate_consume_nonce(uuid, text) from public, anon, authenticated;
grant execute on function public.gate_consume_nonce(uuid, text) to service_role;

-- Housekeeping: nonces only need to outlive the accepted timestamp window.
create or replace function public.gate_reap_nonces()
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_deleted integer;
begin
  delete from public.gate_agent_nonces where seen_at < now() - interval '15 minutes';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end $$;

revoke all on function public.gate_reap_nonces() from public, anon, authenticated;
grant execute on function public.gate_reap_nonces() to service_role;

-- ------------------------------------------------------- derived liveness
-- Single source of truth for "is this gateway actually alive?". The dashboard
-- and the API both read this so they can never disagree, and neither trusts a
-- stored status alone.
create or replace function public.gate_gateway_liveness(
  p_status public.gate_gateway_status,
  p_last_seen_at timestamptz,
  p_interval_sec integer default 30
)
returns text
language sql
immutable
as $$
  select case
    when p_status = 'revoked' then 'revoked'
    when p_status = 'pending_approval' then 'pending_approval'
    when p_status = 'approved' then 'awaiting_first_heartbeat'
    when p_last_seen_at is null then 'awaiting_first_heartbeat'
    -- Three missed intervals, floored at the documented 2 minutes.
    when now() - p_last_seen_at
           > make_interval(secs => greatest(120, 3 * coalesce(p_interval_sec, 30)))
      then 'stale'
    else 'online'
  end
$$;
