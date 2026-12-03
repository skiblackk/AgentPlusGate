'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Loader2, LogOut, Trash2 } from 'lucide-react';
import { Card } from '@/components/dashboard/ui';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

/**
 * Account lifecycle. Deletion is intentionally *not* wired to a destructive
 * endpoint in Phase 1: destroying a network owner's data remotely needs a
 * verified re-authentication flow plus a grace period (Phase 7). We say so
 * plainly rather than pretending it works.
 */
export function DangerZone({ email }: { email: string }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOutEverywhere() {
    setBusy(true);
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut({ scope: 'global' });
    router.replace('/login');
    router.refresh();
  }

  return (
    <Card title="Danger zone" description="Irreversible and account-wide actions">
      {error && (
        <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-3 text-[13px] text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-col gap-2 rounded-xl border border-white/[0.06] bg-navy-950/40 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[13px] font-medium text-slate-200">Sign out of all devices</p>
            <p className="text-[11.5px] text-slate-500">Revokes every active session for this account.</p>
          </div>
          <button onClick={signOutEverywhere} disabled={busy} className="btn-secondary shrink-0 text-xs">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
            Sign out everywhere
          </button>
        </div>

        <div className="rounded-xl border border-red-500/20 bg-red-500/[0.05] px-4 py-3.5">
          <p className="text-[13px] font-medium text-red-200">Delete account and all networks</p>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-400">
            Permanently removes your networks, gateways, devices, permissions and connection history. This
            requires re-authentication and is handled by AgentPlus support during Phase 1 — it is not
            available as a one-click action yet.
          </p>
          {!confirm ? (
            <button onClick={() => setConfirm(true)} className="btn-danger mt-3 text-xs">
              <Trash2 className="h-3.5 w-3.5" /> Request deletion
            </button>
          ) : (
            <div className="mt-3 space-y-2.5">
              <label htmlFor="confirm-email" className="block text-[11.5px] text-slate-400">
                Type <span className="font-mono text-slate-200">{email}</span> to confirm you want to start
                the deletion process.
              </label>
              <input id="confirm-email" className="input text-[13px]" value={text}
                onChange={(e) => setText(e.target.value)} placeholder={email} />
              <div className="flex gap-2">
                <a
                  href={`mailto:support@agentplus.app?subject=Account%20deletion%20request&body=Please%20delete%20the%20AgentPlus%20Gate%20account%20${encodeURIComponent(email)}.%20I%20confirm%20I%20am%20the%20account%20owner.`}
                  className={text === email ? 'btn-danger text-xs' : 'btn-danger text-xs pointer-events-none opacity-40'}
                >
                  Email support to continue
                </a>
                <button onClick={() => { setConfirm(false); setText(''); }} className="btn-ghost text-xs">Cancel</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
