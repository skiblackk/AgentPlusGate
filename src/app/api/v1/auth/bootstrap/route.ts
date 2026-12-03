import { ApiError, handler, ok, requireUser } from '@/lib/api';
import type { DashboardSummary } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/auth/bootstrap
 * One round-trip payload the dashboard shell needs: identity, profile,
 * subscription and real aggregates. Everything is read with the user's own
 * JWT so RLS applies; the summary comes from the SQL aggregate function.
 */
export const GET = handler(async () => {
  const { supabase, userId, email } = await requireUser();

  const [profile, subscription, summary] = await Promise.all([
    supabase.from('gate_profiles').select('*').eq('id', userId).maybeSingle(),
    supabase.from('gate_subscriptions').select('*').eq('owner_id', userId).maybeSingle(),
    supabase.rpc('gate_dashboard_summary'),
  ]);

  if (profile.error) throw new ApiError('profile_failed', profile.error.message, 500);
  if (summary.error) throw new ApiError('summary_failed', summary.error.message, 500);

  return ok({
    user: { id: userId, email },
    profile: profile.data,
    subscription: subscription.data,
    summary: (summary.data ?? null) as DashboardSummary | null,
  });
});
