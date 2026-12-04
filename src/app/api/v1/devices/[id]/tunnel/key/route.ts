import { z } from 'zod';
import { ApiError, handler, ok, rateLimit, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/devices/:id/tunnel/key — register the public half of a keypair.
 *
 * The client generates its key ON the device and sends only the public half.
 * The private key is never transmitted, never stored server-side, and cannot be
 * recovered by us. That is the whole point of WireGuard, and it is also why a
 * database compromise does not expose users' tunnel traffic.
 *
 * Registering a key does not grant access: the device still has to be approved
 * by its owner, and the database enforces both checks.
 *
 *   Body: { public_key: "<44-char base64>" }
 *   Returns: { device_id, status, approved, next }
 */
const Body = z.object({
  public_key: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9+/]{42}[A-Za-z0-9+/=]{2}$/, 'that is not a WireGuard public key'),
});

export const POST = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { supabase } = await requireUser();
  await rateLimit('device:tunnel_key', id, 20, 60);

  const body = await req.json().catch(() => null);
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(
      'validation_failed',
      parsed.error.issues[0]?.message ?? 'A WireGuard public key is required.',
      422,
    );
  }

  // Called through the user's own session, so auth.uid() inside the function is
  // the caller's id and ownership is checked in the database, not here.
  const { data, error } = await supabase.rpc('gate_register_device_key', {
    p_device_id: id,
    p_public_key: parsed.data.public_key,
  });

  if (error) {
    const msg = (error.message ?? '').toLowerCase();
    if (msg.includes('no such device')) {
      throw new ApiError('not_found', 'No such device on your account.', 404);
    }
    if (msg.includes('revoked')) {
      throw new ApiError('device_revoked', 'This device has been revoked.', 403);
    }
    throw new ApiError('key_rejected', 'That key could not be registered.', 422);
  }

  return ok(data);
});
