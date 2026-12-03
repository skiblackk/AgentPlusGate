/**
 * Client-safe gateway liveness.
 *
 * This is the single TypeScript source of truth for "is this gateway alive?".
 * It mirrors `public.gate_gateway_liveness()` in migration 0006 — when one
 * changes, the other must change too, and `tests/agent.test.mjs` asserts the
 * two agree for every state.
 *
 * Rules:
 *   revoked              -> revoked
 *   pending_approval     -> pending_approval
 *   approved, no beat    -> awaiting_first_heartbeat
 *   online/degraded, beat older than max(120s, 3 x interval) -> stale
 *   online/degraded with a fresh beat -> online / degraded
 *   anything else        -> offline
 */
export type GatewayLiveness =
  | 'online'
  | 'degraded'
  | 'stale'
  | 'offline'
  | 'revoked'
  | 'pending_approval'
  | 'awaiting_first_heartbeat';

export interface LivenessInput {
  status: string;
  last_seen_at: string | null;
  heartbeat_interval_sec?: number | null;
}

export function staleAfterMs(heartbeatIntervalSec?: number | null): number {
  const interval = heartbeatIntervalSec && heartbeatIntervalSec > 0 ? heartbeatIntervalSec : 30;
  return Math.max(120_000, 3 * interval * 1000);
}

export function gatewayLiveness(g: LivenessInput): GatewayLiveness {
  if (g.status === 'revoked') return 'revoked';
  if (g.status === 'pending_approval') return 'pending_approval';
  if (g.status === 'approved') return 'awaiting_first_heartbeat';
  if (g.status !== 'online' && g.status !== 'degraded') return 'offline';

  if (!g.last_seen_at) return 'awaiting_first_heartbeat';
  const age = Date.now() - new Date(g.last_seen_at).getTime();
  if (!Number.isFinite(age) || age > staleAfterMs(g.heartbeat_interval_sec)) return 'stale';
  return g.status === 'degraded' ? 'degraded' : 'online';
}

/** Human-facing label + tone used across the dashboard. */
export function livenessLabel(l: GatewayLiveness): {
  label: string;
  tone: 'good' | 'warn' | 'bad' | 'default';
} {
  switch (l) {
    case 'online':
      return { label: 'Online', tone: 'good' };
    case 'degraded':
      return { label: 'Degraded', tone: 'warn' };
    case 'stale':
      return { label: 'Stale', tone: 'bad' };
    case 'revoked':
      return { label: 'Revoked', tone: 'bad' };
    case 'pending_approval':
      return { label: 'Awaiting approval', tone: 'warn' };
    case 'awaiting_first_heartbeat':
      return { label: 'Approved · no heartbeat yet', tone: 'warn' };
    default:
      return { label: 'Offline', tone: 'default' };
  }
}
