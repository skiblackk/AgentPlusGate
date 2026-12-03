-- ============================================================================
-- AgentPlus Gate :: 0005_rate_limit_rpc
--
-- Reconstructed from the live database: this migration had been applied to
-- project evjmldyntpadgcqxxlzp during Phase 1 but was never committed to the
-- repository, so a from-scratch rebuild would have been missing it. The object
-- definitions below were read back from pg_catalog (pg_get_functiondef,
-- information_schema.columns, pg_policies, pg_constraint) and verified.
--
-- Purpose: a fixed-window rate limiter used by the /api/v1 handlers.
-- The table is intentionally NOT reachable by anon/authenticated — only the
-- SECURITY DEFINER function touches it, so clients cannot read or forge counts.
-- ============================================================================

create table if not exists public.gate_rate_limits (
  bucket       text        not null,
  key          text        not null,
  window_start timestamptz not null,
  hits         integer     not null default 1,
  constraint gate_rate_limits_pkey primary key (bucket, key, window_start)
);

comment on table public.gate_rate_limits is
  'Fixed-window counters. Written only via gate_rate_limit_hit(); no client policies.';

alter table public.gate_rate_limits enable row level security;

-- Deliberately no policies: RLS with zero policies denies anon/authenticated.
revoke all on public.gate_rate_limits from anon, authenticated;

create or replace function public.gate_rate_limit_hit(
  p_bucket text,
  p_key text,
  p_window_start timestamptz
)
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_hits integer;
begin
  insert into public.gate_rate_limits (bucket, key, window_start, hits)
  values (p_bucket, left(p_key, 200), p_window_start, 1)
  on conflict (bucket, key, window_start)
    do update set hits = public.gate_rate_limits.hits + 1
  returning hits into v_hits;

  delete from public.gate_rate_limits where window_start < now() - interval '1 hour';

  return v_hits;
end
$function$;

-- Hardened relative to the definition first applied in Phase 1, which left the
-- default PUBLIC execute grant in place. Only the server-side secret-key client
-- ever calls this, so nothing else should be able to inflate a counter.
revoke all on function public.gate_rate_limit_hit(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.gate_rate_limit_hit(text, text, timestamptz) to service_role;
