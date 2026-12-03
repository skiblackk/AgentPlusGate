'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { mapAuthError, passwordProblem, validateEmail } from '@/lib/auth-errors';

const countries = [
  'Kenya', 'Uganda', 'Tanzania', 'Rwanda', 'Nigeria', 'South Africa', 'Egypt',
  'United Kingdom', 'United States', 'Canada', 'Germany', 'Netherlands', 'France',
  'India', 'United Arab Emirates', 'Australia', 'Other',
];

export default function RegisterPage() {
  const [form, setForm] = useState({ full_name: '', email: '', password: '', country: 'Kenya' });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | 'confirm' | 'signedin'>(null);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  // Advisory only: the buttons are not blocked on this. The server enforces the
  // real policy, and the account is not created until it agrees.
  const strength = passwordScore(form.password);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (form.full_name.trim().length < 2) return setError('Please enter your full name.');

    const emailIssue = validateEmail(form.email);
    if (emailIssue) return setError(emailIssue);

    const pwIssue = passwordProblem(form.password);
    if (pwIssue) return setError(pwIssue);

    setBusy(true);

    // 1. Create the account server-side, so sign-up does not depend on the
    //    project's outbound mail allowance.
    let signup: { ok: boolean; error?: { message: string; code?: string }; data?: unknown };
    try {
      const res = await fetch('/api/v1/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.email.trim(),
          password: form.password,
          full_name: form.full_name.trim(),
          country: form.country,
        }),
      });
      signup = await res.json();
    } catch {
      setError('Could not reach the service. Check your connection and try again.');
      setBusy(false);
      return;
    }

    if (!signup.ok) {
      // If the deployment is configured for native confirmation, fall back to it.
      if (signup.error?.code === 'use_native_signup') {
        const supabase = createSupabaseBrowserClient();
        const { data, error: nativeError } = await supabase.auth.signUp({
          email: form.email.trim(),
          password: form.password,
          options: {
            data: { full_name: form.full_name.trim(), country: form.country },
            emailRedirectTo: `${window.location.origin}/dashboard`,
          },
        });
        if (nativeError) {
          const mapped = mapAuthError(nativeError, 'signup');
          setError(mapped.message);
          setBlocked(Boolean(mapped.operatorAction));
          setBusy(false);
          return;
        }
        if (data.session) {
          setDone('signedin');
          window.location.assign('/onboarding');
        } else {
          setDone('confirm');
        }
        setBusy(false);
        return;
      }

      const mapped = signup.error?.message
        ? { message: signup.error.message, operatorAction: false }
        : mapAuthError(null, 'signup');
      setError(mapped.message);
      setBusy(false);
      return;
    }

    // 2. Establish the session. The API already returned one, so normally this
    //    is a local write with no network hop; the fallback exists only in case
    //    the server could not mint it.
    const supabase = createSupabaseBrowserClient();
    const issued = (signup.data as { session?: { access_token: string; refresh_token: string } })
      ?.session;

    let signInError = null as null | Awaited<
      ReturnType<typeof supabase.auth.signInWithPassword>
    >['error'];

    if (issued?.access_token && issued.refresh_token) {
      const { error: setErr } = await supabase.auth.setSession({
        access_token: issued.access_token,
        refresh_token: issued.refresh_token,
      });
      signInError = setErr;
    }

    if (!issued?.access_token || signInError) {
      const { error } = await supabase.auth.signInWithPassword({
        email: form.email.trim(),
        password: form.password,
      });
      signInError = error;
    }

    if (signInError) {
      const mapped = mapAuthError(signInError, 'signup');
      setError(
        `Your account was created, but we could not sign you in automatically. ${mapped.message}`,
      );
      setBusy(false);
      return;
    }

    setDone('signedin');
    window.location.assign('/onboarding');
    setBusy(false);
  }

  if (done) {
    return (
      <div className="text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-emerald-500/25 bg-emerald-500/10">
          <CheckCircle2 className="h-6 w-6 text-emerald-400" />
        </div>
        <h1 className="mt-6 text-[24px] font-semibold tracking-tight text-white">Check your inbox</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">
          We sent a confirmation link to <strong className="text-slate-200">{form.email}</strong>.
          Open it to activate your account, then come back and sign in.
        </p>
        <Link href="/login" className="btn-secondary mt-7 w-full">Back to sign in</Link>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-[26px] font-semibold tracking-tight text-white">Create your account</h1>
      <p className="mt-2 text-sm text-slate-400">
        Free to start. One account covers your web, desktop and mobile apps.
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        {error && (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-3 text-[13px] text-red-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {blocked && (
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-3 text-[12px] leading-relaxed text-slate-400">
            Nothing was charged and no partial account was created. If this keeps happening, contact
            support with the time you tried — the problem is on our side, not yours.
          </div>
        )}

        <div>
          <label htmlFor="full_name" className="label">Full name</label>
          <input id="full_name" className="input" required autoComplete="name"
            placeholder="Amina Yusuf" value={form.full_name} onChange={set('full_name')} />
        </div>

        <div>
          <label htmlFor="email" className="label">Email address</label>
          <input id="email" type="email" className="input" required autoComplete="email"
            placeholder="you@example.com" value={form.email} onChange={set('email')} />
        </div>

        <div>
          <label htmlFor="country" className="label">Home country</label>
          <select id="country" className="input" value={form.country} onChange={set('country')}>
            {countries.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        <div>
          <label htmlFor="password" className="label">Password</label>
          <input id="password" type="password" className="input" required autoComplete="new-password"
            placeholder="At least 10 characters" value={form.password} onChange={set('password')} />
          <div className="mt-2 flex gap-1.5" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={
                i < strength
                  ? strength <= 1 ? 'h-1 flex-1 rounded-full bg-red-400'
                    : strength === 2 ? 'h-1 flex-1 rounded-full bg-amber-400'
                    : strength === 3 ? 'h-1 flex-1 rounded-full bg-cyan-400'
                    : 'h-1 flex-1 rounded-full bg-emerald-400'
                  : 'h-1 flex-1 rounded-full bg-white/10'
              } />
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            Use 10+ characters. Add a number or symbol for a stronger score.
          </p>
        </div>

        <p className="text-[11px] leading-relaxed text-slate-500">
          By creating an account you agree to use AgentPlus Gate only on networks you own or are
          authorised to manage, and to our acceptable-use terms.
        </p>

        <button type="submit" disabled={busy} className="btn-primary w-full py-2.5">
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Creating account…</> : 'Create account'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-slate-500">
        Already registered? <Link href="/login" className="link font-medium">Sign in</Link>
      </p>
    </>
  );
}

/** 0–4 score used by the strength meter and the submit guard. */
function passwordScore(pw: string): number {
  if (!pw) return 0;
  let s = 0;
  if (pw.length >= 10) s++;
  if (pw.length >= 14) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(s, 4);
}
