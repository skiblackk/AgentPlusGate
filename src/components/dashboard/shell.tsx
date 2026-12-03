'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  Cable,
  ChevronDown,
  CircleHelp,
  LayoutDashboard,
  Menu,
  MonitorSmartphone,
  Network,
  Router,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Logo } from '@/components/logo';
import { LogoutButton } from '@/components/logout-button';
import { cn } from '@/lib/cn';

const NAV = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/dashboard/networks', label: 'My Networks', icon: Network },
  { href: '/dashboard/gateways', label: 'My Gateways', icon: Router },
  { href: '/dashboard/devices', label: 'My Devices', icon: MonitorSmartphone },
  { href: '/dashboard/connections', label: 'Connections', icon: Cable },
  { href: '/dashboard/security', label: 'Security Centre', icon: ShieldCheck },
  { href: '/dashboard/activity', label: 'Activity History', icon: Activity },
];

const SECONDARY = [
  { href: '/dashboard/settings', label: 'Account Settings', icon: Settings },
  { href: '/help', label: 'Help Centre', icon: CircleHelp },
];

export function DashboardShell({
  user,
  children,
}: {
  user: { email: string; name: string; plan: string };
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[272px_1fr]">
      {/* mobile top bar */}
      <div className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-white/[0.06] bg-navy-950/90 px-4 backdrop-blur-xl lg:hidden">
        <Link href="/dashboard"><Logo size={28} /></Link>
        <button onClick={() => setOpen((o) => !o)} aria-label="Toggle navigation" className="btn-ghost p-2">
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* sidebar */}
      <aside
        className={cn(
          'z-30 border-r border-white/[0.06] bg-navy-900/50 backdrop-blur-xl',
          'lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col',
          open ? 'block' : 'hidden lg:flex',
        )}
      >
        <div className="hidden h-16 items-center border-b border-white/[0.06] px-5 lg:flex">
          <Link href="/dashboard"><Logo /></Link>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3.5">
          <p className="px-3 pb-2 pt-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-600">
            Networks
          </p>
          {NAV.slice(0, 5).map((item) => <NavLink key={item.href} item={item} active={isActive(item.href, item.exact)} onNavigate={() => setOpen(false)} />)}

          <p className="px-3 pb-2 pt-5 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-600">
            Trust &amp; audit
          </p>
          {NAV.slice(5).map((item) => <NavLink key={item.href} item={item} active={isActive(item.href, item.exact)} onNavigate={() => setOpen(false)} />)}

          <div className="my-4 border-t border-white/[0.06]" />
          {SECONDARY.map((item) => <NavLink key={item.href} item={item} active={isActive(item.href)} onNavigate={() => setOpen(false)} />)}
        </nav>

        <div className="border-t border-white/[0.06] p-3.5">
          <div className="mb-2 flex items-center gap-2.5 rounded-xl bg-white/[0.03] px-3 py-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-electric-500/30 to-cyan-500/20 text-[12px] font-semibold uppercase text-cyan-200">
              {user.name.slice(0, 2)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-slate-200">{user.name}</p>
              <p className="truncate text-[11px] text-slate-500">{user.email}</p>
            </div>
            <span className="chip-info shrink-0 !px-2 !text-[10px]">{user.plan}</span>
          </div>
          <LogoutButton compact />
        </div>
      </aside>

      <main className="min-w-0">
        <div className="mx-auto max-w-[88rem] px-5 py-7 sm:px-8 sm:py-9">{children}</div>
      </main>
    </div>
  );
}

function NavLink({
  item,
  active,
  onNavigate,
}: {
  item: { href: string; label: string; icon: typeof LayoutDashboard };
  active: boolean;
  onNavigate: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={cn('nav-item', active && 'nav-item-active')}
    >
      <Icon className={cn('h-4 w-4', active ? 'text-cyan-300' : 'text-slate-500')} />
      <span className="flex-1">{item.label}</span>
      {active && <ChevronDown className="h-3.5 w-3.5 -rotate-90 text-cyan-400/60" />}
    </Link>
  );
}
