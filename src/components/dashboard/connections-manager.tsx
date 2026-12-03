'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Cable,
  CircleSlash,
  Loader2,
  Lock,
  Network,
  ShieldAlert,
  Wifi,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { cn, formatBytes, modeLabel, relativeTime } from '@/lib/cn';
import type { Connection, Permission } from '@/lib/types';
import { Card, EmptyState, Notice } from '@/components/dashboard/ui';

type GW = { id: string; network_id: string; name: string; status: string; last_seen_at: string | null };
type DEV = { id: string; network_id: string; name: string; platform: string; status: string };

export function ConnectionsManager({
  connections,
  networks,
  gateways,
  devices,
  permissions,
  homeInternetAllowed,
}: {
  connections: Connection[];
  networks: { id: string; name: string }[];
  gateways: GW[];
  devices: DEV[];
  permissions: Permission[];
  homeInternetAllowed: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<'private_network' | 'home_internet'>('private_network');
  const [networkId, setNetworkId] = useState(networks[0]?.id ?? '');
  const [gatewayId, setGatewayId] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const netGateways = gateways.filter(
    (g) => g.network_id === networkId && g.status !== 'revoked' && g.status !== 'pending_approval',
  );
  const netDevices = devices.filter((d) => d.network_id === networkId);

  const eligibleDevices = useMemo(
    () =>
      netDevices.filter((d) =>
        permissions.some(
          (p) => p.device_id === d.id && p.mode === mode && p.allowed && p.resource === 'lan',
        ),
      ),
    [netDevices, permissions, mode],
  );

  const selectedDevice = eligibleDevices.find((d) => d.id === deviceId) ?? eligibleDevices[0];

  async function request() {
    setError(null);
    setNotice(null);
    const gw = gatewayId || netGateways[0]?.id;
    const dev = selectedDevice?.id;
    if (!gw) return setError('This network has no approved gateway yet.');
    if (!dev) {
      return setError(
        `No approved device on this network has ${modeLabel(mode)} permission. Grant it in My Devices first.`,
      );
    }
    if (mode === 'home_internet' && !consent) {
      return setError('Tick the consent box — Home Internet mode needs explicit consent.');
    }

    setBusy('request');
    const res = await apiFetch<{ message: string }>('/api/v1/connections', {
      method: 'POST',
      json: {
        network_id: networkId,
        gateway_id: gw,
        device_id: dev,
        mode,
        consent: mode === 'home_internet' ? consent : undefined,
      },
    });
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    setNotice(res.data.message);
    setConsent(false);
    router.refresh();
  }

  async function control(id: string, action: 'cancel' | 'disconnect') {
    setError(null);
    setBusy(id);
    const res = await apiFetch(`/api/v1/connections/${id}`, { method: 'PATCH', json: { action } });
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && <Notice tone="info">{notice}</Notice>}

      {/* request panel */}
      <Card title="Request a connection" description="Choose a mode, then confirm. State is reported by the gateway.">
        {networks.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">
            Create a network before requesting a connection.
          </p>
        ) : (
          <div className="grid gap-5 lg:grid-cols-2">
            <div>
              <p className="label">Connection mode</p>
              <div className="grid gap-2.5">
                <ModeOption
                  selected={mode === 'private_network'}
                  onClick={() => setMode('private_network')}
                  icon={<Network className="h-4 w-4" />}
                  title="Private Network"
                  body="Reach approved devices and resources on your home LAN. Your normal internet is untouched."
                />
                <ModeOption
                  selected={mode === 'home_internet'}
                  onClick={() => setMode('home_internet')}
                  icon={<Wifi className="h-4 w-4" />}
                  title="Home Internet"
                  body="All your traffic exits through your home gateway. Requires consent, and can be slower abroad."
                  locked={!homeInternetAllowed}
                />
              </div>
            </div>

            <div className="space-y-3.5">
              <div>
                <label htmlFor="c-net" className="label">Network</label>
                <select id="c-net" className="input" value={networkId}
                  onChange={(e) => { setNetworkId(e.target.value); setGatewayId(''); setDeviceId(''); }}>
                  {networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="c-gw" className="label">Gateway</label>
                <select id="c-gw" className="input" value={gatewayId}
                  onChange={(e) => setGatewayId(e.target.value)}>
                  {netGateways.length === 0 && <option value="">No approved gateway</option>}
                  {netGateways.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} — {g.status}{g.status === 'online' ? '' : ' (agent silent)'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="c-dev" className="label">Device</label>
                <select id="c-dev" className="input" value={selectedDevice?.id ?? ''}
                  onChange={(e) => setDeviceId(e.target.value)}>
                  {eligibleDevices.length === 0 && <option value="">No device with this permission</option>}
                  {eligibleDevices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
                {eligibleDevices.length === 0 && (
                  <p className="mt-1.5 text-[11px] text-amber-300/80">
                    Grant {modeLabel(mode)} access to a device in My Devices first.
                  </p>
                )}
              </div>

              {mode === 'home_internet' && homeInternetAllowed && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-3">
                  <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-white/20 bg-navy-950 accent-cyan-500" />
                  <span className="text-[12px] leading-relaxed text-amber-100/90">
                    I understand that while Home Internet mode is active, all internet traffic from this
                    device is routed through my home connection, may be slower, and will use more of my
                    home data allowance. This consent is recorded in my audit log.
                  </span>
                </label>
              )}

              <button onClick={request} disabled={busy === 'request'} className="btn-primary w-full">
                {busy === 'request' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Cable className="h-4 w-4" />}
                Request {modeLabel(mode)} connection
              </button>
            </div>
          </div>
        )}
      </Card>

      <Notice tone="warn">
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <strong className="font-semibold">Phase 1 scope.</strong> Requests are validated, permission-checked
            and logged — but the gateway agent that establishes the real WireGuard tunnel ships in Phase 2/3.
            Requests will therefore sit at <code className="font-mono">requested</code> and never be shown as
            active until a genuine handshake is reported.
          </span>
        </div>
      </Notice>

      {/* history */}
      {connections.length === 0 ? (
        <EmptyState
          icon={<Cable className="h-6 w-6 text-slate-500" />}
          title="No connection history"
          body="Once you request a connection it appears here with its real state and transfer totals."
        />
      ) : (
        <Card title="Connection history" padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3 font-medium">Mode</th>
                  <th className="px-5 py-3 font-medium">State</th>
                  <th className="px-5 py-3 font-medium">Started</th>
                  <th className="px-5 py-3 font-medium">Duration</th>
                  <th className="px-5 py-3 font-medium">Data</th>
                  <th className="px-5 py-3 font-medium">Exit</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody>
                {connections.map((c) => (
                  <tr key={c.id} className="table-row text-[13px]">
                    <td className="px-5 py-3">
                      <span className="flex items-center gap-2 text-slate-200">
                        {c.mode === 'home_internet' ? <Wifi className="h-3.5 w-3.5 text-cyan-400" /> : <Network className="h-3.5 w-3.5 text-cyan-400" />}
                        {modeLabel(c.mode)}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <span className={cn(
                        c.state === 'active' && 'chip-online',
                        c.state === 'degraded' && 'chip-pending',
                        c.state === 'failed' && 'chip-danger',
                        c.state === 'ended' && 'chip-offline',
                        ['requested', 'authenticating'].includes(c.state) && 'chip-info',
                      )}>
                        {c.state}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-slate-400">{relativeTime(c.started_at)}</td>
                    <td className="px-5 py-3 text-slate-400 tabular-nums">
                      {duration(c.started_at, c.ended_at)}
                    </td>
                    <td className="px-5 py-3 text-slate-400 tabular-nums">
                      {formatBytes(Number(c.bytes_in) + Number(c.bytes_out))}
                    </td>
                    <td className="px-5 py-3 font-mono text-[12px] text-slate-500">{c.exit_ip ?? '—'}</td>
                    <td className="px-5 py-3 text-right">
                      {!['ended', 'failed'].includes(c.state) && (
                        <button
                          onClick={() => control(c.id, ['requested', 'authenticating'].includes(c.state) ? 'cancel' : 'disconnect')}
                          disabled={busy === c.id}
                          className="btn-danger text-[11px] px-2.5 py-1"
                        >
                          {busy === c.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <CircleSlash className="h-3 w-3" />}
                          {['requested', 'authenticating'].includes(c.state) ? 'Cancel' : 'Disconnect'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

function ModeOption({
  selected,
  onClick,
  icon,
  title,
  body,
  locked,
}: {
  selected: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  body: string;
  locked?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        'flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition',
        selected
          ? 'border-cyan-400/40 bg-cyan-400/[0.07] ring-1 ring-inset ring-cyan-400/20'
          : 'border-white/[0.07] bg-navy-950/40 hover:border-white/15',
      )}
    >
      <span className={cn('mt-0.5', selected ? 'text-cyan-300' : 'text-slate-500')}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-100">
          {title}
          {locked && <Lock className="h-3 w-3 text-amber-400" />}
        </span>
        <span className="mt-0.5 block text-[11.5px] leading-snug text-slate-500">{body}</span>
      </span>
    </button>
  );
}

function duration(start: string, end: string | null): string {
  const ms = (end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime();
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
