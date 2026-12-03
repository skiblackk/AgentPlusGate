import { z } from 'zod';
import { fail, handler, ok } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { authenticateAgent } from '@/lib/agent-auth';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/agent/heartbeat
 *
 * The ONLY code path that can make a gateway appear online.
 *
 * It is agent-authenticated (bearer secret + nonce + timestamp window), so no
 * browser session can reach it, and the 0004 trigger rejects status/telemetry
 * writes coming from `authenticated` regardless.
 *
 * The agent reports facts about itself; the server decides what status they
 * imply. The agent cannot ask to be "online".
 */

const HeartbeatBody = z.object({
  nonce: z.string().min(16).max(128),
  timestamp: z.string().min(20).max(40),
  agent_version: z.string().min(1).max(40),
  uptime_seconds: z.number().int().min(0).max(10 * 365 * 24 * 3600),
  /** Agent's own view of its health. Advisory only. */
  self_check: z.enum(['ok', 'degraded', 'error']).default('ok'),
  wan_ip: z.string().max(64).optional(),
  lan_subnet: z.string().max(64).optional(),
  wg_interface_up: z.boolean().default(false),
  wg_peer_count: z.number().int().min(0).max(10_000).default(0),
  active_tunnels: z.number().int().min(0).max(10_000).default(0),
  bytes_rx: z.number().int().min(0).optional(),
  bytes_tx: z.number().int().min(0).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const POST = handler(async (req: Request) => {
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!raw) return fail('invalid_body', 'A JSON body is required.', 400);

  const auth = await authenticateAgent(req, {
    nonce: typeof raw.nonce === 'string' ? raw.nonce : undefined,
    timestamp: typeof raw.timestamp === 'string' ? raw.timestamp : undefined,
  });
  if ('error' in auth) return auth.error;
  const { identity } = auth;

  const parsed = HeartbeatBody.safeParse(raw);
  if (!parsed.success) {
    return fail('validation_failed', 'Heartbeat payload is malformed.', 422, {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  const b = parsed.data;

  const admin = createSupabaseAdminClient();

  // Owner approval is a hard gate: an enrolled but unapproved agent may enrol
  // and identify itself, but it may not report liveness.
  if (identity.status === 'pending_approval') {
    return fail(
      'awaiting_approval',
      'This gateway is enrolled but not yet approved by its owner.',
      403,
    );
  }
  if (identity.status === 'revoked') {
    return fail('gateway_revoked', 'This gateway has been revoked.', 403);
  }

  // Status is derived server-side, never taken from the request body.
  const derivedStatus = b.self_check === 'ok' ? 'online' : 'degraded';
  const nowIso = new Date().toISOString();

  const { data: updated, error } = await admin
    .from('gate_gateways')
    .update({
      status: derivedStatus,
      last_seen_at: nowIso,
      agent_version: b.agent_version,
      health: {
        uptime_seconds: b.uptime_seconds,
        self_check: b.self_check,
        wan_ip: b.wan_ip ?? null,
        lan_subnet: b.lan_subnet ?? null,
        wg_interface_up: b.wg_interface_up,
        wg_peer_count: b.wg_peer_count,
        active_tunnels: b.active_tunnels,
        bytes_rx: b.bytes_rx ?? null,
        bytes_tx: b.bytes_tx ?? null,
        details: b.details ?? null,
        reported_at: nowIso,
      },
    })
    .eq('id', identity.gatewayId)
    .select('id,status,last_seen_at,heartbeat_interval_sec')
    .maybeSingle();

  if (error) return fail('heartbeat_failed', 'Could not record heartbeat.', 500);
  if (!updated) return fail('gateway_not_found', 'Gateway no longer exists.', 404);

  return ok({
    ok: true,
    server_time: nowIso,
    // The agent obeys the interval the server dictates, so it can be tuned
    // centrally without redeploying agents.
    next_heartbeat_sec: updated.heartbeat_interval_sec,
    status: updated.status,
  });
});
