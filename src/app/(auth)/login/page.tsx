'use client';

import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import { validateEmail } from '@/lib/auth-errors';

function LoginForm() {
  const params = useSearchParams();
  const next = params.get('next') ?? '/dashboard';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const emailIssue = validateEmail(email);
    if (emailIssue) return setError(emailIssue);
    setBusy(true);

    // One request to our own API instead of loading the Supabase client here.
    // The endpoint sets the session cookies and answers with where to go.
    let res: Response;
    try {
      res = await fetch('/api/v1/auth/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password, next }),
      });
    } catch {
      setError('We could not reach the server. Check your connection and try again.');
      setBusy(false);
      return;
    }

    const payload = (await res.json().catch(() => null)) as
      | { ok: true; data?: { next?: string } }
      | { ok: false; error?: { message?: string } }
      | null;

    if (!res.ok || !payload || payload.ok !== true) {
      // Messages are written server-side and already actionable; never show a
      // raw provider payload, and never reveal whether the account exists.
      setError(
        (payload && payload.ok === false && payload.error?.message) ||
          'We could not sign you in. Please try again.',
      );
      setBusy(false);
      return;
    }

    const dest =
      payload.data?.next && payload.data.next.startsWith('/') ? payload.data.next : next;
    // A full navigation, not a client route change: it guarantees the browser
    // sends the cookies the server just set on the very next request.
    window.location.assign(dest.startsWith('/') ? dest : '/dashboard');
  }

  return (
    <>
      <h1 className="text-[26px] font-semibold tracking-tight text-white">Welcome back</h1>
      <p className="mt-2 text-sm text-slate-400">
        Sign in to reach your networks and gateways.
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-3 text-[13px] text-red-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label htmlFor="email" className="label">Email address</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            className="input"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div>
          <div className="flex items-baseline justify-between">
            <label htmlFor="password" className="label">Password</label>
            <Link href="/forgot-password" className="mb-1.5 text-xs text-cyan-300 hover:text-cyan-200">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              id="password"
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              required
              className="input pr-11"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 transition hover:text-slate-300"
            >
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <button type="submit" disabled={busy} className="btn-primary w-full py-2.5">
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Signing in…</> : 'Sign in'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-slate-500">
        New to AgentPlus Gate?{' '}
        <Link href="/register" className="link font-medium">Create an account</Link>
      </p>
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="skeleton h-72 w-full" />}>
      <LoginForm />
    </Suspense>
  );
}
