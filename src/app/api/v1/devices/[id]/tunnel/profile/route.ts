import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { z } from 'zod';
import { ApiError, handler, rateLimit, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { buildClientConfig, profileFilename, validateEndpoint } from '@/lib/wireguard-config';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/devices/:id/tunnel/profile
 *
 * Turns a provisioned peer into something a phone can actually import: a
 * standard WireGuard configuration, and a QR code for the official apps.
 *
 * Why this exists: the native clients (Tauri desktop, Flutter mobile) are
 * Phase 5-6. This endpoint is what lets a real person reach their home network
 * today, using software they already trust, over the identical tunnel.
 *
 * Body:
 *   { private_key: "<device private key>", format: "config" | "qr", dns?: [...] }
 *
 * The private key travels once, in the request body, over TLS, and is used only
 * to render the response. It is never written to the database, never logged,
 * and is not recoverable afterwards — the device is the only place it exists.
 */
const Body = z.object({
  private_key: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9+/]{42}[A-Za-z0-9+/=]{2}$/, 'that is not a WireGuard private key'),
  format: z.enum(['config', 'qr']).default('config'),
  dns: z.array(z.string().max(64)).max(4).optional(),
});

export const POST = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { supabase } = await requireUser();
  await rateLimit('device:tunnel_profile', id, 30, 60);

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiError(
      'validation_failed',
      parsed.error.issues[0]?.message ?? 'A device private key is required.',
      422,
    );
  }

  // Provision is idempotent and re-checks approval + allow rule in the database,
  // so this call is also the gate: a device cannot get a config it is not
  // entitled to by calling this endpoint directly.
  const { data: provision, error } = await supabase.rpc('gate_provision_device_tunnel', {
    p_device_id: id,
  });

  if (error) {
    const msg = (error.message ?? '').toLowerCase();
    if (msg.includes('not approved')) {
      throw new ApiError(
        'device_not_approved',
        'Approve this device in the dashboard before connecting.',
        403,
      );
    }
    if (msg.includes('no approved gateway')) {
      throw new ApiError('no_gateway', 'There is no approved gateway on this network yet.', 409);
    }
    if (msg.includes('has not reported its key') || msg.includes('agent first')) {
      throw new ApiError(
        'gateway_not_ready',
        'Your gateway agent has not reported its key yet. Start it and try again.',
        409,
      );
    }
    if (msg.includes('no such device')) {
      throw new ApiError('not_found', 'No such device on your account.', 404);
    }
    throw new ApiError('provision_failed', 'That device could not be provisioned.', 400);
  }

  const p = provision as {
    device_name: string;
    assigned_ip: string;
    allowed_ips: string[];
    gateway: { public_key: string; endpoint: string | null; listen_port: number };
    network: { name: string };
    ready: boolean;
  };

  const endpoint = validateEndpoint(
    p.gateway.endpoint ??
      (p.gateway.listen_port ? null : null),
  );

  // Never hand back a config that cannot connect. Saying why is the useful
  // answer; a placeholder endpoint would fail silently on the phone.
  if (!endpoint) {
    throw new ApiError(
      'endpoint_unknown',
      'Your gateway has not reported a public address yet, so a phone cannot reach it. ' +
        'Check that the agent is running and that the machine is reachable from the internet.',
      409,
    );
  }

  const config = buildClientConfig({
    privateKey: parsed.data.private_key,
    address: p.assigned_ip.includes('/') ? p.assigned_ip : `${p.assigned_ip}/32`,
    gatewayPublicKey: p.gateway.public_key,
    endpoint,
    allowedIps: p.allowed_ips?.length ? p.allowed_ips : ['100.64.0.1/32'],
    dns: parsed.data.dns,
  });

  if (parsed.data.format === 'qr') {
    // Server-rendered SVG: no client JavaScript, and it scales cleanly on a phone.
    const svg = await QRCode.toString(config, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 512,
    });
    return NextResponse.json(
      {
        ok: true,
        data: {
          format: 'qr',
          svg,
          // The config itself is returned too, because a QR cannot be copied
          // off a screen if the camera will not cooperate.
          config,
          filename: profileFilename(p.network?.name ?? 'agentplus-gate'),
          endpoint,
          assigned_ip: p.assigned_ip,
          allowed_ips: p.allowed_ips,
        },
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const filename = profileFilename(p.network?.name ?? 'agentplus-gate');
  return new NextResponse(config, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${filename}"`,
      // A file containing a private key must never be cached anywhere.
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    },
  });
});
