import { randomUUID } from 'node:crypto';
import { ApiError, handler, ok, rateLimit, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { sha256Hex } from '@/lib/agent-auth';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/gateways/:id/enrollment
 *
 * Mints a single-use enrolment token for the Go gateway agent.
 *  - Requires the caller to own the gateway.
 *  - The token is derived from an HMAC secret held in the server environment,
 *    so only SHA-256(token) is persisted. A database dump cannot reproduce or
 *    forge a token.
 *  - 15 minute expiry, single use, bound to the network.
 *  - Issuing a token does not enrol anything: the agent must still present a
 *    public key, and the owner must still approve the gateway.
 */
export const POST = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();
  await rateLimit('gateway:enroll', userId, 20, 60);

  const { data: gateway } = await supabase
    .from('gate_gateways')
    .select('id,network_id,status,name,agent_secret_hash')
    .eq('id', id)
    .maybeSingle();

  if (!gateway) throw new ApiError('not_found', 'Gateway not found.', 404);
  if (gateway.status === 'revoked') {
    throw new ApiError('gateway_revoked', 'This gateway has been revoked and cannot be enrolled.', 409);
  }
  if (gateway.agent_secret_hash) {
    throw new ApiError(
      'already_enrolled',
      'This gateway already has an agent credential. Revoke it first to re-enrol.',
      409,
    );
  }

  const secret = process.env.AGENT_ENROLLMENT_SIGNING_KEY;
  if (!secret || secret.length < 32) {
    // Fail loudly rather than falling back to a predictable or nonce-based
    // token scheme: an unauthenticated token is a security boundary.
    throw new ApiError(
      'signing_key_missing',
      'Enrolment is temporarily unavailable: the server signing key is not configured.',
      503,
    );
  }

  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const jti = randomUUID();
  const { createHmac } = await import('node:crypto');
  const mac = createHmac('sha256', secret)
    .update(`${gateway.network_id}|${userId}|${expiresAt}|${jti}`)
    .digest('hex');
  const token = `agtk_${mac}`;

  const { error } = await supabase.from('gate_gateway_enrollments').insert({
    network_id: gateway.network_id,
    owner_id: userId,
    token_hash: sha256Hex(token),
    label: `Enrolment for ${gateway.name}`,
    expires_at: expiresAt,
  });

  if (error) throw new ApiError('enrollment_failed', 'Could not issue an enrolment token.', 500);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: 'gateway.enrollment_token_issued',
    p_owner_id: userId,
    p_network_id: gateway.network_id,
    p_gateway_id: id,
    p_severity: 'warning',
    p_metadata: { expires_at: expiresAt },
  });

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://agentplus-gate.vercel.app';

  return ok(
    {
      token,
      expires_at: expiresAt,
      // Shown once. Never retrievable again.
      notice: 'Copy this token now — it is stored only as a hash and cannot be shown again.',
      install_command:
        `sudo agentplus-gate-agent enroll --token ${token} --server ${appUrl} --gateway ${id}`,
    },
    201,
  );
});
