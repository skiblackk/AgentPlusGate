import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export interface AgentIdentity {
  gatewayId: string;
  ownerId: string;
  networkId: string;
  status: string;
  agentVersion: string | null;
  heartbeatIntervalSec: number;
}

export interface AgentRequestBody {
  nonce?: string;
  timestamp?: string;
  gateway_id?: string;
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Constant-time compare that never throws on length mismatch. */
function safeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return timingSafeEqual(bufA, bufB);
}

export function newAgentSecret(): { secret: string; hash: string } {
  const secret = `agsk_${randomBytes(32).toString('base64url')}`;
  return { secret, hash: sha256Hex(secret) };
}

export function bearerToken(req: Request): string | null {
  const header = req.headers.get('authorization') ?? '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length >= 20 ? token : null;
}

/**
 * Authenticates a gateway agent.
 *
 * Order matters:
 *   1. Parse the bearer token into "<gateway_id>.<secret>".
 *   2. Load the gateway with the service client (agents have no user session).
 *   3. Constant-time compare the secret hash.
 *   4. Reject a revoked gateway even if the secret is correct.
 *   5. Reject a stale or replayed nonce.
 *
 * Every failure returns the same coarse signal so an attacker cannot tell
 * "wrong secret" from "revoked gateway".
 */
export async function authenticateAgent(
  req: Request,
  body: AgentRequestBody,
  opts: { requireNonce?: boolean } = {},
): Promise<{ identity: AgentIdentity } | { error: Response }> {
  const { fail } = await import('@/lib/api');
  const unauthorized = () =>
    fail('unauthorized', 'Agent credentials are missing or invalid.', 401);

  const token = bearerToken(req);
  if (!token) return { error: unauthorized() };

  const dot = token.indexOf('.');
  if (dot <= 0) return { error: unauthorized() };
  const gatewayId = token.slice(0, dot);
  const secret = token.slice(dot + 1);
  if (!/^[0-9a-f-]{36}$/i.test(gatewayId) || secret.length < 20) {
    return { error: unauthorized() };
  }

  const admin = createSupabaseAdminClient();
  const { data: gateway, error } = await admin
    .from('gate_gateways')
    .select(
      'id,owner_id,network_id,status,agent_version,heartbeat_interval_sec,agent_secret_hash',
    )
    .eq('id', gatewayId)
    .maybeSingle();

  if (error || !gateway || !gateway.agent_secret_hash) return { error: unauthorized() };
  if (!safeEqualHex(sha256Hex(secret), gateway.agent_secret_hash)) {
    return { error: unauthorized() };
  }

  if (gateway.status === 'revoked') {
    return {
      error: fail(
        'gateway_revoked',
        'This gateway has been revoked. Re-enrol it to continue.',
        403,
      ),
    };
  }

  // Timestamp window: reject requests skewed by more than 5 minutes so a
  // captured request cannot be replayed later once its nonce has been reaped.
  if (opts.requireNonce !== false) {
    const ts = body.timestamp ? Date.parse(body.timestamp) : NaN;
    if (!Number.isFinite(ts)) {
      return { error: fail('invalid_timestamp', 'A valid RFC3339 timestamp is required.', 422) };
    }
    if (Math.abs(Date.now() - ts) > 5 * 60 * 1000) {
      return {
        error: fail('timestamp_out_of_window', 'Request timestamp is too far from now.', 422),
      };
    }
    if (!body.nonce) {
      return { error: fail('missing_nonce', 'A nonce is required.', 422) };
    }

    const { data: fresh, error: nonceErr } = await admin.rpc('gate_consume_nonce', {
      p_gateway_id: gateway.id,
      p_nonce: body.nonce,
    });
    if (nonceErr) {
      return { error: fail('nonce_check_failed', 'Could not verify request freshness.', 503) };
    }
    if (fresh !== true) {
      return { error: fail('replayed_request', 'This request has already been used.', 409) };
    }
  }

  return {
    identity: {
      gatewayId: gateway.id,
      ownerId: gateway.owner_id,
      networkId: gateway.network_id,
      status: gateway.status,
      agentVersion: gateway.agent_version,
      heartbeatIntervalSec: gateway.heartbeat_interval_sec,
    },
  };
}
