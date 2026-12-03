'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

export default function ResetPasswordPage() {
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    // The recovery link lands here with a session in the URL fragment, which
    // supabase-js exchanges automatically.
    supabase.auth.getSession().then(({ data }) => {
      setHasSession(!!data.session);
      setReady(true);
    });
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 10) return setError('Use at least 10 characters.');
    if (password !== confirm) return setError('Passwords do not match.');

    setBusy(true);
    const supabase = createSupabaseBrowserClient();
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (updateError) return setError(updateError.message);
    setDone(true);
  }

  if (!ready) return <div className="skeleton h-64 w-full" />;

  if (!hasSession) {
    return (
      <div className="text-center">
        <h1 className="text-[24px] font-semibold tracking-tight text-white">Link expired</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">
          This reset link is no longer valid. Request a fresh one — links are single-use and expire
          quickly.
        </p>
        <Link href="/forgot-password" className="btn-primary mt-7 w-full">Request a new link</Link>
      </div>
    );
  }

  if (done) {
    return (
      <div className="text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-emerald-500/25 bg-emerald-500/10">
          <CheckCircle2 className="h-6 w-6 text-emerald-400" />
        </div>
        <h1 className="mt-6 text-[24px] font-semibold tracking-tight text-white">Password updated</h1>
        <p className="mt-3 text-sm text-slate-400">
          Your new password is active. Other sessions have been kept separate — sign in again to be safe.
        </p>
        <Link href="/dashboard" className="btn-primary mt-7 w-full">Continue to dashboard</Link>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-[26px] font-semibold tracking-tight text-white">Choose a new password</h1>
      <p className="mt-2 text-sm text-slate-400">Make it long, and different from other sites.</p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        {error && (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-3 text-[13px] text-red-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div>
          <label htmlFor="password" className="label">New password</label>
          <input id="password" type="password" required autoComplete="new-password" className="input"
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div>
          <label htmlFor="confirm" className="label">Confirm password</label>
          <input id="confirm" type="password" required autoComplete="new-password" className="input"
            value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <button type="submit" disabled={busy} className="btn-primary w-full py-2.5">
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Updating…</> : 'Update password'}
        </button>
      </form>
    </>
  );
}
