import { z } from 'zod';
import { ApiError, handler, ok, rateLimit, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  const { supabase } = await requireUser();
  const { data, error } = await supabase
    .from('gate_connections')
    .select('*')
    .order('started_at', { ascending: false })
    .limit(200);
  if (error) throw new ApiError('query_failed', error.message, 500);
  return ok(data ?? []);
});

const RequestConnection = z.object({
  network_id: z.string().uuid(),
  gateway_id: z.string().uuid(),
  device_id: z.string().uuid(),
  mode: z.enum(['private_network', 'home_internet']),
  /** Required for home_internet: the UI must show the consent text first. */
  consent: z.boolean().optional(),
  client_public_key: z.string().trim().min(20).max(120).optional(),
});

/**
 * POST /api/v1/connections
 *
 * Creates a *pending* connection request. It does not, and cannot, claim a
 * tunnel is up: the row starts in `requested` and only the Phase 2 gateway
 * agent may move it to `authenticating` / `active` after a real WireGuard peer
 * handshake. Every precondition is re-checked by the database trigger
 * (gate_connections_validate): device approval, per-mode permission, consent.
 */
export const POST = handler(async (req: Request) => {
  const { userId, supabase } = await requireUser();
  await rateLimit('connections:create', userId, 30, 60);

  const parsed = RequestConnection.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiError('validation_failed', parsed.error.issues[0]?.message ?? 'Invalid body', 422);
  }
  const { network_id, gateway_id, device_id, mode } = parsed.data;

  if (mode === 'home_internet' && parsed.data.consent !== true) {
    throw new ApiError(
      'consent_required',
      'Home Internet mode needs your explicit consent before it can start.',
      422,
    );
  }

  const admin = createSupabaseAdminClient();

  // Ownership + state checks (explicit, not implied by RLS alone).
  const [{ data: gateway }, { data: device }, { data: sub }] = await Promise.all([
    supabase.from('gate_gateways').select('id,status,network_id').eq('id', gateway_id).maybeSingle(),
    supabase.from('gate_devices').select('id,status,network_id').eq('id', device_id).maybeSingle(),
    admin
      .from('gate_subscriptions')
      .select('home_internet_allowed')
      .eq('owner_id', userId)
      .maybeSingle(),
  ]);

  if (!gateway) throw new ApiError('not_found', 'Gateway not found.', 404);
  if (!device) throw new ApiError('not_found', 'Device not found.', 404);
  if (gateway.network_id !== network_id || device.network_id !== network_id) {
    throw new ApiError('network_mismatch', 'Gateway and device must belong to that network.', 422);
  }
  if (gateway.status === 'revoked') {
    throw new ApiError('gateway_revoked', 'That gateway has been revoked.', 409);
  }
  if (device.status !== 'approved') {
    throw new ApiError('device_not_approved', 'Approve this device before connecting.', 403);
  }
  if (mode === 'home_internet' && !sub?.home_internet_allowed) {
    throw new ApiError('upgrade_required', 'Home Internet mode is not on your plan.', 402);
  }

  const { data, error } = await supabase
    .from('gate_connections')
    .insert({
      owner_id: userId,
      network_id,
      gateway_id,
      device_id,
      mode,
      state: 'requested',
      consent_granted_at: mode === 'home_internet' ? new Date().toISOString() : null,
      client_public_key: parsed.data.client_public_key ?? null,
    })
    .select()
    .single();

  if (error) throw new ApiError('connection_failed', error.message, 400);

  await admin.rpc('gate_log_activity', {
    p_action: mode === 'home_internet' ? 'connection.requested_home_internet' : 'connection.requested_private',
    p_owner_id: userId,
    p_network_id: network_id,
    p_gateway_id: gateway_id,
    p_device_id: device_id,
    p_severity: 'warning',
    p_metadata: { connection_id: data.id, consent: mode === 'home_internet' },
  });

  return ok(
    {
      connection: data,
      // Honest status contract for the UI.
      tunnel_established: false,
      message:
        'Request queued. The tunnel is not up yet — your gateway agent must confirm the handshake before this becomes active.',
    },
    201,
  );
});
