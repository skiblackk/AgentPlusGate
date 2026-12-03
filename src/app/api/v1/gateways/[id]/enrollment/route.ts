import { createHash, randomBytes } from 'node:crypto';
import { ApiError, handler, ok, rateLimit, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/gateways/:id/enrollment
 *
 * Mints a single-use enrolment token for the Go gateway agent.
 *  - Requires the caller to own the gateway.
 *  - Token is returned exactly once; only its SHA-256 hash is persisted.
 *  - 15 minute expiry, single use, bound to the network.
 */
export const POST = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();
  await rateLimit('gateway:enroll', userId, 20, 60);

  const { data: gateway } = await supabase
    .from('gate_gateways')
    .select('id,network_id,status,name')
    .eq('id', id)
    .maybeSingle();

  if (!gateway) throw new ApiError('not_found', 'Gateway not found.', 404);
  if (gateway.status === 'revoked') {
    throw new ApiError('gateway_revoked', 'This gateway has been revoked and cannot be enrolled.', 409);
  }

  const token = `agtk_${randomBytes(32).toString('base64url')}`;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  const { error } = await supabase.from('gate_gateway_enrollments').insert({
    network_id: gateway.network_id,
    owner_id: userId,
    token_hash: tokenHash,
    label: `Enrolment for ${gateway.name}`,
    expires_at: expiresAt,
  });

  if (error) throw new ApiError('enrollment_failed', error.message, 500);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: 'gateway.enrollment_token_issued',
    p_owner_id: userId,
    p_network_id: gateway.network_id,
    p_gateway_id: id,
    p_severity: 'warning',
    p_metadata: { expires_at: expiresAt },
  });

  return ok(
    {
      token,
      expires_at: expiresAt,
      // Shown once. Never retrievable again.
      notice: 'Copy this token now — it is stored only as a hash and cannot be shown again.',
      install_command: `sudo agentplus-gate-agent enroll --token ${token} --server \$AGENTPLUS_API_URL`,
    },
    201,
  );
});
