import { NextResponse } from 'next/server';
import { z } from 'zod';
import { fail, handler, ok } from '@/lib/api';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { publicEnv } from '@/lib/env';
import { buildSessionCookies, type SessionPayload } from '@/lib/auth-cookies';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/auth/signup
 *
 * Server-side account creation.
 *
 * Why this exists instead of calling supabase.auth.signUp from the browser:
 * the project's default mailer is Supabase's shared SMTP, capped at a couple of
 * messages per hour. With email confirmation required, the third person to sign
 * up in an hour receives `429 over_email_send_rate_limit` and cannot create an
 * account at all — and the raw message reads like the user's fault.
 *
 * So registration does not depend on outbound email:
 *   - the account is created confirmed, with the service client,
 *   - the browser then signs in with email + password,
 *   - `email_verified` stays false in user metadata until a real verification
 *     flow (custom SMTP) exists, and the dashboard surfaces that honestly.
 *
 * Trade-off, stated plainly: without email verification someone could register
 * an address they do not own. That is why this is a development-stage decision,
 * it is recorded as an outstanding issue, and it must be replaced by a verified
 * flow before public launch.
 *
 * When `AUTH_USE_SUPABASE_CONFIRMATION=true` the endpoint refuses and the client
 * falls back to Supabase's native confirmation flow, so this can be switched
 * back on once SMTP is configured.
 */

const SignupBody = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(10).max(200),
  full_name: z.string().trim().min(2).max(80),
  country: z.string().trim().min(2).max(60).optional(),
});

/** Reserved domains Supabase itself rejects; refuse them with a clear message. */
const RESERVED = new Set(['example.com', 'example.org', 'example.net', 'test.com', 'invalid', 'localhost']);

function clientIp(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    req.headers.get('x-real-ip') ??
    'unknown'
  );
}

export const POST = handler(async (req: Request) => {
  // Per-hop timings, exposed as Server-Timing so latency can be attributed
  // from the outside instead of guessed at. Cheap: two numbers and a header.
  const t0 = performance.now();
  const marks: [string, number][] = [];
  const mark = (name: string) => marks.push([name, Math.round(performance.now() - t0)]);
  const timing = () => {
    const parts = marks.map(([n, ms]) => `${n};dur=${ms}`);
    parts.push(`total;dur=${Math.round(performance.now() - t0)}`);
    return parts.join(', ');
  };

  const admin = createSupabaseAdminClient();

  // Two limits, because either one alone is wrong:
  //   - per IP: generous (30/min). Many real users share one address behind
  //     carrier-grade NAT, so a tight IP cap would lock out whole neighbourhoods.
  //   - per email: tight (5/hour). This is the signal that actually matters for
  //     abuse, and it cannot be dodged by rotating source addresses.
  const minuteStart = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString();
  const hourStart = new Date(Math.floor(Date.now() / 3600000) * 3600000).toISOString();
  const ip = clientIp(req);

  // One round trip, two buckets. Both windows are fixed and independent:
  //   - per IP, 30/minute: generous on purpose, because many real users share
  //     one address behind carrier-grade NAT.
  //   - per address, 5/hour: the signal that matters for abuse and it cannot be
  //     dodged by rotating source IPs.
  const body0 = await req.json().catch(() => null);
  const emailForLimit =
    typeof (body0 as { email?: unknown } | null)?.email === 'string'
      ? String((body0 as { email: string }).email).trim().toLowerCase()
      : 'unknown';

  mark('pre');
  const { data: rl, error: rlErr } = await admin.rpc('gate_rate_limit_hit2', {
    p_bucket_a: 'auth:signup:ip',
    p_key_a: ip,
    p_window_a: minuteStart,
    p_limit_a: 30,
    p_bucket_b: 'auth:signup:email',
    p_key_b: `${emailForLimit}|${ip}`,
    p_window_b: hourStart,
    p_limit_b: 5,
  });
  mark('ratelimit');
  if (rlErr) return fail('rate_limit_unavailable', 'Service temporarily unavailable.', 503);
  const limits = (rl ?? {}) as { a_exceeded?: boolean; b_exceeded?: boolean };
  if (limits.a_exceeded) {
    return fail('rate_limited', 'Too many sign-up attempts. Please wait a minute.', 429);
  }
  if (limits.b_exceeded) {
    return fail('rate_limited', 'Too many attempts for this address. Please try again later.', 429);
  }

  const parsed = SignupBody.safeParse(body0);
  if (!parsed.success) {
    return fail('validation_failed', 'Please check your details and try again.', 422, {
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      })),
    });
  }

  const { email, password, full_name, country } = parsed.data;
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  if (RESERVED.has(domain)) {
    return fail(
      'email_address_invalid',
      'Please use a real email address — example and test domains are blocked.',
      422,
    );
  }

  if (process.env.AUTH_USE_SUPABASE_CONFIRMATION === 'true') {
    return fail(
      'use_native_signup',
      'This deployment requires email confirmation. Use the standard sign-up form.',
      409,
    );
  }

  const origin = process.env.NEXT_PUBLIC_APP_URL ?? 'https://agentplus-gate.vercel.app';

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    // Created confirmed so no mail has to be delivered to complete signup.
    email_confirm: true,
    user_metadata: {
      full_name,
      country: country ?? null,
      // Honest marker: the address was not proven by clicking a link.
      email_verified: false,
      signup_source: 'api',
    },
    app_metadata: { provider: 'email', providers: ['email'] },
  });

  mark('create_user');
  if (error) {
    const code = (error.code ?? '').toLowerCase();
    const msg = (error.message ?? '').toLowerCase();

    if (code.includes('email_exists') || msg.includes('already') || msg.includes('registered')) {
      return fail(
        'email_exists',
        'An account with this email already exists. Sign in instead, or reset your password.',
        409,
      );
    }
    if (code.includes('weak_password') || msg.includes('password')) {
      return fail(
        'weak_password',
        'That password is too weak. Use at least 10 characters with letters and numbers.',
        422,
      );
    }
    if (msg.includes('rate limit')) {
      return fail('rate_limited', 'Too many attempts. Please wait a minute.', 429);
    }

    console.error('[auth/signup] createUser failed', { code: error.code, message: error.message });
    return fail('signup_failed', 'We could not create your account. Please try again.', 500);
  }

  // The gate_handle_new_user trigger has already created the profile row.
  console.log('[auth/signup] created', { user_id: data.user?.id, via: origin });

  // Sign the user in here rather than making the browser do a second round trip
  // to Supabase Auth. From Nairobi that extra hop is several hundred
  // milliseconds of pure latency on a screen where the user is already waiting.
  // The token is the user's own session, identical to what the client would get.
  let session: SessionPayload | null = null;
  try {
    const tokenRes = await fetch(
      `${publicEnv.supabaseUrl}/auth/v1/token?grant_type=password`,
      {
        method: 'POST',
        headers: {
          apikey: publicEnv.supabasePublishableKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
        // Bound the extra hop so signup can never hang on it.
        signal: AbortSignal.timeout(8000),
      },
    );
    mark('token');
    if (tokenRes.ok) {
      const json = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        expires_at?: number;
        token_type?: string;
        user?: unknown;
      };
      if (json.access_token && json.refresh_token) {
        // The cookie must carry the same shape the browser and server clients
        // expect: an access token plus its expiry, and the user record, because
        // getUser() only treats the session as live when both are present.
        session = {
          access_token: json.access_token,
          refresh_token: json.refresh_token,
          token_type: json.token_type ?? 'bearer',
          expires_in: json.expires_in,
          expires_at: json.expires_at ?? Math.floor(Date.now() / 1000) + (json.expires_in ?? 3600),
          user: json.user ?? data.user ?? undefined,
        };
      }
    }
  } catch {
    // Non-fatal: the client falls back to signing in itself.
  }

  mark('session');

  const response = NextResponse.json(
    {
      ok: true,
      data: {
        user_id: data.user?.id ?? null,
        email,
        email_verified: false,
        // Tokens are written into cookies below, never into the JSON body, so
        // the register page does not need the Supabase client in the browser.
        signed_in: Boolean(session),
        next: '/onboarding',
        notice:
          'Account created. You can sign in immediately; we will verify your email address once mail delivery is configured.',
      },
    },
    {
      status: 201,
      headers: { 'Cache-Control': 'no-store', 'Server-Timing': timing() },
    },
  );

  if (session) {
    for (const cookie of buildSessionCookies(
      session,
      publicEnv.supabaseUrl,
    )) {
      response.cookies.set(cookie.name, cookie.value, cookie.options);
    }
  }

  return response;
});
