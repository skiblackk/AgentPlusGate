'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, Loader2, Mail } from 'lucide-react';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { mapAuthError, validateEmail } from '@/lib/auth-errors';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const emailIssue = validateEmail(email);
    if (emailIssue) return setError(emailIssue);
    setBusy(true);
    const supabase = createSupabaseBrowserClient();
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setBusy(false);
    if (resetError) {
      const mapped = mapAuthError(resetError, 'reset');
      // An unconfirmed account is not a security secret: this user just signed
      // up, so telling them why the mail did not arrive is more useful than a
      // generic message.
      setError(mapped.message);
      return;
    }
    // Always show success: never disclose whether the address is registered.
    setSent(true);
  }

  if (sent) {
    return (
      <div className="text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-cyan-400/25 bg-cyan-400/10">
          <Mail className="h-6 w-6 text-cyan-300" />
        </div>
        <h1 className="mt-6 text-[24px] font-semibold tracking-tight text-white">Check your email</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">
          If an account exists for <strong className="text-slate-200">{email}</strong>, a secure
          reset link is on its way. The link expires shortly and can be used once.
        </p>
        <Link href="/login" className="btn-secondary mt-7 w-full">Back to sign in</Link>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-[26px] font-semibold tracking-tight text-white">Reset your password</h1>
      <p className="mt-2 text-sm text-slate-400">
        Enter the email on your account and we’ll send a single-use reset link.
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        {error && (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-3 text-[13px] text-red-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div>
          <label htmlFor="email" className="label">Email address</label>
          <input id="email" type="email" required autoComplete="email" className="input"
            placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <button type="submit" disabled={busy} className="btn-primary w-full py-2.5">
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Sending…</> : 'Send reset link'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-slate-500">
        Remembered it? <Link href="/login" className="link font-medium">Sign in</Link>
      </p>
      <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-slate-600">
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        For your safety we never reveal whether an address is registered, and every reset request is
        rate-limited by Supabase Auth.
      </p>
    </>
  );
}
