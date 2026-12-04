import { fail, handler, ok } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { authenticateAgent } from '@/lib/agent-auth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/agent/tunnel — the gateway's desired state.
 *
 * The agent asks; the server answers with exactly what this gateway is
 * authorised to program, derived from database state the owner controls. The
 * agent does not decide who gets access, and it never receives a private key
 * belonging to anyone else — peers are identified by their public key only.
 *
 * What is deliberately absent:
 *   - device private keys (they never leave the device)
 *   - any peer whose device is not approved, or that has no allow rule
 *   - a guessed LAN: the address the peer may reach comes from
 *     gate_networks.lan_subnet, which the *agent* reported after inspecting the
 *     host. If nobody reported it, the server says so instead of inventing one.
 *
 * Honesty contract: this endpoint describes intent. It never claims a tunnel is
 * up; only `POST /api/v1/agent/tunnel/report` may do that, and only from real
 * kernel counters.
 */
export const GET = handler(async (req: Request) => {
  const url = new URL(req.url);
  const auth = await authenticateAgent(
    req,
    {
      nonce: url.searchParams.get('nonce') ?? undefined,
      timestamp: url.searchParams.get('timestamp') ?? undefined,
    },
    { requireNonce: true },
  );
  if ('error' in auth) return auth.error;
  const { identity } = auth;

  if (identity.status === 'revoked') {
    return fail('gateway_revoked', 'This gateway has been revoked.', 403);
  }
  if (identity.status !== 'approved' && identity.status !== 'online' && identity.status !== 'offline' && identity.status !== 'degraded') {
    return fail('awaiting_approval', 'This gateway is not approved yet.', 403);
  }

  const admin = createSupabaseAdminClient();

  const [{ data: gateway }, { data: network }] = await Promise.all([
    admin
      .from('gate_gateways')
      .select('id,wg_public_key,wg_interface_address,wg_listen_port,lan_interface')
      .eq('id', identity.gatewayId)
      .maybeSingle(),
    admin
      .from('gate_networks')
      .select('id,lan_subnet')
      .eq('id', identity.networkId)
      .maybeSingle(),
  ]);

  if (!gateway) return fail('not_found', 'Gateway not found.', 404);

  const { data: peers } = await admin
    .from('gate_tunnel_peers')
    .select('id,device_id,device_public_key,assigned_ip,allowed_ips,state,device:gate_devices(name,status)')
    .eq('gateway_id', identity.gatewayId)
    .neq('state', 'revoked');

  // Never hand out a peer for a device that is no longer approved. Belt and
  // braces: the trigger blocks creating one, this blocks an old row surviving a
  // later suspension.
  const live = (peers ?? []).filter((p) => {
    const d = (p as { device?: { status?: string } }).device;
    return !d || d.status === 'approved';
  });

  const lanSubnet = (network?.lan_subnet as string | null) ?? null;

  return ok({
    gateway: {
      id: identity.gatewayId,
      // 100.64.0.1/32: fixed for the gateway, in the CGNAT range so it cannot
      // collide with a home LAN.
      address: gateway.wg_interface_address ?? '100.64.0.1/32',
      listen_port: gateway.wg_listen_port ?? 51820,
      lan_interface: gateway.lan_interface ?? null,
      public_key: gateway.wg_public_key ?? null,
    },
    peers: live.map((p) => {
      const assigned = String(p.assigned_ip ?? '');
      return {
        peer_id: p.id,
        device_id: p.device_id,
        device_public_key: p.device_public_key,
        assigned_ip: p.assigned_ip,
        /**
         * Two different lists, and confusing them silently breaks the tunnel.
         *
         * gateway_allowed_ips is what the GATEWAY uses: it must be the device's
         * own tunnel address, because that is how the kernel decides which
         * peer a returning packet belongs to. Give it the LAN range here and
         * every packet from the device is dropped as "not from any peer" — a
         * handshake that never completes, with no error anywhere.
         *
         * allowed_ips is what the DEVICE uses: the ranges it may reach
         * (the home LAN), which goes into the device's config.
         */
        gateway_allowed_ips: assigned.includes('/') ? [assigned] : [`${assigned}/32`],
        allowed_ips: (p.allowed_ips as string[] | null) ?? (lanSubnet ? [lanSubnet] : []),
        state: p.state,
      };
    }),
    // Stated explicitly so the agent can tell the operator what is missing
    // instead of silently building a tunnel to nowhere.
    lan_subnet: lanSubnet,
    ready: Boolean(gateway.wg_public_key),
    required_actions: [
      !gateway.wg_public_key ? 'report_gateway_public_key' : null,
      !lanSubnet ? 'report_lan_subnet' : null,
    ].filter(Boolean),
  });
});
