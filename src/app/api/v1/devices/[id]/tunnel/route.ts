import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/devices/:id/tunnel — the device's own view.
 * Says whether it is approved, whether a key is set, and why it cannot connect
 * yet, rather than returning a config that will silently fail.
 */
export const GET = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { supabase } = await requireUser();

  const { data: device, error } = await supabase
    .from('gate_devices')
    .select('id,name,status,platform,tunnel_public_key,tunnel_key_set_at,network_id')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new ApiError('query_failed', error.message, 500);
  if (!device) throw new ApiError('not_found', 'No such device on your account.', 404);

  const admin = createSupabaseAdminClient();
  const [{ data: peer }, { data: gateway }, { data: network }] = await Promise.all([
    admin
      .from('gate_tunnel_peers')
      .select('id,assigned_ip,allowed_ips,state,last_handshake_at,transfer_rx,transfer_tx')
      .eq('device_id', id)
      .maybeSingle(),
    admin
      .from('gate_gateways')
      .select('id,name,status,wg_public_key,wg_endpoint,wg_listen_port,last_seen_at')
      .eq('network_id', device.network_id)
      .in('status', ['approved', 'online', 'offline', 'degraded'])
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    admin.from('gate_networks').select('id,name,lan_subnet').eq('id', device.network_id).maybeSingle(),
  ]);

  const blockers: string[] = [];
  if (device.status !== 'approved') blockers.push('device_not_approved');
  if (!device.tunnel_public_key) blockers.push('no_tunnel_key');
  if (!gateway) blockers.push('no_approved_gateway');
  else if (!gateway.wg_public_key) blockers.push('gateway_has_no_key');
  else if (!gateway.wg_endpoint) blockers.push('gateway_endpoint_unknown');

  return ok({
    device,
    peer: peer ?? null,
    gateway: gateway ?? null,
    network: network ?? null,
    blockers,
    ready: blockers.length === 0,
  });
});
