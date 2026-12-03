import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** DELETE /api/v1/permissions/:id — revoke one capability. Audited. */
export const DELETE = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();

  const { data: existing } = await supabase
    .from('gate_permissions')
    .select('id,network_id,device_id,mode,resource')
    .eq('id', id)
    .maybeSingle();
  if (!existing) throw new ApiError('not_found', 'Permission not found.', 404);

  const { error } = await supabase.from('gate_permissions').delete().eq('id', id);
  if (error) throw new ApiError('delete_failed', error.message, 400);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: 'permission.revoked',
    p_owner_id: userId,
    p_network_id: existing.network_id,
    p_device_id: existing.device_id,
    p_severity: 'warning',
    p_metadata: { mode: existing.mode, resource: existing.resource },
  });

  return ok({ deleted: true, id });
});
