'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Loader2, Save } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';

export function SettingsForm({
  initial,
  email,
}: {
  initial: { full_name: string; country: string; timezone: string; marketing_opt_in: boolean };
  email: string;
}) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    setBusy(true);
    const res = await apiFetch('/api/v1/profile', {
      method: 'PATCH',
      json: {
        full_name: form.full_name.trim(),
        country: form.country.trim() || null,
        timezone: form.timezone.trim() || 'Africa/Nairobi',
        marketing_opt_in: form.marketing_opt_in,
      },
    });
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
    router.refresh();
  }

  return (
    <form onSubmit={save} className="space-y-4">
      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-3 text-[13px] text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {saved && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-3 text-[13px] text-emerald-200">
          <CheckCircle2 className="h-4 w-4" /> Changes saved.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="s-name" className="label">Full name</label>
          <input id="s-name" className="input" value={form.full_name}
            onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        </div>
        <div>
          <label htmlFor="s-email" className="label">Email (read-only)</label>
          <input id="s-email" className="input opacity-60" value={email} readOnly
            title="Email changes require re-verification and are handled by support in Phase 1." />
        </div>
        <div>
          <label htmlFor="s-country" className="label">Country</label>
          <input id="s-country" className="input" value={form.country}
            onChange={(e) => setForm({ ...form, country: e.target.value })} />
        </div>
        <div>
          <label htmlFor="s-tz" className="label">Timezone</label>
          <input id="s-tz" className="input" value={form.timezone}
            onChange={(e) => setForm({ ...form, timezone: e.target.value })} />
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-2.5">
        <input type="checkbox" checked={form.marketing_opt_in}
          onChange={(e) => setForm({ ...form, marketing_opt_in: e.target.checked })}
          className="mt-0.5 h-4 w-4 rounded border-white/20 bg-navy-950 accent-cyan-500" />
        <span className="text-[12.5px] text-slate-400">
          Send me occasional product updates. Security and account notices are always sent regardless.
        </span>
      </label>

      <button type="submit" disabled={busy} className="btn-primary">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Save changes
      </button>
    </form>
  );
}
