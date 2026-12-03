'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCopy,
  Cpu,
  Loader2,
  Plus,
  Power,
  Router,
  ShieldOff,
  Terminal,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { cn, relativeTime } from '@/lib/cn';
import type { Gateway, GatewayHealth } from '@/lib/types';
import { Card, EmptyState, GatewayStatusChip, Notice } from '@/components/dashboard/ui';

type Row = Gateway & { liveness: string };

export function GatewaysManager({
  gateways,
  networks,
  focusNetwork,
}: {
  gateways: Row[];
  networks: { id: string; name: string }[];
  focusNetwork: string | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [networkId, setNetworkId] = useState(focusNetwork ?? networks[0]?.id ?? '');
  const [token, setToken] = useState<{ token: string; expires_at: string; gatewayId: string } | null>(null);
  const [copied, setCopied] = useState(false);

  async function reserve(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy('create');
    const res = await apiFetch('/api/v1/gateways', {
      method: 'POST',
      json: { network_id: networkId, name: name.trim() },
    });
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    setShowForm(false);
    setName('');
    router.refresh();
  }

  async function action(id: string, body: Record<string, unknown>, key: string) {
    setError(null);
    setBusy(key);
    const res = await apiFetch(`/api/v1/gateways/${id}`, { method: 'PATCH', json: body });
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    router.refresh();
  }

  async function enroll(gatewayId: string) {
    setError(null);
    setBusy(`enroll:${gatewayId}`);
    const res = await apiFetch<{ token: string; expires_at: string }>(
      `/api/v1/gateways/${gatewayId}/enrollment`,
      { method: 'POST' },
    );
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    setToken({ ...res.data, gatewayId });
  }

  async function remove(id: string) {
    if (!window.confirm('Remove this gateway record? The agent must already be revoked.')) return;
    setError(null);
    setBusy(`del:${id}`);
    const res = await apiFetch(`/api/v1/gateways/${id}`, { method: 'DELETE' });
    setBusy(null);
    if (!res.ok) return setError(res.error.message);
    router.refresh();
  }

  function copy(text: string) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {token && (
        <Card title="Enrolment token — shown once" description="Paste this into the gateway agent on your Linux machine.">
          <div className="flex items-start gap-2.5">
            <code className="flex-1 break-all rounded-xl border border-cyan-400/20 bg-navy-950 px-3.5 py-3 font-mono text-[12px] text-cyan-200">
              {token.token}
            </code>
            <button onClick={() => copy(token.token)} className="btn-secondary shrink-0 p-2.5" title="Copy token">
              {copied ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <ClipboardCopy className="h-4 w-4" />}
            </button>
          </div>
          <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-500">
            <Terminal className="h-3.5 w-3.5" />
            expires {relativeTime(token.expires_at)} · stored as a SHA-256 hash, single use
          </div>
          <button onClick={() => setToken(null)} className="btn-ghost mt-3 text-xs">Dismiss</button>
        </Card>
      )}

      {showForm ? (
        <Card title="Reserve a gateway" description="Creates a pending record. It becomes approved only when you say so.">
          <form onSubmit={reserve} className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="g-name" className="label">Gateway name</label>
              <input id="g-name" className="input" required minLength={2} placeholder="Living room router"
                value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label htmlFor="g-net" className="label">Network</label>
              <select id="g-net" className="input" value={networkId} onChange={(e) => setNetworkId(e.target.value)}>
                {networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
              </select>
            </div>
            <div className="flex gap-2.5 sm:col-span-2">
              <button type="submit" disabled={busy === 'create'} className="btn-primary">
                {busy === 'create' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Reserve gateway
              </button>
              <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">Cancel</button>
            </div>
          </form>
        </Card>
      ) : networks.length > 0 ? (
        <button onClick={() => setShowForm(true)} className="btn-secondary">
          <Plus className="h-4 w-4" /> Reserve a gateway
        </button>
      ) : null}

      {gateways.length === 0 ? (
        <EmptyState
          icon={<Router className="h-6 w-6 text-slate-500" />}
          title="No gateways yet"
          body="Create a network first, then reserve a gateway and install the agent on the Linux machine at home."
        />
      ) : (
        <div className="space-y-3">
          {gateways.map((g) => {
            const health = (g.health ?? {}) as GatewayHealth;
            const isPending = g.status === 'pending_approval';
            const isRevoked = g.status === 'revoked';
            return (
              <article key={g.id} className="card p-5">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className={cn(
                        'grid h-10 w-10 shrink-0 place-items-center rounded-xl ring-1 ring-inset',
                        g.liveness === 'online'
                          ? 'bg-emerald-500/10 ring-emerald-500/25'
                          : isRevoked
                            ? 'bg-red-500/10 ring-red-500/25'
                            : 'bg-white/[0.04] ring-white/10',
                      )}
                    >
                      <Router className={cn('h-4.5 w-4.5', g.liveness === 'online' ? 'text-emerald-300' : 'text-slate-400')} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-white">{g.name}</h3>
                        <GatewayStatusChip status={g.liveness as never} />
                      </div>
                      <p className="mt-1 text-[12px] text-slate-500">
                        Last heartbeat {relativeTime(g.last_seen_at)}
                        {g.agent_version ? ` · agent v${g.agent_version}` : ' · agent not yet connected'}
                      </p>
                      <p className="mt-0.5 font-mono text-[10.5px] text-slate-600">
                        hw {g.hardware_id.slice(0, 18)}… · key {g.identity_public_key.slice(0, 14)}…
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isPending && (
                      <>
                        <button
                          onClick={() => enroll(g.id)}
                          disabled={busy === `enroll:${g.id}`}
                          className="btn-secondary text-xs"
                        >
                          {busy === `enroll:${g.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Terminal className="h-3.5 w-3.5" />}
                          Enrolment token
                        </button>
                        <button
                          onClick={() => action(g.id, { status: 'approved' }, `approve:${g.id}`)}
                          disabled={busy === `approve:${g.id}`}
                          className="btn-primary text-xs"
                        >
                          {busy === `approve:${g.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                          Approve
                        </button>
                      </>
                    )}
                    {!isRevoked && (
                      <button
                        onClick={() => action(g.id, { status: 'revoked' }, `revoke:${g.id}`)}
                        disabled={busy === `revoke:${g.id}`}
                        className="btn-danger text-xs"
                      >
                        {busy === `revoke:${g.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldOff className="h-3.5 w-3.5" />}
                        Revoke
                      </button>
                    )}
                    {(isRevoked || isPending) && (
                      <button onClick={() => remove(g.id)} disabled={busy === `del:${g.id}`} className="btn-ghost p-2" title="Remove record">
                        {busy === `del:${g.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      </button>
                    )}
                  </div>
                </div>

                {Object.keys(health).length > 0 && !isRevoked && (
                  <div className="mt-4 grid grid-cols-2 gap-2 border-t border-white/[0.06] pt-4 sm:grid-cols-4">
                    <Metric label="CPU" value={health.cpu_percent != null ? `${health.cpu_percent}%` : '—'} />
                    <Metric label="Memory" value={health.memory_percent != null ? `${health.memory_percent}%` : '—'} />
                    <Metric label="WAN IP" value={health.wan_ip ?? '—'} mono />
                    <Metric label="Peers" value={health.wg_peer_count != null ? String(health.wg_peer_count) : '—'} />
                  </div>
                )}

                {isPending && (
                  <div className="mt-4">
                    <Notice>
                      This gateway has not connected yet. Generate an enrolment token and run the agent
                      on the Linux host: <code className="font-mono text-[11px]">agentplus-gate-agent enroll --token …</code>
                    </Notice>
                  </div>
                )}
                {isRevoked && (
                  <div className="mt-4">
                    <Notice tone="danger">
                      Revoked {relativeTime(g.revoked_at)}. The agent’s credentials are rejected by the
                      API and it can no longer report heartbeats or carry traffic.
                    </Notice>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <Notice tone="warn">
        <div className="flex items-start gap-2">
          <Power className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <strong className="font-semibold">Status honesty:</strong> this page can approve or revoke a
            gateway, but it cannot mark one online. &ldquo;Online&rdquo; means the agent sent a
            heartbeat within the last two minutes.
          </span>
        </div>
      </Notice>
    </div>
  );
}

function Metric({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-lg border border-white/[0.05] bg-navy-950/50 px-3 py-2">
      <p className="text-[10px] uppercase tracking-wider text-slate-500">{label}</p>
      <p className={cn('mt-0.5 truncate text-[13px] text-slate-200', mono && 'font-mono text-[12px]')}>{value}</p>
    </div>
  );
}
