import { z } from 'zod';
import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import type { Network } from '@/lib/types';

export const dynamic = 'force-dynamic';

const PatchNetwork = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  home_country: z.string().trim().max(64).nullable().optional(),
  home_city: z.string().trim().max(64).nullable().optional(),
  lan_subnet: z.string().trim().nullable().optional(),
  is_active: z.boolean().optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { supabase } = await requireUser();
  const { data, error } = await supabase
    .from('gate_networks')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new ApiError('query_failed', error.message, 500);
  if (!data) throw new ApiError('not_found', 'Network not found.', 404);
  return ok<Network>(data as Network);
});

export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();

  const parsed = PatchNetwork.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiError('validation_failed', 'Please check the highlighted fields.', 422, {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  const { data, error } = await supabase
    .from('gate_networks')
    .update(parsed.data)
    .eq('id', id)
    .select()
    .maybeSingle();

  if (error) throw new ApiError('update_failed', error.message, 400);
  if (!data) throw new ApiError('not_found', 'Network not found.', 404);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: 'network.updated',
    p_owner_id: userId,
    p_network_id: id,
    p_metadata: { fields: Object.keys(parsed.data) },
  });

  return ok<Network>(data as Network);
});

export const DELETE = handler(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { userId, supabase } = await requireUser();

  const { data: existing } = await supabase
    .from('gate_networks')
    .select('name')
    .eq('id', id)
    .maybeSingle();
  if (!existing) throw new ApiError('not_found', 'Network not found.', 404);

  const { error } = await supabase.from('gate_networks').delete().eq('id', id);
  if (error) throw new ApiError('delete_failed', error.message, 400);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: 'network.deleted',
    p_owner_id: userId,
    p_network_id: null,
    p_severity: 'warning',
    p_metadata: { name: existing.name, network_id: id },
  });

  return ok({ deleted: true, id });
});
