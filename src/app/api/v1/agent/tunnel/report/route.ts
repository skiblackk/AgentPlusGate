import { z } from 'zod';
import { fail, handler, ok } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { authenticateAgent } from '@/lib/agent-auth';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/agent/tunnel/report — the gateway tells the truth.
 *
 * This is the ONLY endpoint that may move a connection to `active`, and it does
 * so only from values the kernel produced: a handshake timestamp and byte
 * counters read out of `wg show dump`. An agent that has merely *configured* a
 * peer reports a zero handshake, and the connection stays `requested`.
 *
 * It also reports the facts only the host can know:
 *   - its own PublicKey (so a device can dial it)
 *   - the LAN subnet it actually found (so the server stops guessing)
 *   - whether the interface is genuinely up right now
 *
 * Every claim here is re-verified against the database before it is trusted:
 * the gateway must own the network, and a peer key must belong to a device on
 * that network.
 */

const Body = z.object({
  nonce: z.string().min(8).max(128),
  timestamp: z.string().min(10).max(64),
  gateway_id: z.string().uuid().optional(),

  interface_up: z.boolean(),
  listen_port: z.number().int().min(1024).max(65535).optional(),
  public_key: z
    .string()
    .regex(/^[A-Za-z0-9+/]{42}[A-Za-z0-9+/=]{2}$/)
    .optional(),
  endpoint: z.string().max(255).optional(),
  lan_interface: z.string().max(32).optional(),
  lan_subnet: z.string().max(64).optional(),

  peers: z
    .array(
      z.object({
        device_public_key: z.string().regex(/^[A-Za-z0-9+/]{42}[A-Za-z0-9+/=]{2}$/),
        // Empty string means "never connected"; the agent sends "" rather than
        // a fabricated time.
        last_handshake_at: z.string().max(64).optional(),
        transfer_rx: z.number().int().min(0).optional(),
        transfer_tx: z.number().int().min(0).optional(),
      }),
    )
    .max(500)
    .default([]),
});

export const POST = handler(async (req: Request) => {
  const raw = await req.json().catch(() => null);
  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return fail('validation_failed', 'Malformed tunnel report.', 422, {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  const body = parsed.data;

  const auth = await authenticateAgent(
    req,
    { nonce: body.nonce, timestamp: body.timestamp, gateway_id: body.gateway_id },
    { requireNonce: true },
  );
  if ('error' in auth) return auth.error;
  const { identity } = auth;

  if (identity.status === 'revoked') {
    return fail('gateway_revoked', 'This gateway has been revoked.', 403);
  }

  const admin = createSupabaseAdminClient();

  // ---- facts only this host can report ------------------------------------
  const patch: Record<string, unknown> = {};
  if (body.public_key) patch.wg_public_key = body.public_key;
  if (body.listen_port) patch.wg_listen_port = body.listen_port;
  if (body.endpoint !== undefined) patch.wg_endpoint = body.endpoint || null;
  if (body.lan_interface) {
    patch.lan_interface = body.lan_interface;
    patch.lan_detected_at = new Date().toISOString();
  }
  if (Object.keys(patch).length > 0) {
    const { error } = await admin
      .from('gate_gateways')
      .update(patch)
      .eq('id', identity.gatewayId)
      .eq('network_id', identity.networkId);
    if (error) {
      console.error('[agent/tunnel/report] gateway update failed', { message: error.message });
      return fail('report_failed', 'Could not record gateway facts.', 500);
    }
  }

  // The LAN subnet is a property of the network, and it is recorded only if the
  // agent is the owner of that network — which authenticateAgent already proved.
  if (body.lan_subnet) {
    const { error } = await admin
      .from('gate_networks')
      .update({ lan_subnet: body.lan_subnet })
      .eq('id', identity.networkId);
    if (error) {
      console.error('[agent/tunnel/report] lan_subnet update failed', { message: error.message });
      return fail('report_failed', 'Could not record the detected LAN.', 500);
    }
  }

  // ---- per-peer reality ---------------------------------------------------
  if (body.peers.length > 0) {
    const { data: known } = await admin
      .from('gate_tunnel_peers')
      .select('device_public_key')
      .eq('gateway_id', identity.gatewayId);
    const knownKeys = new Set((known ?? []).map((k) => k.device_public_key));

    const reports = body.peers
      .filter((p) => knownKeys.has(p.device_public_key))
      .map((p) => ({
        device_public_key: p.device_public_key,
        last_handshake_at: p.last_handshake_at ?? '',
        transfer_rx: p.transfer_rx ?? 0,
        transfer_tx: p.transfer_tx ?? 0,
        // A peer with a real handshake is provisioned; one without is not
        // promoted, no matter what the agent says it configured.
        state: p.last_handshake_at && p.last_handshake_at !== '' ? 'provisioned' : 'pending',
      }));

    if (reports.length > 0) {
      const { error } = await admin.rpc('gate_report_peer_state', {
        p_gateway_id: identity.gatewayId,
        p_reports: reports,
      });
      if (error) {
        console.error('[agent/tunnel/report] peer state failed', { message: error.message });
        return fail('report_failed', 'Could not record peer state.', 500);
      }
    }
    console.log('[agent/tunnel/report] peers', {
      gateway: identity.gatewayId,
      sent: body.peers.length,
      matched: reports.length,
      with_handshake: reports.filter((r) => r.last_handshake_at !== '').length,
    });
  }

  // ---- connection lifecycle, driven by reality ----------------------------
  //
  // A connection becomes `active` only when its device's peer has a handshake
  // inside the last two minutes. It becomes `degraded` when the interface is
  // down or the handshake is stale. Nothing here trusts a boolean from the
  // agent about "active" — only timestamps.
  const { data: open } = await admin
    .from('gate_connections')
    .select('id,device_id,client_public_key,state')
    .eq('gateway_id', identity.gatewayId)
    .in('state', ['requested', 'authenticating', 'active', 'degraded']);

  const { data: peerRows } = await admin
    .from('gate_tunnel_peers')
    .select('device_id,device_public_key,assigned_ip,last_handshake_at,transfer_rx,transfer_tx')
    .eq('gateway_id', identity.gatewayId)
    .neq('state', 'revoked');

  const byDevice = new Map((peerRows ?? []).map((p) => [p.device_id, p]));
  const now = Date.now();
  const promoted: string[] = [];
  const degraded: string[] = [];

  for (const conn of open ?? []) {
    if (!conn.device_id) continue;
    const peer = byDevice.get(conn.device_id);
    const fresh =
      Boolean(body.interface_up) &&
      Boolean(peer?.last_handshake_at) &&
      now - new Date(peer!.last_handshake_at as string).getTime() < 120_000;

    if (fresh && conn.state !== 'active') {
      await admin
        .from('gate_connections')
        .update({
          state: 'active',
          client_public_key: peer!.device_public_key,
          assigned_ip: peer!.assigned_ip,
          activated_at: new Date().toISOString(),
          bytes_in: Number(peer!.transfer_rx ?? 0),
          bytes_out: Number(peer!.transfer_tx ?? 0),
        })
        .eq('id', conn.id);
      promoted.push(conn.id);
    } else if (!fresh && conn.state === 'active') {
      await admin
        .from('gate_connections')
        .update({
          state: 'degraded',
          bytes_in: Number(peer?.transfer_rx ?? 0),
          bytes_out: Number(peer?.transfer_tx ?? 0),
        })
        .eq('id', conn.id);
      degraded.push(conn.id);
    } else if (conn.state === 'active') {
      // Keep counters current while the tunnel is genuinely live.
      await admin
        .from('gate_connections')
        .update({
          bytes_in: Number(peer?.transfer_rx ?? 0),
          bytes_out: Number(peer?.transfer_tx ?? 0),
        })
        .eq('id', conn.id);
    }
  }

  console.log('[agent/tunnel/report] connections', {
    open: (open ?? []).length,
    peers: (peerRows ?? []).length,
    promoted: promoted.length,
    degraded: degraded.length,
    interface_up: body.interface_up,
  });

  return ok({
    accepted: true,
    peers_recorded: body.peers.length,
    connections_activated: promoted,
    connections_degraded: degraded,
    interface_up: body.interface_up,
  });
});
