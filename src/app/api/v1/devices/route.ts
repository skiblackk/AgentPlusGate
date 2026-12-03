import { z } from 'zod';
import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: Request) => {
  const { supabase } = await requireUser();
  const networkId = new URL(req.url).searchParams.get('networkId');

  let query = supabase
    .from('gate_devices')
    .select(
      'id,owner_id,network_id,name,platform,device_public_key,hardware_fingerprint,os_version,app_version,status,approved_at,last_seen_at,revoked_at,created_at',
    )
    .order('created_at', { ascending: true });

  if (networkId) query = query.eq('network_id', networkId);

  const { data, error } = await query;
  if (error) throw new ApiError('query_failed', error.message, 500);
  return ok(data ?? []);
});

const RegisterDevice = z.object({
  network_id: z.string().uuid(),
  name: z.string().trim().min(2).max(80),
  platform: z.enum(['web', 'windows', 'macos', 'linux', 'android', 'ios']),
  os_version: z.string().trim().max(60).optional(),
  app_version: z.string().trim().max(40).optional(),
  hardware_fingerprint: z.string().trim().min(8).max(200).optional(),
});

/**
 * POST /api/v1/devices
 * Registers a device. It always lands in `pending` — approval is a separate,
 * audited owner action (PATCH status=approved). Plan limits are enforced here.
 */
export const POST = handler(async (req: Request) => {
  const { userId, supabase } = await requireUser();

  const parsed = RegisterDevice.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiError(
      'validation_failed',
      parsed.error.issues[0]?.message ?? 'Invalid device details',
      422,
      { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
    );
  }

  const { data: network } = await supabase
    .from('gate_networks')
    .select('id,name')
    .eq('id', parsed.data.network_id)
    .maybeSingle();
  if (!network) throw new ApiError('not_found', 'Network not found.', 404);

  const admin = createSupabaseAdminClient();
  const { data: sub } = await admin
    .from('gate_subscriptions')
    .select('max_devices')
    .eq('owner_id', userId)
    .maybeSingle();
  const { count } = await admin
    .from('gate_devices')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', userId)
    .neq('status', 'revoked');

  if (sub?.max_devices != null && (count ?? 0) >= sub.max_devices) {
    throw new ApiError(
      'plan_limit_reached',
      `Your plan allows ${sub.max_devices} devices. Revoke an old device or upgrade.`,
      402,
    );
  }

  const { data, error } = await supabase
    .from('gate_devices')
    .insert({
      owner_id: userId,
      network_id: parsed.data.network_id,
      name: parsed.data.name,
      platform: parsed.data.platform,
      os_version: parsed.data.os_version || null,
      app_version: parsed.data.app_version || null,
      hardware_fingerprint: parsed.data.hardware_fingerprint || null,
      status: 'pending',
    })
    .select()
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new ApiError('duplicate_device', 'A device with this fingerprint is already registered.', 409);
    }
    throw new ApiError('create_failed', error.message, 400);
  }

  await admin.rpc('gate_log_activity', {
    p_action: 'device.registered',
    p_owner_id: userId,
    p_network_id: parsed.data.network_id,
    p_device_id: data.id,
    p_metadata: { name: parsed.data.name, platform: parsed.data.platform, status: 'pending' },
  });

  return ok(data, 201);
});
