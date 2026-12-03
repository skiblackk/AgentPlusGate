'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Building2,
  Check,
  Loader2,
  MapPin,
  Network,
  Pencil,
  Plus,
  Router,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { relativeTime } from '@/lib/cn';
import type { Network as NetworkRow } from '@/lib/types';
import { Card, EmptyState, Notice } from '@/components/dashboard/ui';

type Row = NetworkRow & {
  gateway_count: number;
  online_gateways: number;
  device_count: number;
  approved_devices: number;
};

export function NetworksManager({ initial, limit }: { initial: Row[]; limit: number }) {
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [showForm, setShowForm] = useState(initial.length === 0);
  const [editing, setEditing] = useState<Row | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', city: '', country: 'Kenya', subnet: '192.168.1.0/24', description: '' });

  const atLimit = limit > 0 && rows.length >= limit;
  const canSubmit = useMemo(() => form.name.trim().length >= 2, [form.name]);

  function reset() {
    setForm({ name: '', city: '', country: 'Kenya', subnet: '192.168.1.0/24', description: '' });
    setEditing(null);
    setShowForm(false);
    setError(null);
  }

  function startEdit(row: Row) {
    setEditing(row);
    setShowForm(true);
    setError(null);
    setForm({
      name: row.name,
      city: row.home_city ?? '',
      country: row.home_country ?? 'Kenya',
      subnet: row.lan_subnet ?? '',
      description: row.description ?? '',
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);

    const payload = {
      name: form.name.trim(),
      home_city: form.city.trim() || null,
      home_country: form.country.trim() || null,
      lan_subnet: form.subnet.trim() || null,
      description: form.description.trim() || null,
    };

    const res = editing
      ? await apiFetch<NetworkRow>(`/api/v1/networks/${editing.id}`, { method: 'PATCH', json: payload })
      : await apiFetch<NetworkRow>('/api/v1/networks', { method: 'POST', json: payload });

    setBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }

    if (editing) {
      setRows((r) => r.map((x) => (x.id === editing.id ? { ...x, ...res.data } : x)));
    } else {
      setRows((r) => [...r, { ...res.data, gateway_count: 0, online_gateways: 0, device_count: 0, approved_devices: 0 }]);
    }
    reset();
    router.refresh();
  }

  async function remove(row: Row) {
    if (
      !window.confirm(
        `Delete “${row.name}”? This permanently removes its gateways, devices and permissions. Active connections will be cut.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    const res = await apiFetch(`/api/v1/networks/${row.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    setRows((r) => r.filter((x) => x.id !== row.id));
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

      {atLimit && !editing && (
        <Notice tone="warn">
          You have reached your plan limit of {limit} network{limit === 1 ? '' : 's'}. Delete one, or
          upgrade your plan to add more.
        </Notice>
      )}

      {/* form */}
      {showForm && (
        <Card
          title={editing ? 'Edit network' : 'New network'}
          description="Only you can see and control this network."
          action={
            <button onClick={reset} className="btn-ghost p-1.5" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          }
        >
          <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="n-name" className="label">Network name</label>
              <input id="n-name" className="input" required minLength={2} maxLength={80}
                placeholder="Nairobi Home" value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <label htmlFor="n-city" className="label">City</label>
              <input id="n-city" className="input" placeholder="Nairobi" value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })} />
            </div>
            <div>
              <label htmlFor="n-country" className="label">Country</label>
              <input id="n-country" className="input" placeholder="Kenya" value={form.country}
                onChange={(e) => setForm({ ...form, country: e.target.value })} />
            </div>
            <div>
              <label htmlFor="n-subnet" className="label">LAN subnet</label>
              <input id="n-subnet" className="input font-mono text-[13px]" placeholder="192.168.1.0/24"
                value={form.subnet} onChange={(e) => setForm({ ...form, subnet: e.target.value })} />
            </div>
            <div>
              <label htmlFor="n-desc" className="label">Description (optional)</label>
              <input id="n-desc" className="input" placeholder="Home fibre, ground floor router"
                value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="flex gap-2.5 sm:col-span-2">
              <button type="submit" disabled={busy || !canSubmit} className="btn-primary">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {editing ? 'Save changes' : 'Create network'}
              </button>
              <button type="button" onClick={reset} className="btn-secondary">Cancel</button>
            </div>
          </form>
        </Card>
      )}

      {/* list */}
      {rows.length === 0 ? (
        !showForm && (
          <EmptyState
            icon={<Network className="h-6 w-6 text-slate-500" />}
            title="No networks yet"
            body="Create a network to represent the place you want to reach — your flat, family home or office lab."
            action={
              <button onClick={() => setShowForm(true)} className="btn-primary">
                <Plus className="h-4 w-4" /> Create network
              </button>
            }
          />
        )
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((row) => (
            <article key={row.id} className="card card-hover flex flex-col p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-electric-500/25 to-cyan-500/10 ring-1 ring-inset ring-cyan-400/20">
                    <Network className="h-4 w-4 text-cyan-300" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="truncate text-[15px] font-semibold text-white">{row.name}</h3>
                    <p className="truncate text-[11.5px] text-slate-500">
                      {[row.home_city, row.home_country].filter(Boolean).join(', ') || 'Location not set'}
                    </p>
                  </div>
                </div>
                {row.is_active ? <span className="chip-online">Active</span> : <span className="chip-offline">Paused</span>}
              </div>

              {row.description && (
                <p className="mt-3 line-clamp-2 text-[12.5px] leading-relaxed text-slate-400">{row.description}</p>
              )}

              <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-4 text-center">
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-500">Gateways</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-slate-200 tabular-nums">
                    {row.gateway_count}
                    <span className="ml-1 text-[10px] font-normal text-emerald-400">{row.online_gateways > 0 ? `${row.online_gateways} live` : ''}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-500">Devices</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-slate-200 tabular-nums">{row.device_count}</dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase tracking-wider text-slate-500">Approved</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-slate-200 tabular-nums">{row.approved_devices}</dd>
                </div>
              </dl>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-4">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  {row.lan_subnet ? (
                    <><Router className="h-3 w-3" /><span className="font-mono">{row.lan_subnet}</span></>
                  ) : (
                    <><MapPin className="h-3 w-3" />no subnet set</>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <Link href={`/dashboard/gateways?network=${row.id}`} className="btn-ghost p-1.5" title="Gateways">
                    <Router className="h-3.5 w-3.5" />
                  </Link>
                  <button onClick={() => startEdit(row)} className="btn-ghost p-1.5" title="Edit">
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button onClick={() => remove(row)} disabled={busy} className="btn-ghost p-1.5 hover:text-red-400" title="Delete">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <p className="mt-2 text-[10.5px] text-slate-600">
                Created {relativeTime(row.created_at)}
              </p>
            </article>
          ))}

          {!showForm && !atLimit && (
            <button
              onClick={() => setShowForm(true)}
              className="card flex min-h-[13rem] flex-col items-center justify-center gap-2 border-dashed text-slate-500 transition hover:border-cyan-400/30 hover:text-cyan-300"
            >
              <Building2 className="h-5 w-5" />
              <span className="text-sm font-medium">Add another network</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
