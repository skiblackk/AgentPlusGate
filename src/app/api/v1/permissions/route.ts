import { z } from 'zod';
import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: Request) => {
  const { supabase } = await requireUser();
  const deviceId = new URL(req.url).searchParams.get('deviceId');

  let query = supabase
    .from('gate_permissions')
    .select('id,network_id,device_id,mode,resource,allowed,granted_by,expires_at,created_at')
    .order('created_at', { ascending: true });

  if (deviceId) query = query.eq('device_id', deviceId);

  const { data, error } = await query;
  if (error) throw new ApiError('query_failed', error.message, 500);
  return ok(data ?? []);
});

const UpsertPermission = z.object({
  network_id: z.string().uuid(),
  device_id: z.string().uuid(),
  mode: z.enum(['private_network', 'home_internet']),
  resource: z.string().trim().min(1).max(120).default('lan'),
  allowed: z.boolean(),
  expires_at: z.string().datetime().nullable().optional(),
});

/**
 * POST /api/v1/permissions — grant or deny one access capability.
 * Deny-by-default: nothing is reachable unless an `allowed: true` row exists
 * for that exact (device, mode, resource) triple. Setting allowed=false is an
 * explicit denial and is audited as such.
 */
export const POST = handler(async (req: Request) => {
  const { userId, supabase } = await requireUser();

  const parsed = UpsertPermission.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiError('validation_failed', parsed.error.issues[0]?.message ?? 'Invalid body', 422);
  }

  const { data: device } = await supabase
    .from('gate_devices')
    .select('id,network_id,status,name')
    .eq('id', parsed.data.device_id)
    .maybeSingle();
  if (!device) throw new ApiError('not_found', 'Device not found.', 404);
  if (device.network_id !== parsed.data.network_id) {
    throw new ApiError('network_mismatch', 'Device is not part of that network.', 422);
  }
  if (device.status !== 'approved' && parsed.data.allowed) {
    throw new ApiError(
      'device_not_approved',
      'Approve the device before granting it access.',
      409,
    );
  }

  // Home Internet requires a paid entitlement — never granted by default.
  if (parsed.data.mode === 'home_internet' && parsed.data.allowed) {
    const admin = createSupabaseAdminClient();
    const { data: sub } = await admin
      .from('gate_subscriptions')
      .select('home_internet_allowed,plan')
      .eq('owner_id', userId)
      .maybeSingle();
    if (!sub?.home_internet_allowed) {
      throw new ApiError(
        'upgrade_required',
        'Home Internet mode is not included in your current plan.',
        402,
      );
    }
  }

  const { data, error } = await supabase
    .from('gate_permissions')
    .upsert(
      {
        network_id: parsed.data.network_id,
        device_id: parsed.data.device_id,
        mode: parsed.data.mode,
        resource: parsed.data.resource,
        allowed: parsed.data.allowed,
        expires_at: parsed.data.expires_at ?? null,
        granted_by: userId,
      },
      { onConflict: 'device_id,mode,resource' },
    )
    .select()
    .single();

  if (error) throw new ApiError('permission_failed', error.message, 400);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: parsed.data.allowed ? 'permission.granted' : 'permission.denied',
    p_owner_id: userId,
    p_network_id: parsed.data.network_id,
    p_device_id: parsed.data.device_id,
    p_severity: parsed.data.allowed ? 'info' : 'warning',
    p_metadata: {
      device: device.name,
      mode: parsed.data.mode,
      resource: parsed.data.resource,
    },
  });

  return ok(data, 201);
});
