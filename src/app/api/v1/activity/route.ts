import { ApiError, handler, ok, requireUser } from '@/lib/api';

export const dynamic = 'force-dynamic';

/** GET /api/v1/activity — paginated, owner-scoped audit trail. */
export const GET = handler(async (req: Request) => {
  const { supabase } = await requireUser();
  const url = new URL(req.url);
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 50) || 50, 200);
  const offset = Math.max(Number(url.searchParams.get('offset') ?? 0) || 0, 0);
  const severity = url.searchParams.get('severity');
  const action = url.searchParams.get('action');

  let query = supabase
    .from('gate_activity_logs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (severity && ['info', 'warning', 'critical'].includes(severity)) {
    query = query.eq('severity', severity);
  }
  if (action) query = query.ilike('action', `${action}%`);

  const { data, error, count } = await query;
  if (error) throw new ApiError('query_failed', error.message, 500);

  return ok({ items: data ?? [], total: count ?? 0, limit, offset });
});
