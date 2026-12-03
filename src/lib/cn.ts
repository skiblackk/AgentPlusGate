import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function relativeTime(input: string | null | undefined): string {
  if (!input) return 'never';
  const then = new Date(input).getTime();
  const diff = Date.now() - then;
  const abs = Math.abs(diff);
  const mins = Math.round(abs / 60000);
  if (mins < 1) return diff >= 0 ? 'just now' : 'in a moment';
  if (mins < 60) return diff >= 0 ? `${mins}m ago` : `in ${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return diff >= 0 ? `${hours}h ago` : `in ${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return diff >= 0 ? `${days}d ago` : `in ${days}d`;
  return new Date(input).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function platformLabel(p: string): string {
  const map: Record<string, string> = {
    web: 'Web browser',
    windows: 'Windows',
    macos: 'macOS',
    linux: 'Linux',
    android: 'Android',
    ios: 'iOS',
  };
  return map[p] ?? p;
}

export function modeLabel(m: string): string {
  return m === 'home_internet' ? 'Home Internet' : 'Private Network';
}

/** A gateway is only "live" if the agent said so and the heartbeat is fresh. */
export function gatewayLiveness(g: { status: string; last_seen_at: string | null }) {
  if (g.status === 'revoked') return 'revoked' as const;
  if (g.status === 'pending_approval') return 'pending_approval' as const;
  if (g.status === 'online' || g.status === 'degraded') {
    const fresh = g.last_seen_at && Date.now() - new Date(g.last_seen_at).getTime() < 120_000;
    if (!fresh) return 'stale' as const;
    return g.status === 'degraded' ? ('degraded' as const) : ('online' as const);
  }
  return 'offline' as const;
}
