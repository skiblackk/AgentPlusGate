'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Apple,
  Wifi,
  CheckCircle2,
  Globe,
  Laptop,
  Loader2,
  Monitor,
  Plus,
  ShieldOff,
  Smartphone,
  TabletSmartphone,
  Trash2,
  Undo2,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { cn, platformLabel, relativeTime } from '@/lib/cn';
import type { Device, Permission } from '@/lib/types';
import { Card, DeviceStatusChip, EmptyState, Notice } from '@/components/dashboard/ui';
import { ConnectDevicePanel } from '@/components/dashboard/connect-device-panel';

const PLATFORMS = ['windows', 'macos', 'linux', 'android', 'ios', 'web'] as const;

const PLATFORM_ICON: Record<string, typeof Laptop> = {
  windows: Monitor,
  macos: Apple,
  linux: Laptop,
  android: TabletSmartphone,
  ios: Smartphone,
  web: Globe,
};

export function DevicesManager({
  devices,
  networks,
  permissions,
  limit,
  homeInternetAllowed,
}: {
  devices: Device[];
  networks: { id: string; name: string }[];
  permissions: Permission[];
  limit: number;
  homeInternetAllowed: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: '',
    platform: 'linux' as (typeof PLATFORMS)[number],
    network_id: networks[0]?.id ?? '',
    os_version: '',
  });

  const activeCount = devices.filter((d) => d.status !== 'revoked').length;
  const [connecting, setConnecting] = useState<{ id: string; name: string; platform: string } | null>(
    null,
  );
  const atLimit = limit > 0 && activeCount >= limit;

  async function register(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy('create');
    const res = await apiFetch('/api/v1/devices', {
      method: 'POST',
      json: {
        network_id: form.network_id,
        name: form.name.trim(),
        platform: form.platform,
        os_version: form.os_version.trim() || undefined,
      },
    });
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    setShowForm(false);
    setForm({ ...form, name: '', os_version: '' });
    router.refresh();
  }

  async function patch(id: string, body: Record<string, unknown>, key: string) {
    setError(null);
    setBusy(key);
    const res = await apiFetch(`/api/v1/devices/${id}`, { method: 'PATCH', json: body });
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    router.refresh();
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this device record?')) return;
    setError(null);
    setBusy(`del:${id}`);
    const res = await apiFetch(`/api/v1/devices/${id}`, { method: 'DELETE' });
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    router.refresh();
  }

  async function togglePermission(device: Device, mode: 'private_network' | 'home_internet', allowed: boolean) {
    setError(null);
    setBusy(`perm:${device.id}:${mode}`);
    const res = await apiFetch('/api/v1/permissions', {
      method: 'POST',
      json: {
        network_id: device.network_id,
        device_id: device.id,
        mode,
        resource: 'lan',
        allowed,
      },
    });
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    router.refresh();
  }

  function permFor(deviceId: string, mode: string) {
    return permissions.find((p) => p.device_id === deviceId && p.mode === mode && p.resource === 'lan');
  }

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {atLimit && (
        <Notice tone="warn">
          Device limit reached ({limit}). Revoke a device you no longer use, or upgrade your plan.
        </Notice>
      )}

      {showForm ? (
        <Card title="Register a device" description="It will be created as pending until you approve it.">
          <form onSubmit={register} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="d-name" className="label">Device name</label>
              <input id="d-name" className="input" required minLength={2} placeholder="Amina’s laptop"
                value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <label htmlFor="d-platform" className="label">Platform</label>
              <select id="d-platform" className="input" value={form.platform}
                onChange={(e) => setForm({ ...form, platform: e.target.value as typeof form.platform })}>
                {PLATFORMS.map((p) => <option key={p} value={p}>{platformLabel(p)}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="d-net" className="label">Network</label>
              <select id="d-net" className="input" value={form.network_id}
                onChange={(e) => setForm({ ...form, network_id: e.target.value })}>
                {networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="d-os" className="label">OS version (optional)</label>
              <input id="d-os" className="input" placeholder="Ubuntu 24.04"
                value={form.os_version} onChange={(e) => setForm({ ...form, os_version: e.target.value })} />
            </div>
            <div className="flex gap-2.5 sm:col-span-2">
              <button type="submit" disabled={busy === 'create'} className="btn-primary">
                {busy === 'create' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Register device
              </button>
              <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button>
            </div>
          </form>
        </Card>
      ) : (
        networks.length > 0 && !atLimit && (
          <button onClick={() => setShowForm(true)} className="btn-secondary">
            <Plus className="h-4 w-4" /> Register a device
          </button>
        )
      )}

      {devices.length === 0 ? (
        <EmptyState
          icon={<Laptop className="h-6 w-6 text-slate-500" />}
          title="No devices registered"
          body="Register the phone or laptop you’ll connect from, then approve it. Nothing can reach your network without approval."
        />
      ) : (
        <div className="space-y-3">
          {devices.map((d) => {
            const Icon = PLATFORM_ICON[d.platform] ?? Laptop;
            const privatePerm = permFor(d.id, 'private_network');
            const homePerm = permFor(d.id, 'home_internet');
            const isRevoked = d.status === 'revoked';
            return (
              <article key={d.id} className={cn('card p-5', isRevoked && 'opacity-70')}>
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.04]">
                      <Icon className="h-4.5 w-4.5 text-slate-300" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-white">{d.name}</h3>
                        <DeviceStatusChip status={d.status} />
                      </div>
                      <p className="mt-1 text-[12px] text-slate-500">
                        {platformLabel(d.platform)}
                        {d.os_version ? ` · ${d.os_version}` : ''} · registered {relativeTime(d.created_at)}
                        {d.approved_at ? ` · approved ${relativeTime(d.approved_at)}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {d.status === 'pending' && (
                      <button onClick={() => patch(d.id, { status: 'approved' }, `approve:${d.id}`)}
                        disabled={busy === `approve:${d.id}`} className="btn-primary text-xs">
                        {busy === `approve:${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        Approve
                      </button>
                    )}
                    {d.status === 'approved' && (
                      <button
                        onClick={() => setConnecting({ id: d.id, name: d.name, platform: d.platform })}
                        className="btn-primary text-xs"
                      >
                        <Wifi className="h-3.5 w-3.5" /> Connect
                      </button>
                    )}
                    {d.status === 'approved' && (
                      <button onClick={() => patch(d.id, { status: 'suspended' }, `suspend:${d.id}`)}
                        disabled={busy === `suspend:${d.id}`} className="btn-secondary text-xs">
                        {busy === `suspend:${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldOff className="h-3.5 w-3.5" />}
                        Suspend
                      </button>
                    )}
                    {d.status === 'suspended' && (
                      <button onClick={() => patch(d.id, { status: 'approved' }, `resume:${d.id}`)}
                        disabled={busy === `resume:${d.id}`} className="btn-secondary text-xs">
                        {busy === `resume:${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}
                        Restore access
                      </button>
                    )}
                    {!isRevoked && (
                      <button onClick={() => patch(d.id, { status: 'revoked' }, `revoke:${d.id}`)}
                        disabled={busy === `revoke:${d.id}`} className="btn-danger text-xs">
                        {busy === `revoke:${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldOff className="h-3.5 w-3.5" />}
                        Revoke
                      </button>
                    )}
                    {isRevoked && (
                      <button onClick={() => remove(d.id)} disabled={busy === `del:${d.id}`} className="btn-ghost p-2" title="Delete record">
                        {busy === `del:${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      </button>
                    )}
                  </div>
                </div>

                {/* permission matrix */}
                {d.status === 'approved' && (
                  <div className="mt-4 grid gap-2 border-t border-white/[0.06] pt-4 sm:grid-cols-2">
                    <PermissionToggle
                      title="Private Network"
                      description="Reach approved resources on this LAN"
                      allowed={privatePerm?.allowed ?? false}
                      busy={busy === `perm:${d.id}:private_network`}
                      onChange={(next) => togglePermission(d, 'private_network', next)}
                    />
                    <PermissionToggle
                      title="Home Internet"
                      description={
                        homeInternetAllowed
                          ? 'Route all traffic through this network’s gateway'
                          : 'Not included in your current plan'
                      }
                      allowed={homePerm?.allowed ?? false}
                      disabled={!homeInternetAllowed}
                      busy={busy === `perm:${d.id}:home_internet`}
                      onChange={(next) => togglePermission(d, 'home_internet', next)}
                    />
                  </div>
                )}

                {d.status === 'approved' && !privatePerm?.allowed && (
                  <p className="mt-3 text-[11px] text-slate-500">
                    Deny-by-default: this device currently has <strong className="text-slate-300">no</strong>{' '}
                    allowed access. Grant a mode above before it can connect.
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
      {connecting && (
        <ConnectDevicePanel
          deviceId={connecting.id}
          deviceName={connecting.name}
          platform={connecting.platform}
          onClose={() => setConnecting(null)}
        />
      )}
    </div>
  );
}

function PermissionToggle({
  title,
  description,
  allowed,
  onChange,
  busy,
  disabled,
}: {
  title: string;
  description: string;
  allowed: boolean;
  onChange: (next: boolean) => void;
  busy: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-navy-950/40 px-3.5 py-3">
      <div className="min-w-0">
        <p className="text-[12.5px] font-medium text-slate-200">{title}</p>
        <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={allowed}
        aria-label={`${title} access`}
        disabled={busy || disabled}
        onClick={() => onChange(!allowed)}
        className={cn(
          'relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition disabled:opacity-40',
          allowed ? 'bg-cyan-500' : 'bg-white/15',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all',
            allowed ? 'left-[1.15rem]' : 'left-0.5',
          )}
        />
      </button>
    </div>
  );
}
