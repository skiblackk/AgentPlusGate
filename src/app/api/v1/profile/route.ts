import { z } from 'zod';
import { ApiError, handler, ok, requireUser } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

const PatchProfile = z
  .object({
    full_name: z.string().trim().min(1).max(120).optional(),
    country: z.string().trim().max(64).nullable().optional(),
    timezone: z.string().trim().max(64).optional(),
    marketing_opt_in: z.boolean().optional(),
    onboarding_completed: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export const GET = handler(async () => {
  const { supabase, userId } = await requireUser();
  const { data, error } = await supabase
    .from('gate_profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new ApiError('query_failed', error.message, 500);
  return ok(data);
});

export const PATCH = handler(async (req: Request) => {
  const { supabase, userId, email } = await requireUser();
  const parsed = PatchProfile.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiError('validation_failed', parsed.error.issues[0]?.message ?? 'Invalid body', 422);
  }

  const { data, error } = await supabase
    .from('gate_profiles')
    .update(parsed.data)
    .eq('id', userId)
    .select()
    .maybeSingle();
  if (error) throw new ApiError('update_failed', error.message, 400);

  await createSupabaseAdminClient().rpc('gate_log_activity', {
    p_action: 'profile.updated',
    p_owner_id: userId,
    p_metadata: { fields: Object.keys(parsed.data), email },
  });

  return ok(data);
});
