import { z } from 'zod';
import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/gateways
 * Returns gateways with a *derived* liveness field. The database never stores
 * a "pretend online" value: `status` is agent-reported and `live` is computed
 * from the heartbeat age, so a gateway that stops reporting shows as stale.
 */
export const GET = handler(async (req: Request) => {
  const { supabase } = await requireUser();
  const networkId = new URL(req.url).searchParams.get('networkId');

  let query = supabase
    .from('gate_gateways')
    .select(
      'id,network_id,owner_id,name,hardware_id,identity_public_key,wg_public_key,agent_version,os_name,os_version,status,last_seen_at,heartbeat_interval_sec,health,approved_at,revoked_at,created_at',
    )
    .order('created_at', { ascending: true });

  if (networkId) query = query.eq('network_id', networkId);

  const { data, error } = await query;
  if (error) throw new ApiError('query_failed', error.message, 500);

  const now = Date.now();
  const enriched = (data ?? []).map((g) => {
    const ageMs = g.last_seen_at ? now - new Date(g.last_seen_at).getTime() : null;
    const fresh = ageMs !== null && ageMs < 120_000;
    return {
      ...g,
      heartbeat_age_seconds: ageMs === null ? null : Math.round(ageMs / 1000),
      live: g.status === 'online' && fresh,
      stale: (g.status === 'online' || g.status === 'degraded') && !fresh,
    };
  });

  return ok(enriched);
});

const RegisterGateway = z.object({
  network_id: z.string().uuid(),
  name: z.string().trim().min(2).max(80),
});

/**
 * POST /api/v1/gateways
 * Creates a *pending* gateway record from a dashboard-side reservation.
 * Status is fixed to pending_approval: a dashboard session can never create an
 * online gateway. Actual enrolment (keys, heartbeats) is Phase 2 and must come
 * through the authenticated agent endpoint.
 */
export const POST = handler(async (req: Request) => {
  const { userId, supabase } = await requireUser();
  const parsed = RegisterGateway.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiError('validation_failed', 'Please check the highlighted fields.', 422, {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  // Ownership proof before any write.
  const { data: network } = await supabase
    .from('gate_networks')
    .select('id')
    .eq('id', parsed.data.network_id)
    .maybeSingle();
  if (!network) throw new ApiError('not_found', 'Network not found.', 404);

  // Gateway rows are deliberately NOT insertable by the anon/authenticated DB
  // roles (no INSERT policy exists). Reservation therefore runs through the
  // service client after the ownership proof above, and the status is pinned
  // here so a request body can never choose it.
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from('gate_gateways')
    .insert({
      network_id: parsed.data.network_id,
      owner_id: userId,
      name: parsed.data.name,
      // Placeholders until the agent enrols and presents its real public key.
      hardware_id: `reserved-${crypto.randomUUID()}`,
      identity_public_key: `pending-${crypto.randomUUID()}`,
      status: 'pending_approval',
    })
    .select()
    .single();

  if (error) throw new ApiError('create_failed', error.message, 400);

  await admin.rpc('gate_log_activity', {
    p_action: 'gateway.reserved',
    p_owner_id: userId,
    p_network_id: parsed.data.network_id,
    p_gateway_id: data.id,
    p_metadata: { name: parsed.data.name },
  });

  return ok(data, 201);
});
