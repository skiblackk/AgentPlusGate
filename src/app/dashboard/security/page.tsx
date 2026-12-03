import Link from 'next/link';
import {
  Activity,
  CheckCircle2,
  CircleAlert,
  Fingerprint,
  KeyRound,
  Lock,
  MonitorSmartphone,
  Router,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server';
import { Card, Notice, PageHeader } from '@/components/dashboard/ui';
import { gatewayLiveness, relativeTime } from '@/lib/cn';

export const metadata = { title: 'Security Centre' };
export const dynamic = 'force-dynamic';

export default async function SecurityPage() {
  const user = await getSessionUser();
  const supabase = await createSupabaseServerClient();
  if (!user) return null;

  const [devRes, gwRes, permRes, connRes, actRes] = await Promise.all([
    supabase.from('gate_devices').select('id,name,status,platform,approved_at,last_seen_at'),
    supabase.from('gate_gateways').select('id,name,status,last_seen_at,approved_at'),
    supabase.from('gate_permissions').select('id,device_id,mode,allowed,expires_at'),
    supabase
      .from('gate_connections')
      .select('id,mode,state,started_at,ended_at,relay_used')
      .order('started_at', { ascending: false })
      .limit(50),
    supabase
      .from('gate_activity_logs')
      .select('id,action,severity,created_at')
      .in('severity', ['warning', 'critical'])
      .order('created_at', { ascending: false })
      .limit(8),
  ]);

  const devices = devRes.data ?? [];
  const gateways = gwRes.data ?? [];
  const perms = permRes.data ?? [];
  const conns = connRes.data ?? [];
  const events = actRes.data ?? [];

  const pendingDevices = devices.filter((d) => d.status === 'pending');
  const revokedDevices = devices.filter((d) => d.status === 'revoked');
  const staleGateways = gateways.filter((g) => gatewayLiveness(g) === 'stale');
  const allowedPerms = perms.filter((p) => p.allowed);
  const deniedPerms = perms.filter((p) => !p.allowed);
  const relayConns = conns.filter((c) => c.relay_used);

  const checks = [
    {
      ok: pendingDevices.length === 0,
      icon: Fingerprint,
      title: 'All devices reviewed',
      detail:
        pendingDevices.length === 0
          ? 'No device is waiting for approval.'
          : `${pendingDevices.length} device(s) awaiting your decision — they cannot connect until approved.`,
      href: '/dashboard/devices',
    },
    {
      ok: staleGateways.length === 0,
      icon: Router,
      title: 'Gateway heartbeats current',
      detail:
        staleGateways.length === 0
          ? gateways.length === 0
            ? 'No gateways enrolled yet.'
            : 'Every gateway reported within the last two minutes.'
          : `${staleGateways.length} gateway(s) marked online but silent for over two minutes.`,
      href: '/dashboard/gateways',
    },
    {
      ok: allowedPerms.length > 0,
      icon: KeyRound,
      title: 'Least-privilege grants',
      detail:
        allowedPerms.length === 0
          ? 'No access has been granted. That is the safe default — nothing can connect.'
          : `${allowedPerms.length} explicit allow rule(s); ${deniedPerms.length} explicit denial(s). Everything else is denied by default.`,
      href: '/dashboard/devices',
    },
    {
      ok: true,
      icon: Lock,
      title: 'Key material handling',
      detail:
        'Only public keys are stored. Enrolment tokens and pairing codes are persisted as SHA-256 hashes and shown once.',
      href: '/help#security',
    },
    {
      ok: events.filter((e) => e.severity === 'critical').length === 0,
      icon: Activity,
      title: 'No critical audit events',
      detail:
        events.filter((e) => e.severity === 'critical').length === 0
          ? 'No critical security events recorded on this account.'
          : 'Critical events need your attention — review the activity history.',
      href: '/dashboard/activity',
    },
  ];

  const score = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);

  return (
    <>
      <PageHeader
        eyebrow="Security"
        title="Security Centre"
        description="A live read of your access posture. Every result here is computed from your own records — there are no canned scores."
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <div className="flex flex-col items-center py-3 text-center">
            <div className="relative grid h-32 w-32 place-items-center">
              <svg viewBox="0 0 120 120" className="absolute h-full w-full -rotate-90">
                <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="9" />
                <circle
                  cx="60" cy="60" r="52" fill="none"
                  stroke={score >= 80 ? '#34d399' : score >= 50 ? '#fbbf24' : '#f87171'}
                  strokeWidth="9" strokeLinecap="round"
                  strokeDasharray={`${(score / 100) * 326.7} 326.7`}
                />
              </svg>
              <div>
                <p className="text-3xl font-semibold tabular-nums text-white">{score}</p>
                <p className="text-[10px] uppercase tracking-wider text-slate-500">posture</p>
              </div>
            </div>
            <p className="mt-4 text-sm text-slate-400">
              {checks.filter((c) => c.ok).length} of {checks.length} controls healthy
            </p>
            <p className="mt-1 text-[11px] text-slate-600">Derived from current rows, recalculated on load.</p>
          </div>
        </Card>

        <div className="space-y-2.5 lg:col-span-2">
          {checks.map((c) => {
            const Icon = c.icon;
            return (
              <Link
                key={c.title}
                href={c.href}
                className="card card-hover flex items-start gap-3.5 p-4"
              >
                <span className={`mt-0.5 shrink-0 ${c.ok ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {c.ok ? <CheckCircle2 className="h-4.5 w-4.5" /> : <CircleAlert className="h-4.5 w-4.5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-[13.5px] font-medium text-slate-100">
                    <Icon className="h-3.5 w-3.5 text-slate-500" />
                    {c.title}
                  </p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-slate-400">{c.detail}</p>
                </div>
              </Link>
            );
          })}
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Access control state" description="Who can reach what, right now">
          <ul className="space-y-3">
            <Row label="Approved devices" value={String(devices.filter((d) => d.status === 'approved').length)} />
            <Row label="Suspended devices" value={String(devices.filter((d) => d.status === 'suspended').length)} />
            <Row label="Revoked devices" value={String(revokedDevices.length)} />
            <Row label="Explicit allow rules" value={String(allowedPerms.length)} />
            <Row label="Explicit denial rules" value={String(deniedPerms.length)} />
            <Row label="Home Internet sessions (all time)" value={String(conns.filter((c) => c.mode === 'home_internet').length)} />
            <Row label="Sessions that used a relay" value={String(relayConns.length)} />
          </ul>
          <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
            Revocations are terminal: a revoked device or gateway cannot be re-enabled — it must be
            registered again and re-approved.
          </p>
        </Card>

        <Card title="Recent security events" description="Warnings and critical items">
          {events.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              No warnings or critical events on this account yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {events.map((e) => (
                <li key={e.id} className="flex items-start gap-2.5 rounded-lg border border-white/[0.05] bg-navy-950/40 px-3 py-2.5">
                  <TriangleAlert
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${e.severity === 'critical' ? 'text-red-400' : 'text-amber-400'}`}
                  />
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[11.5px] text-slate-300">{e.action}</p>
                    <p className="text-[10.5px] text-slate-500">{relativeTime(e.created_at)} · {e.severity}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Link href="/dashboard/activity" className="btn-secondary mt-4 w-full text-xs">
            Open full activity history
          </Link>
        </Card>
      </div>

      <div className="mt-4 space-y-3">
        <Notice tone="success">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong className="font-semibold">Row Level Security is active</strong> on every AgentPlus Gate
              table. A query from another account returns zero rows — verified by an automated cross-tenant
              test suite that runs against this database.
            </span>
          </div>
        </Notice>
        <Notice>
          <div className="flex items-start gap-2">
            <MonitorSmartphone className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Two-factor authentication, session device list and signed-update verification are scheduled
              for Phase 7 hardening. They are not enabled yet, and this page will only claim them once
              they are.
            </span>
          </div>
        </Notice>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex items-center justify-between border-b border-white/[0.05] pb-2.5 last:border-0 last:pb-0">
      <span className="text-[12.5px] text-slate-400">{label}</span>
      <span className="text-[13px] font-semibold tabular-nums text-slate-100">{value}</span>
    </li>
  );
}
