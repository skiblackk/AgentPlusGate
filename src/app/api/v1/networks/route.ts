import { z } from 'zod';
import { ApiError, handler, ok, rateLimit, requireUser, requestId } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import type { Network } from '@/lib/types';

export const dynamic = 'force-dynamic';

const CreateNetwork = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  description: z.string().trim().max(500).optional().or(z.literal('')),
  home_country: z.string().trim().max(64).optional().or(z.literal('')),
  home_city: z.string().trim().max(64).optional().or(z.literal('')),
  lan_subnet: z
    .string()
    .trim()
    .regex(/^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/, 'Use CIDR notation, e.g. 192.168.1.0/24')
    .optional()
    .or(z.literal('')),
});

/** GET /api/v1/networks — the signed-in user's networks. */
export const GET = handler(async () => {
  const { supabase } = await requireUser();
  const { data, error } = await supabase
    .from('gate_networks')
    .select(
      'id,owner_id,name,description,home_country,home_city,lan_subnet,is_active,created_at,updated_at',
    )
    .order('created_at', { ascending: true });

  if (error) throw new ApiError('query_failed', error.message, 500);
  return ok<Network[]>(data ?? []);
});

/**
 * POST /api/v1/networks — create a network.
 * Enforces the subscription's max_networks limit server-side.
 */
export const POST = handler(async (req: Request) => {
  const { userId, supabase } = await requireUser();
  await rateLimit('networks:create', userId, 10, 60);

  const body = await req.json().catch(() => null);
  const parsed = CreateNetwork.safeParse(body);
  if (!parsed.success) {
    throw new ApiError('validation_failed', 'Please check the highlighted fields.', 422, {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  const admin = createSupabaseAdminClient();
  const { data: sub } = await admin
    .from('gate_subscriptions')
    .select('max_networks')
    .eq('owner_id', userId)
    .maybeSingle();

  const { count } = await admin
    .from('gate_networks')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', userId);

  if (sub?.max_networks != null && (count ?? 0) >= sub.max_networks) {
    throw new ApiError(
      'plan_limit_reached',
      `Your plan allows ${sub.max_networks} network${sub.max_networks === 1 ? '' : 's'}. Upgrade to add more.`,
      402,
    );
  }

  const { data, error } = await supabase
    .from('gate_networks')
    .insert({
      owner_id: userId, // never taken from the request body
      name: parsed.data.name,
      description: parsed.data.description || null,
      home_country: parsed.data.home_country || null,
      home_city: parsed.data.home_city || null,
      lan_subnet: parsed.data.lan_subnet || null,
    })
    .select()
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new ApiError('duplicate_name', 'You already have a network with that name.', 409);
    }
    throw new ApiError('create_failed', error.message, 400);
  }

  await admin.rpc('gate_log_activity', {
    p_action: 'network.created',
    p_owner_id: userId,
    p_network_id: (data as Network).id,
    p_metadata: { name: (data as Network).name, request_id: requestId() },
  });

  return ok<Network>(data as Network, 201);
});
