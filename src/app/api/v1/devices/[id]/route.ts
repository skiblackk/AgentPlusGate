import { z } from 'zod';
import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const PatchDevice = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    status: z.enum(['approved', 'suspended', 'revoked', 'pending']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

/**
 * PATCH /api/v1/devices/:id — the device approval workflow.
 * Transitions are validated in the API *and* again in the database trigger
 * (gate_devices_guard), so a direct PostgREST call cannot skip approval.
 */
export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();

  const parsed = PatchDevice.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiError('validation_failed', parsed.error.issues[0]?.message ?? 'Invalid body', 422);
  }

  const { data: current } = await supabase
    .from('gate_devices')
    .select('id,status,name,network_id,owner_id')
    .eq('id', id)
    .maybeSingle();
  if (!current) throw new ApiError('not_found', 'Device not found.', 404);
  if (current.owner_id !== userId) throw new ApiError('forbidden', 'Not your device.', 403);

  if (current.status === 'revoked' && parsed.data.status && parsed.data.status !== 'revoked') {
    throw new ApiError(
      'device_revoked',
      'A revoked device cannot be restored. Register it again and approve it.',
      409,
    );
  }

  const patch: Record<string, unknown> = { ...parsed.data };
  if (parsed.data.status === 'approved') {
    patch.approved_by = userId;
    patch.approved_at = new Date().toISOString();
  }
  if (parsed.data.status === 'revoked') {
    patch.revoked_at = new Date().toISOString();
  }

  const { data, error } = await supabase
    .from('gate_devices')
    .update(patch)
    .eq('id', id)
    .select()
    .maybeSingle();

  if (error) throw new ApiError('update_failed', error.message, 400);
  if (!data) throw new ApiError('not_found', 'Device not found.', 404);

  const action =
    parsed.data.status === 'approved'
      ? 'device.approved'
      : parsed.data.status === 'revoked'
        ? 'device.revoked'
        : parsed.data.status === 'suspended'
          ? 'device.suspended'
          : 'device.updated';

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: action,
    p_owner_id: userId,
    p_network_id: current.network_id,
    p_device_id: id,
    p_severity: parsed.data.status === 'revoked' ? 'warning' : 'info',
    p_metadata: { name: current.name, previous_status: current.status, new_status: data.status },
  });

  return ok(data);
});

export const DELETE = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();

  const { data: current } = await supabase
    .from('gate_devices')
    .select('id,name,network_id,status')
    .eq('id', id)
    .maybeSingle();
  if (!current) throw new ApiError('not_found', 'Device not found.', 404);
  if (!['pending', 'revoked'].includes(current.status)) {
    throw new ApiError('must_revoke_first', 'Revoke the device before deleting it.', 409);
  }

  const { error } = await supabase.from('gate_devices').delete().eq('id', id);
  if (error) throw new ApiError('delete_failed', error.message, 400);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: 'device.deleted',
    p_owner_id: userId,
    p_network_id: current.network_id,
    p_device_id: null,
    p_metadata: { name: current.name, device_id: id },
  });

  return ok({ deleted: true, id });
});
