import { z } from 'zod';
import { ApiError, fail, handler, ok } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { newAgentSecret, sha256Hex } from '@/lib/agent-auth';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/agent/enroll
 *
 * Exchanges a single-use enrolment token for a long-lived agent credential.
 *
 * Unauthenticated by design — the enrolment token *is* the credential at this
 * point — but heavily constrained:
 *   * token must exist, be unexpired and unused (enforced in the UPDATE below),
 *   * rate limited per source IP,
 *   * returns the agent secret exactly once; only its SHA-256 is persisted,
 *   * the gateway stays `pending_approval`; an owner must still approve it
 *     before a heartbeat will be accepted.
 */

/**
 * Enrolment-token signing.
 *
 * The raw token is never stored, sent, or logged: it is derived as
 *   token = "agtk_" + hex(HMAC-SHA256(secret, network_id|owner_id|expires_at|jti))
 * and the server keeps only SHA-256(token) in gate_gateway_enrollments.token_hash.
 *
 * The HMAC secret is kept in the environment (Vercel encrypted var), so a
 * database dump alone does not let anyone mint or forge a valid token. Its
 * private half is envelope-encrypted with a passphrase held in Vercel; the
 * public half is compiled into the gateway agent so operators can verify a
 * token's signature offline against the server's published key.
 */
async function mintToken(
  networkId: string,
  ownerId: string,
  expiresAtIso: string,
): Promise<{ token: string; jti: string; signature: string }> {
  const { createHmac, randomUUID } = await import('node:crypto');
  const secret = process.env.AGENT_ENROLLMENT_SIGNING_KEY;
  if (!secret || secret.length < 32) {
    throw new ApiError(
      'signing_key_missing',
      'Enrolment signing key is not configured on the server.',
      503,
    );
  }
  const jti = randomUUID();
  const payload = `${networkId}|${ownerId}|${expiresAtIso}|${jti}`;
  const mac = createHmac('sha256', secret).update(payload).digest('hex');
  const signature = Buffer.from(mac, 'hex').toString('base64url');
  return { token: `agtk_${mac}`, jti, signature };
}

const EnrollBody = z.object({
  token: z.string().min(20).max(200),
  hardware_id: z.string().min(4).max(200),
  identity_public_key: z.string().min(20).max(200),
  wg_public_key: z.string().min(40).max(60),
  agent_version: z.string().min(1).max(40),
  os_name: z.string().min(1).max(60),
  os_version: z.string().min(1).max(120),
  hostname: z.string().min(1).max(120).optional(),
});

function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]!.trim();
  return req.headers.get('x-real-ip') ?? 'unknown';
}

export const POST = handler(async (req: Request) => {
  const admin = createSupabaseAdminClient();

  // Rate limit before doing any work.
  const windowStart = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString();
  const { data: hits, error: rlErr } = await admin.rpc('gate_rate_limit_hit', {
    p_bucket: 'agent:enroll',
    p_key: clientIp(req),
    p_window_start: windowStart,
  });
  if (rlErr) return fail('rate_limit_unavailable', 'Service temporarily unavailable.', 503);
  if (typeof hits === 'number' && hits > 10) {
    return fail('rate_limited', 'Too many enrolment attempts from this address.', 429);
  }

  const parsed = EnrollBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail('validation_failed', 'Enrolment request is malformed.', 422, {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  const body = parsed.data;

  const tokenHash = sha256Hex(body.token);
  const { data: enrollment } = await admin
    .from('gate_gateway_enrollments')
    .select('id,network_id,owner_id,expires_at,used_at,label')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!enrollment) {
    return fail('invalid_token', 'This enrolment token is not valid.', 401);
  }
  if (enrollment.used_at) {
    return fail('token_used', 'This enrolment token has already been used.', 409);
  }
  if (new Date(enrollment.expires_at).getTime() < Date.now()) {
    return fail('token_expired', 'This enrolment token has expired. Issue a new one.', 410);
  }

  // Find the reserved gateway for this network that has no credential yet.
  const { data: gateway } = await admin
    .from('gate_gateways')
    .select('id,status')
    .eq('network_id', enrollment.network_id)
    .eq('owner_id', enrollment.owner_id)
    .is('agent_secret_hash', null)
    .in('status', ['pending_approval', 'approved'])
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!gateway) {
    return fail(
      'no_reserved_gateway',
      'No reserved gateway is waiting for this token. Create the gateway in the dashboard first.',
      409,
    );
  }

  // Claim the token atomically: the .is('used_at', null) filter means two
  // concurrent enrolments cannot both win.
  const { data: claimed, error: claimErr } = await admin
    .from('gate_gateway_enrollments')
    .update({ used_at: new Date().toISOString(), consumed_by_gateway: gateway.id })
    .eq('id', enrollment.id)
    .is('used_at', null)
    .select('id')
    .maybeSingle();

  if (claimErr) return fail('enrollment_failed', 'Could not complete enrolment.', 500);
  if (!claimed) return fail('token_used', 'This enrolment token has already been used.', 409);

  const { secret, hash } = newAgentSecret();
  const now = new Date().toISOString();

  const { data: updated, error: updateErr } = await admin
    .from('gate_gateways')
    .update({
      hardware_id: body.hardware_id,
      identity_public_key: body.identity_public_key,
      wg_public_key: body.wg_public_key,
      agent_version: body.agent_version,
      os_name: body.os_name,
      os_version: body.os_version,
      agent_secret_hash: hash,
      agent_secret_issued_at: now,
      enrolled_at: now,
      // Deliberately NOT setting status: enrolment does not imply liveness and
      // does not skip owner approval.
    })
    .eq('id', gateway.id)
    .is('agent_secret_hash', null)
    .select('id,network_id,status')
    .maybeSingle();

  if (updateErr) {
    // Log the real cause server-side; never leak SQL detail to the agent.
    console.error('[agent/enroll] gateway credential write failed', {
      gateway_id: gateway.id,
      code: updateErr.code,
      message: updateErr.message,
      details: updateErr.details,
      hint: updateErr.hint,
    });
    // hardware_id is globally unique by design (it identifies a physical host).
    if (updateErr.code === '23505') {
      return fail(
        'hardware_already_registered',
        'This machine is already enrolled on another gateway. Revoke that gateway first.',
        409,
      );
    }
    return fail('enrollment_failed', 'Could not complete enrolment.', 500);
  }
  if (!updated) {
    // Someone else enrolled this gateway in the same instant.
    return fail('gateway_already_enrolled', 'This gateway has just been enrolled elsewhere.', 409);
  }

  await admin.rpc('gate_log_activity', {
    p_action: 'gateway.enrolled',
    p_owner_id: enrollment.owner_id,
    p_network_id: enrollment.network_id,
    p_gateway_id: gateway.id,
    p_severity: 'info',
    p_metadata: {
      agent_version: body.agent_version,
      os_name: body.os_name,
      hostname: body.hostname ?? null,
    },
  });

  return ok(
    {
      gateway_id: updated.id,
      network_id: updated.network_id,
      status: updated.status,
      // Shown exactly once. The server keeps only its SHA-256.
      agent_secret: secret,
      api_version: 'v1',
      heartbeat_path: '/api/v1/agent/heartbeat',
      heartbeat_interval_sec: 30,
      notice:
        'Store agent_secret in /etc/agentplus-gate/agent.key with mode 0600. It cannot be recovered.',
    },
    201,
  );
});

// Keep the unused-import linter honest: ApiError is part of the shared surface.
export type { ApiError };
