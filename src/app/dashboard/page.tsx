import Link from 'next/link';
import {
  Activity,
  ArrowUpRight,
  Cable,
  MonitorSmartphone,
  Network,
  Router,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server';
import { Card, GatewayStatusChip, Notice, PageHeader, StatCard } from '@/components/dashboard/ui';
import { formatBytes, gatewayLiveness, modeLabel, relativeTime } from '@/lib/cn';
import type { DashboardSummary } from '@/lib/types';

export const metadata = { title: 'Overview' };
export const dynamic = 'force-dynamic';

export default async function DashboardOverview() {
  const user = await getSessionUser();
  const supabase = await createSupabaseServerClient();
  if (!user) return null;

  const [summaryRes, gatewaysRes, activityRes, connectionsRes, profileRes] = await Promise.all([
    supabase.rpc('gate_dashboard_summary'),
    supabase
      .from('gate_gateways')
      .select('id,name,status,last_seen_at,network_id,health')
      .order('created_at', { ascending: true })
      .limit(4),
    supabase
      .from('gate_activity_logs')
      .select('id,action,severity,created_at,metadata')
      .order('created_at', { ascending: false })
      .limit(6),
    supabase
      .from('gate_connections')
      .select('id,mode,state,started_at,ended_at,bytes_in,bytes_out,relay_used')
      .order('started_at', { ascending: false })
      .limit(3),
    supabase.from('gate_profiles').select('full_name').eq('id', user.id).maybeSingle(),
  ]);

  const s = (summaryRes.data ?? null) as DashboardSummary | null;
  const gateways = gatewaysRes.data ?? [];
  const activity = activityRes.data ?? [];
  const connections = connectionsRes.data ?? [];

  const firstName = (profileRes.data?.full_name ?? user.email ?? '').split(' ')[0];
  const liveGateways = gateways.filter((g) => gatewayLiveness(g) === 'online').length;
  const hasNetworks = (s?.networks.total ?? 0) > 0;

  return (
    <>
      <PageHeader
        eyebrow="Overview"
        title={`Welcome back${firstName ? `, ${firstName}` : ''}`}
        description="Everything below is read live from your account — registered networks, gateway heartbeats, approved devices and real connection records."
        action={
          <Link href="/dashboard/networks" className="btn-primary">
            <Network className="h-4 w-4" /> Manage networks
          </Link>
        }
      />

      {/* Real-data notice when the account is empty */}
      {!hasNetworks && (
        <div className="mb-6">
          <Notice>
            <strong className="font-semibold">Your account is new.</strong> There is nothing to
            display yet because no networks exist. Every figure on this page is computed from your
            own rows — we never seed placeholder statistics.
          </Notice>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Registered networks"
          value={s?.networks.total ?? 0}
          hint={`${s?.networks.active ?? 0} active`}
          icon={<Network className="h-4 w-4" />}
          href="/dashboard/networks"
        />
        <StatCard
          label="Gateways online"
          value={s?.gateways.online ?? 0}
          hint={
            (s?.gateways.pending ?? 0) > 0
              ? `${s?.gateways.pending} awaiting approval`
              : `${s?.gateways.total ?? 0} enrolled in total`
          }
          tone={(s?.gateways.online ?? 0) > 0 ? 'good' : 'default'}
          icon={<Router className="h-4 w-4" />}
          href="/dashboard/gateways"
        />
        <StatCard
          label="Approved devices"
          value={s?.devices.approved ?? 0}
          hint={
            (s?.devices.pending ?? 0) > 0
              ? `${s?.devices.pending} pending your approval`
              : `${s?.devices.total ?? 0} registered`
          }
          tone={(s?.devices.pending ?? 0) > 0 ? 'warn' : 'default'}
          icon={<MonitorSmartphone className="h-4 w-4" />}
          href="/dashboard/devices"
        />
        <StatCard
          label="Active connections"
          value={s?.connections.active ?? 0}
          hint={`${formatBytes(s?.connections.total_bytes ?? 0)} transferred all time`}
          tone={(s?.connections.active ?? 0) > 0 ? 'good' : 'default'}
          icon={<Cable className="h-4 w-4" />}
          href="/dashboard/connections"
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {/* connection health */}
        <Card
          title="Connection health"
          description="Derived from stored state, not from assumptions"
          className="lg:col-span-2"
          action={
            <Link href="/dashboard/gateways" className="text-xs font-medium text-cyan-300 hover:text-cyan-200">
              View gateways
            </Link>
          }
        >
          {gateways.length === 0 ? (
            <div className="py-8 text-center">
              <Router className="mx-auto h-7 w-7 text-slate-600" />
              <p className="mt-3 text-sm text-slate-400">No gateways enrolled yet.</p>
              <Link href="/dashboard/gateways" className="btn-secondary mt-4 text-xs">
                Enrol your first gateway
              </Link>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {gateways.map((g) => {
                const liveness = gatewayLiveness(g);
                return (
                  <li
                    key={g.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.05] bg-navy-950/40 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-200">{g.name}</p>
                      <p className="mt-0.5 text-[11.5px] text-slate-500">
                        Last heartbeat {relativeTime(g.last_seen_at)}
                        {g.health?.cpu_percent != null && ` · CPU ${g.health.cpu_percent}%`}
                      </p>
                    </div>
                    <GatewayStatusChip status={liveness} />
                  </li>
                );
              })}
              {liveGateways === 0 && (
                <li>
                  <Notice tone="warn">
                    No gateway is reporting right now. Live status only comes from real agent
                    heartbeats — the dashboard will not mark a gateway online on its own.
                  </Notice>
                </li>
              )}
            </ul>
          )}
        </Card>

        {/* security posture */}
        <Card title="Security posture" description="Your current access configuration">
          <ul className="space-y-3.5">
            <SecurityRow
              icon={<ShieldCheck className="h-4 w-4" />}
              label="Allowed permissions"
              value={`${s?.permissions.allowed ?? 0} of ${s?.permissions.total ?? 0}`}
              note="Deny-by-default: an allow rule is required per device per mode."
            />
            <SecurityRow
              icon={<MonitorSmartphone className="h-4 w-4" />}
              label="Pending approvals"
              value={String(s?.devices.pending ?? 0)}
              note="Unapproved devices are blocked by a database trigger."
              warn={(s?.devices.pending ?? 0) > 0}
            />
            <SecurityRow
              icon={<TriangleAlert className="h-4 w-4" />}
              label="Stale gateways"
              value={String(s?.gateways.stale ?? 0)}
              note="Marked online but silent for over two minutes."
              warn={(s?.gateways.stale ?? 0) > 0}
            />
            <SecurityRow
              icon={<Activity className="h-4 w-4" />}
              label="Events (7 days)"
              value={String(s?.activity.events_7d ?? 0)}
              note="Every grant, approval and connection request is logged."
            />
          </ul>
          <Link href="/dashboard/security" className="btn-secondary mt-5 w-full text-xs">
            Open Security Centre
          </Link>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Recent activity"
          description="Append-only audit trail"
          action={<Link href="/dashboard/activity" className="text-xs font-medium text-cyan-300 hover:text-cyan-200">All activity</Link>}
        >
          {activity.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No activity recorded yet.</p>
          ) : (
            <ul className="space-y-1">
              {activity.map((a) => (
                <li key={a.id} className="flex items-start gap-3 rounded-lg px-1 py-2.5">
                  <span
                    className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                      a.severity === 'critical'
                        ? 'bg-red-400'
                        : a.severity === 'warning'
                          ? 'bg-amber-400'
                          : 'bg-cyan-400'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-[12px] text-slate-300">{a.action}</p>
                    <p className="text-[11px] text-slate-500">{relativeTime(a.created_at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Recent connections"
          description="State comes from the connection engine"
          action={<Link href="/dashboard/connections" className="text-xs font-medium text-cyan-300 hover:text-cyan-200">All connections</Link>}
        >
          {connections.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No connections have been requested yet.</p>
          ) : (
            <ul className="space-y-2">
              {connections.map((c) => (
                <li key={c.id} className="rounded-xl border border-white/[0.05] bg-navy-950/40 px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-slate-200">{modeLabel(c.mode)}</span>
                    <span
                      className={
                        c.state === 'active' ? 'chip-online'
                          : c.state === 'failed' ? 'chip-danger'
                          : c.state === 'ended' ? 'chip-offline'
                          : 'chip-pending'
                      }
                    >
                      {c.state}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    started {relativeTime(c.started_at)} · {formatBytes(c.bytes_in + c.bytes_out)}
                    {c.relay_used && ' · via relay'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-4">
        <Card padded={false}>
          <div className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-electric-500/25 to-cyan-500/10 ring-1 ring-inset ring-cyan-400/20">
                <Router className="h-4.5 w-4.5 text-cyan-300" />
              </span>
              <div>
                <p className="text-sm font-semibold text-white">Connect a gateway at home</p>
                <p className="mt-0.5 text-[12.5px] text-slate-400">
                  A gateway is the Linux machine on your home network that AgentPlus Gate talks to.
                </p>
              </div>
            </div>
            <Link href="/dashboard/gateways" className="btn-primary shrink-0 text-xs">
              Gateway setup <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </Card>
      </div>
    </>
  );
}

function SecurityRow({
  icon,
  label,
  value,
  note,
  warn,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  note: string;
  warn?: boolean;
}) {
  return (
    <li className="flex items-start gap-3">
      <span className={`mt-0.5 ${warn ? 'text-amber-400' : 'text-cyan-400'}`}>{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[13px] font-medium text-slate-200">{label}</p>
          <p className={`text-[13px] font-semibold tabular-nums ${warn ? 'text-amber-300' : 'text-white'}`}>{value}</p>
        </div>
        <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{note}</p>
      </div>
    </li>
  );
}
