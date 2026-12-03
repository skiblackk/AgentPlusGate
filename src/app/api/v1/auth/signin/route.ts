import { NextResponse } from 'next/server';
import { z } from 'zod';
import { fail, handler } from '@/lib/api';
import { buildSessionCookies, type SessionPayload } from '@/lib/auth-cookies';
import { publicEnv } from '@/lib/env';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { clientIp, hitTwo, windowStart } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/auth/signin
 *
 * Why signing in here rather than in the browser:
 *
 * The login page used to import @supabase/supabase-js, which put ~810 KB of
 * JavaScript in front of a form with two fields — a first-time visitor on a
 * phone on a slow link downloads all of it before anything is usable. The
 * session also had to be written by the browser afterwards.
 *
 * This endpoint does the same work with one request: exchange the credentials
 * for a token pair, write the session cookies the server and the app already
 * understand, and return nothing but the outcome. The login page now ships
 * without the Supabase client at all.
 *
 * It is not a shortcut around Supabase's checks: the token grant is the same
 * Auth endpoint the browser client calls, with the same publishable key, so
 * password verification, email confirmation and account state are all decided
 * by Supabase exactly as before.
 */

const SigninBody = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
});

interface TokenGrantSuccess {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
  user?: unknown;
}

interface TokenGrantError {
  error?: string;
  error_code?: string;
  error_description?: string;
  msg?: string;
  message?: string;
}

export const POST = handler(async (req: Request) => {
  const body0 = await req.json().catch(() => null);

  const parsed = SigninBody.safeParse(body0);
  if (!parsed.success) {
    // Deliberately one message for both fields: whether an address is
    // registered is not something this endpoint should reveal.
    return fail('invalid_credentials', 'Enter your email address and password.', 422);
  }
  const { email, password } = parsed.data;

  const ip = clientIp(req);

  // Limits are asymmetric on purpose:
  //   per IP, 40/minute — generous, because whole neighbourhoods share one
  //   address behind carrier-grade NAT and a tight cap would lock them out.
  //   per account+IP, 10/hour — low enough to make guessing pointless, high
  //   enough that a person who mistypes twice is never blocked.
  const limit = await hitTwo(
    createSupabaseAdminClient(),
    { bucket: 'auth:signin:ip', key: ip, windowStart: windowStart('minute'), limit: 40 },
    {
      bucket: 'auth:signin:email',
      key: `${email}|${ip}`,
      windowStart: windowStart('hour'),
      limit: 10,
    },
  );
  if (!limit) {
    return fail('rate_limit_unavailable', 'Service temporarily unavailable.', 503);
  }
  if (limit.exceeded) {
    return fail(
      'rate_limited',
      `Too many sign-in attempts. Try again in a few minutes, or reset your password.`,
      429,
    );
  }

  let res: Response;
  try {
    res = await fetch(`${publicEnv.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: publicEnv.supabasePublishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
      // Never leave someone staring at a spinner because Auth is slow.
      signal: AbortSignal.timeout(9000),
    });
  } catch {
    return fail(
      'service_unavailable',
      'We could not reach the sign-in service. Please try again.',
      503,
    );
  }

  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as TokenGrantError;
    const reason = (
      payload.error_code ??
      payload.error ??
      payload.msg ??
      payload.message ??
      payload.error_description ??
      ''
    ).toLowerCase();

    if (reason.includes('email_not_confirmed') || reason.includes('not confirmed')) {
      return fail(
        'email_not_confirmed',
        'Confirm your email address first — check your inbox for the link.',
        403,
      );
    }
    if (res.status === 429 || reason.includes('rate limit')) {
      return fail('rate_limited', 'Too many attempts. Please wait a minute and try again.', 429);
    }
    if (
      res.status === 400 ||
      res.status === 401 ||
      reason.includes('invalid') ||
      reason.includes('credentials')
    ) {
      // Same message for "no such account" and "wrong password": signing in
      // must not become a way to discover who has an account here.
      return fail('invalid_credentials', 'Email or password is incorrect.', 401);
    }
    console.error('[auth/signin] token grant failed', { status: res.status, reason });
    return fail('signin_failed', 'We could not sign you in. Please try again.', 503);
  }

  const json = (await res.json()) as TokenGrantSuccess;
  const session: SessionPayload = {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    token_type: json.token_type ?? 'bearer',
    expires_in: json.expires_in,
    expires_at: json.expires_at ?? Math.floor(Date.now() / 1000) + (json.expires_in ?? 3600),
    user: json.user,
  };

  const next =
    typeof (body0 as { next?: unknown } | null)?.next === 'string' &&
    String((body0 as { next: string }).next).startsWith('/')
      ? String((body0 as { next: string }).next)
      : '/dashboard';

  const response = NextResponse.json(
    { ok: true, data: { signed_in: true, next } },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );

  for (const cookie of buildSessionCookies(session, publicEnv.supabaseUrl)) {
    response.cookies.set(cookie.name, cookie.value, cookie.options);
  }

  return response;
});
