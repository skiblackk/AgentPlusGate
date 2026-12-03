-- ============================================================================
-- AgentPlus Gate :: 0007_atomic_multi_rate_limit
--
-- Account creation previously consulted the rate limiter twice (per-IP and
-- per-address). Each call is a database round trip, and the functions run in a
-- different region from the database, so that was pure added latency on the one
-- screen where a new user is already waiting.
--
-- This version consumes both buckets in a single round trip and returns which
-- limit (if any) was exceeded. Semantics are otherwise identical: fixed windows,
-- counters only written through SECURITY DEFINER functions.
-- ============================================================================

create or replace function public.gate_rate_limit_hit2(
  p_bucket_a text, p_key_a text, p_window_a timestamptz, p_limit_a integer,
  p_bucket_b text, p_key_b text, p_window_b timestamptz, p_limit_b integer
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_a integer;
  v_b integer;
begin
  insert into public.gate_rate_limits (bucket, key, window_start, hits)
  values (p_bucket_a, left(p_key_a, 200), p_window_a, 1)
  on conflict (bucket, key, window_start)
    do update set hits = public.gate_rate_limits.hits + 1
  returning hits into v_a;

  insert into public.gate_rate_limits (bucket, key, window_start, hits)
  values (p_bucket_b, left(p_key_b, 200), p_window_b, 1)
  on conflict (bucket, key, window_start)
    do update set hits = public.gate_rate_limits.hits + 1
  returning hits into v_b;

  -- Opportunistic cleanup, same policy as gate_rate_limit_hit.
  delete from public.gate_rate_limits where window_start < now() - interval '1 hour';

  return jsonb_build_object(
    'a_hits', v_a, 'a_limit', p_limit_a, 'a_exceeded', v_a > p_limit_a,
    'b_hits', v_b, 'b_limit', p_limit_b, 'b_exceeded', v_b > p_limit_b
  );
end $$;

revoke all on function public.gate_rate_limit_hit2(text, text, timestamptz, integer, text, text, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.gate_rate_limit_hit2(text, text, timestamptz, integer, text, text, timestamptz, integer)
  to service_role;
