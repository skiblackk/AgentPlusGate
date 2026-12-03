import Link from 'next/link';
import { cn } from '@/lib/cn';
import type { GatewayLiveness } from '@/lib/gateway-liveness';
import type { GatewayStatus } from '@/lib/types';

export function PageHeader({
  title,
  description,
  action,
  eyebrow,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && (
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-cyan-400/80">
            {eyebrow}
          </p>
        )}
        <h1 className="text-[26px] font-semibold tracking-tight text-white sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-400">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone = 'default',
  icon,
  href,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'good' | 'warn' | 'bad';
  icon?: React.ReactNode;
  href?: string;
}) {
  const body = (
    <div className="card card-hover h-full p-5">
      <div className="flex items-start justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-500">{label}</p>
        {icon && <span className="text-slate-500">{icon}</span>}
      </div>
      <p
        className={cn(
          'mt-3 text-[28px] font-semibold leading-none tracking-tight tabular-nums',
          tone === 'good' && 'text-emerald-300',
          tone === 'warn' && 'text-amber-300',
          tone === 'bad' && 'text-red-300',
          tone === 'default' && 'text-white',
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-2 text-[12px] leading-snug text-slate-500">{hint}</p>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="card flex flex-col items-center px-6 py-14 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl border border-white/10 bg-white/[0.03]">
        {icon}
      </span>
      <h3 className="mt-5 text-base font-semibold text-white">{title}</h3>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-400">{body}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function GatewayStatusChip({ status }: { status: GatewayStatus | GatewayLiveness }) {
  const map: Record<string, { cls: string; label: string; dot: string }> = {
    online: { cls: 'chip-online', label: 'Online', dot: 'bg-emerald-400' },
    degraded: { cls: 'chip-pending', label: 'Degraded', dot: 'bg-amber-400' },
    stale: { cls: 'chip-pending', label: 'Heartbeat stale', dot: 'bg-amber-400' },
    offline: { cls: 'chip-offline', label: 'Offline', dot: 'bg-slate-400' },
    pending_approval: { cls: 'chip-info', label: 'Awaiting approval', dot: 'bg-cyan-400' },
    approved: { cls: 'chip-offline', label: 'Approved · no agent', dot: 'bg-slate-400' },
    awaiting_first_heartbeat: { cls: 'chip-info', label: 'Approved · no heartbeat yet', dot: 'bg-cyan-400' },
    revoked: { cls: 'chip-danger', label: 'Revoked', dot: 'bg-red-400' },
  };
  const c = map[status] ?? map.offline;
  return (
    <span className={c.cls}>
      <span className={cn('h-1.5 w-1.5 rounded-full', c.dot)} />
      {c.label}
    </span>
  );
}

export function DeviceStatusChip({ status }: { status: string }) {
  const map: Record<string, { cls: string; label: string }> = {
    approved: { cls: 'chip-online', label: 'Approved' },
    pending: { cls: 'chip-pending', label: 'Pending approval' },
    suspended: { cls: 'chip-pending', label: 'Suspended' },
    revoked: { cls: 'chip-danger', label: 'Revoked' },
  };
  const c = map[status] ?? map.pending;
  return <span className={c.cls}>{c.label}</span>;
}

export function Card({
  title,
  description,
  action,
  children,
  className,
  padded = true,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section className={cn('card overflow-hidden', className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
          <div>
            {title && <h2 className="text-[14px] font-semibold text-white">{title}</h2>}
            {description && <p className="mt-0.5 text-[12px] text-slate-500">{description}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={padded ? 'p-5' : ''}>{children}</div>
    </section>
  );
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warn' | 'danger' | 'success';
  children: React.ReactNode;
}) {
  const map = {
    info: 'border-cyan-400/20 bg-cyan-400/[0.06] text-cyan-100/85',
    warn: 'border-amber-500/20 bg-amber-500/[0.06] text-amber-200/90',
    danger: 'border-red-500/25 bg-red-500/[0.07] text-red-200/90',
    success: 'border-emerald-500/20 bg-emerald-500/[0.06] text-emerald-200/90',
  };
  return (
    <div className={cn('rounded-xl border px-4 py-3 text-[12.5px] leading-relaxed', map[tone])}>
      {children}
    </div>
  );
}
