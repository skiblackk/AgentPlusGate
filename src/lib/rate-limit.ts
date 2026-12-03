import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Two-bucket rate limiting, one round trip.
 *
 * Why two buckets: a per-IP limit alone is either useless (abuse rotates the IP)
 * or hostile (carrier-grade NAT puts thousands of real people behind one
 * address). A per-address limit is the signal that actually matters, and a
 * generous per-IP limit stops a single host from spraying addresses.
 *
 * Why one call: each bucket used to be its own RPC, so every sign-up paid two
 * Supabase round trips before doing any work. `gate_rate_limit_hit2` consumes
 * both in a single statement (migration 0007).
 */

export interface RateLimitWindow {
  /** Bucket namespace, e.g. "auth:signup:ip". */
  bucket: string;
  /** Identity within the bucket, e.g. the IP or "<email>|<ip>". */
  key: string;
  /** Start of the fixed window. Rounded by the caller so it is aligned. */
  windowStart: Date;
  limit: number;
}

/** Aligned fixed windows: 30/min and 5/hour read the same to every caller. */
export function windowStart(unit: 'minute' | 'hour', now = Date.now()): Date {
  const size = unit === 'minute' ? 60_000 : 3_600_000;
  return new Date(Math.floor(now / size) * size);
}

export interface RateLimitResult {
  exceeded: boolean;
  a_exceeded?: boolean;
  b_exceeded?: boolean;
}

/**
 * Consumes both buckets. Returns null when the limiter itself is unavailable,
 * which callers must treat as a hard failure rather than an open door: an
 * unlimited sign-up endpoint is worse than a briefly unavailable one.
 */
export async function hitTwo(
  admin: SupabaseClient,
  a: RateLimitWindow,
  b: RateLimitWindow,
): Promise<RateLimitResult | null> {
  const { data, error } = await admin.rpc('gate_rate_limit_hit2', {
    p_bucket_a: a.bucket,
    p_key_a: a.key,
    p_window_a: a.windowStart.toISOString(),
    p_limit_a: a.limit,
    p_bucket_b: b.bucket,
    p_key_b: b.key,
    p_window_b: b.windowStart.toISOString(),
    p_limit_b: b.limit,
  });
  if (error) return null;
  const r = (data ?? {}) as RateLimitResult;
  return { ...r, exceeded: Boolean(r.a_exceeded || r.b_exceeded) };
}

/** The caller's address, as seen by Vercel's proxy. */
export function clientIp(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    'unknown'
  );
}
