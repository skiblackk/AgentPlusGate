import { fail, handler, ok } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { authenticateAgent } from '@/lib/agent-auth';
import { gatewayLiveness } from '@/lib/gateway-liveness';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/agent/config
 *
 * Lets an authenticated agent learn what it is allowed to do, rather than
 * hard-coding policy in the binary. Everything returned here is derived from
 * database state the owner controls.
 *
 * The response deliberately contains no keys and no peer configuration:
 * WireGuard peer provisioning is Phase 3 work and will be delivered over a
 * separate, explicitly-versioned endpoint.
 */
export const GET = handler(async (req: Request) => {
  const url = new URL(req.url);
  const auth = await authenticateAgent(
    req,
    {
      nonce: url.searchParams.get('nonce') ?? undefined,
      timestamp: url.searchParams.get('timestamp') ?? undefined,
    },
    // GET carries freshness in query params; keep the same replay defence.
    { requireNonce: true },
  );
  if ('error' in auth) return auth.error;
  const { identity } = auth;

  if (identity.status === 'revoked') {
    return fail('gateway_revoked', 'This gateway has been revoked.', 403);
  }

  const admin = createSupabaseAdminClient();
  const { data: network } = await admin
    .from('gate_networks')
    .select('id,name,mode_default,home_internet_enabled')
    .eq('id', identity.networkId)
    .maybeSingle();

  const { count: deviceCount } = await admin
    .from('gate_devices')
    .select('id', { count: 'exact', head: true })
    .eq('network_id', identity.networkId)
    .eq('status', 'approved');

  const { data: gateway } = await admin
    .from('gate_gateways')
    .select('id,status,last_seen_at,heartbeat_interval_sec,wg_public_key,wg_interface_address')
    .eq('id', identity.gatewayId)
    .maybeSingle();

  return ok({
    gateway: {
      id: identity.gatewayId,
      status: gateway?.status ?? identity.status,
      liveness: gateway
        ? gatewayLiveness({
            status: gateway.status,
            last_seen_at: gateway.last_seen_at,
            heartbeat_interval_sec: gateway.heartbeat_interval_sec,
          })
        : 'unknown',
      heartbeat_interval_sec: identity.heartbeatIntervalSec,
      wg_public_key: gateway?.wg_public_key ?? null,
      wg_interface_address: gateway?.wg_interface_address ?? null,
    },
    network: network
      ? {
          id: network.id,
          name: network.name,
          default_mode: network.mode_default,
          home_internet_enabled: network.home_internet_enabled,
        }
      : null,
    policy: {
      approved_device_count: deviceCount ?? 0,
      // Phase 3 will flip this once the WireGuard coordinator exists.
      peer_provisioning_available: false,
    },
    server_time: new Date().toISOString(),
  });
});
