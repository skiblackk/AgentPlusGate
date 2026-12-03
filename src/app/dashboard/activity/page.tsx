import { createSupabaseServerClient } from '@/lib/supabase/server';
import { Card, EmptyState, PageHeader } from '@/components/dashboard/ui';
import { ActivityFilters } from '@/components/dashboard/activity-filters';
import { Activity } from 'lucide-react';
import { relativeTime } from '@/lib/cn';

export const metadata = { title: 'Activity History' };
export const dynamic = 'force-dynamic';

export default async function ActivityPage(props: {
  searchParams: Promise<{ severity?: string; action?: string; page?: string }>;
}) {
  const params = await props.searchParams;
  const supabase = await createSupabaseServerClient();
  const page = Math.max(1, Number(params.page ?? 1) || 1);
  const perPage = 40;

  let query = supabase
    .from('gate_activity_logs')
    .select('id,action,severity,actor_type,metadata,network_id,gateway_id,device_id,created_at', {
      count: 'exact',
    })
    .order('created_at', { ascending: false })
    .range((page - 1) * perPage, page * perPage - 1);

  if (params.severity && ['info', 'warning', 'critical'].includes(params.severity)) {
    query = query.eq('severity', params.severity);
  }
  if (params.action) query = query.ilike('action', `${params.action}%`);

  const { data, count } = await query;
  const logs = data ?? [];
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / perPage));

  return (
    <>
      <PageHeader
        eyebrow="Audit"
        title="Activity History"
        description="Append-only record of everything that happened on your account. Entries cannot be edited or deleted from the application."
      />

      <div className="mb-4">
        <ActivityFilters severity={params.severity ?? ''} action={params.action ?? ''} total={total} />
      </div>

      {logs.length === 0 ? (
        <EmptyState
          icon={<Activity className="h-6 w-6 text-slate-500" />}
          title="No activity recorded"
          body="Network changes, approvals, permission grants, revocations and connection requests all appear here."
        />
      ) : (
        <Card padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3 font-medium">When</th>
                  <th className="px-5 py-3 font-medium">Action</th>
                  <th className="px-5 py-3 font-medium">Actor</th>
                  <th className="px-5 py-3 font-medium">Severity</th>
                  <th className="px-5 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id} className="table-row align-top">
                    <td className="whitespace-nowrap px-5 py-3 text-[12px] text-slate-400">
                      {relativeTime(log.created_at)}
                    </td>
                    <td className="px-5 py-3 font-mono text-[12px] text-slate-200">{log.action}</td>
                    <td className="px-5 py-3 text-[12px] text-slate-400">{log.actor_type}</td>
                    <td className="px-5 py-3">
                      <span
                        className={
                          log.severity === 'critical'
                            ? 'chip-danger'
                            : log.severity === 'warning'
                              ? 'chip-pending'
                              : 'chip-offline'
                        }
                      >
                        {log.severity}
                      </span>
                    </td>
                    <td className="max-w-[22rem] px-5 py-3">
                      <code className="block truncate font-mono text-[11px] text-slate-500">
                        {JSON.stringify(log.metadata)}
                      </code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pages > 1 && (
            <div className="flex items-center justify-between border-t border-white/[0.06] px-5 py-3 text-xs text-slate-500">
              <span>Page {page} of {pages} · {total} events</span>
              <div className="flex gap-2">
                {page > 1 && (
                  <a className="btn-ghost text-xs" href={`?${new URLSearchParams({ ...params, page: String(page - 1) } as Record<string, string>)}`}>
                    Previous
                  </a>
                )}
                {page < pages && (
                  <a className="btn-ghost text-xs" href={`?${new URLSearchParams({ ...params, page: String(page + 1) } as Record<string, string>)}`}>
                    Next
                  </a>
                )}
              </div>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
