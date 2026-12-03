import { NextResponse } from 'next/server';
import {
  createSupabaseServerClient,
  createSupabaseTokenClient,
} from '@/lib/supabase/server';
import type { ApiFailure, ApiResult } from '@/lib/types';

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ ok: true, data }, { status });
}

export function fail(code: string, message: string, status = 400, details?: unknown) {
  const body: ApiFailure = { ok: false, error: { code, message, details } };
  return NextResponse.json(body, { status });
}

/** Wraps a handler so thrown ApiErrors become clean, consistent responses. */
export function handler<A extends unknown[]>(
  fn: (...args: A) => Promise<Response>,
) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof ApiError) {
        return fail(e.code, e.message, e.status, e.details);
      }
      const message = e instanceof Error ? e.message : 'unexpected error';
      // Never echo internals such as SQL text or keys to the client.
      console.error('[api] unhandled', message);
      return fail('internal_error', 'Something went wrong. Please try again.', 500);
    }
  };
}

export interface AuthContext {
  userId: string;
  email: string | null;
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  /** How the caller proved identity. Useful for auditing. */
  via: 'cookie' | 'bearer';
}

/**
 * Requires a valid session; throws 401 otherwise.
 *
 * Accepts either:
 *   - the browser session cookie set by @supabase/ssr, or
 *   - `Authorization: Bearer <user access token>` for non-browser clients.
 *
 * Both paths query through a publishable-key client, so Row Level Security
 * applies identically. A Bearer token is verified with Supabase Auth before it
 * is trusted; it is never decoded client-side and taken at face value.
 */
export async function requireUser(): Promise<AuthContext> {
  const authHeader = (await import('next/headers')).headers().then((h) => h.get('authorization'));
  const header = await authHeader;

  if (header && header.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    if (token.length < 20) {
      throw new ApiError('unauthenticated', 'You must be signed in to do that.', 401);
    }
    const scoped = createSupabaseTokenClient(token);
    const {
      data: { user },
      error,
    } = await scoped.auth.getUser(token);
    if (error || !user) {
      throw new ApiError('unauthenticated', 'You must be signed in to do that.', 401);
    }
    return { userId: user.id, email: user.email ?? null, supabase: scoped as never, via: 'bearer' };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    throw new ApiError('unauthenticated', 'You must be signed in to do that.', 401);
  }
  return { userId: user.id, email: user.email ?? null, supabase, via: 'cookie' };
}

/**
 * Fixed-window rate limiter backed by Postgres (gate_rate_limits).
 * Fails closed: if the limiter cannot be consulted we reject the request.
 */
export async function rateLimit(
  bucket: string,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const { createSupabaseAdminClient } = await import('@/lib/supabase/admin');
  const admin = createSupabaseAdminClient();
  const windowStart = new Date(
    Math.floor(Date.now() / (windowSeconds * 1000)) * windowSeconds * 1000,
  ).toISOString();

  const { data, error } = await admin.rpc('gate_rate_limit_hit', {
    p_bucket: bucket,
    p_key: key,
    p_window_start: windowStart,
  });

  if (error) {
    // The RPC may not exist in an older environment; do not fail open silently.
    console.warn('[rate-limit] unavailable', error.message);
    throw new ApiError('rate_limit_unavailable', 'Service temporarily unavailable.', 503);
  }
  if (typeof data === 'number' && data > limit) {
    throw new ApiError('rate_limited', 'Too many requests. Please slow down.', 429);
  }
}

/** Simple RFC-ish request id so support can correlate logs. */
export function requestId(): string {
  return crypto.randomUUID();
}

export type { ApiResult };
