import { z } from 'zod';
import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };
const SEVERITIES = ['info', 'warning', 'critical'] as const;

const PatchGateway = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    status: z.enum(['approved', 'revoked']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

/**
 * PATCH /api/v1/gateways/:id
 * Only the two administrative transitions an owner is allowed to make:
 *   pending_approval -> approved   (accept the enrolled agent)
 *   * -> revoked                   (permanently disable the agent)
 * Setting `online`, `offline` or `degraded` is rejected by the database guard,
 * and this endpoint will never accept those values from a request body.
 */
export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();

  const parsed = PatchGateway.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiError('validation_failed', parsed.error.issues[0]?.message ?? 'Invalid body', 422);
  }

  // Read current state first so we can enforce legal transitions explicitly.
  const { data: current } = await supabase
    .from('gate_gateways')
    .select('id,status,name,network_id')
    .eq('id', id)
    .maybeSingle();
  if (!current) throw new ApiError('not_found', 'Gateway not found.', 404);

  if (parsed.data.status === 'approved' && current.status !== 'pending_approval') {
    throw new ApiError('invalid_transition', `Cannot approve a gateway in state ${current.status}.`, 409);
  }
  if (parsed.data.status === 'revoked' && current.status === 'revoked') {
    throw new ApiError('already_revoked', 'This gateway is already revoked.', 409);
  }

  const { data, error } = await supabase
    .from('gate_gateways')
    .update(parsed.data)
    .eq('id', id)
    .select()
    .maybeSingle();

  if (error) throw new ApiError('update_failed', error.message, 400);
  if (!data) throw new ApiError('not_found', 'Gateway not found.', 404);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: parsed.data.status === 'revoked' ? 'gateway.revoked' : 'gateway.updated',
    p_owner_id: userId,
    p_network_id: current.network_id,
    p_gateway_id: id,
    p_severity: SEVERITIES.includes(parsed.data.status === 'revoked' ? 'warning' : 'info')
      ? parsed.data.status === 'revoked'
        ? 'warning'
        : 'info'
      : 'info',
    p_metadata: { fields: Object.keys(parsed.data), previous_status: current.status },
  });

  return ok(data);
});

export const DELETE = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();

  const { data: current } = await supabase
    .from('gate_gateways')
    .select('id,name,network_id,status')
    .eq('id', id)
    .maybeSingle();
  if (!current) throw new ApiError('not_found', 'Gateway not found.', 404);
  if (current.status !== 'revoked' && current.status !== 'pending_approval') {
    throw new ApiError(
      'must_revoke_first',
      'Revoke the gateway before removing it, so the agent is disabled first.',
      409,
    );
  }

  const { error } = await supabase.from('gate_gateways').delete().eq('id', id);
  if (error) throw new ApiError('delete_failed', error.message, 400);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: 'gateway.deleted',
    p_owner_id: userId,
    p_network_id: current.network_id,
    p_gateway_id: null,
    p_severity: 'warning',
    p_metadata: { name: current.name, gateway_id: id },
  });

  return ok({ deleted: true, id });
});
