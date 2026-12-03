import { z } from 'zod';
import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

const PatchConnection = z.object({
  action: z.enum(['cancel', 'disconnect']),
});

/**
 * PATCH /api/v1/connections/:id
 * User-initiated control: cancel a pending request or disconnect an active
 * connection. The client may only end things — it can never assert success.
 */
export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();

  const parsed = PatchConnection.safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw new ApiError('validation_failed', 'Invalid action', 422);

  const { data: current } = await supabase
    .from('gate_connections')
    .select('id,state,mode,network_id,gateway_id,device_id,started_at')
    .eq('id', id)
    .maybeSingle();
  if (!current) throw new ApiError('not_found', 'Connection not found.', 404);
  if (['ended', 'failed'].includes(current.state)) {
    throw new ApiError('already_closed', 'This connection has already ended.', 409);
  }

  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from('gate_connections')
    .update({
      state: 'ended',
      ended_at: now,
      last_error: parsed.data.action === 'cancel' ? 'cancelled by user' : null,
    })
    .eq('id', id)
    .select()
    .single();

  if (error) throw new ApiError('update_failed', error.message, 400);

  const durationSec = Math.max(
    0,
    Math.round((Date.now() - new Date(current.started_at).getTime()) / 1000),
  );

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: parsed.data.action === 'cancel' ? 'connection.cancelled' : 'connection.disconnected',
    p_owner_id: userId,
    p_network_id: current.network_id,
    p_gateway_id: current.gateway_id,
    p_device_id: current.device_id,
    p_metadata: { connection_id: id, mode: current.mode, duration_seconds: durationSec },
  });

  return ok({ connection: data, duration_seconds: durationSec });
});
