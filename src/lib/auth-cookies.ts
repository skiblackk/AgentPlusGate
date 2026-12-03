import 'server-only';
import type { ResponseCookie } from 'next/dist/compiled/@edge-runtime/cookies';

/**
 * Writing the @supabase/ssr session cookie from a route handler.
 *
 * Why: the alternative is running Supabase's client in the browser purely to
 * call `setSession`, which pulls a large JS bundle onto a page a first-time
 * visitor is already waiting on. Doing it here keeps the register page free of
 * that dependency and saves a round trip.
 *
 * Format (must match @supabase/ssr exactly, or the session is invisible to the
 * server-side client):
 *   name  = sb-<project-ref>-auth-token
 *   value = "base64-" + base64url(JSON.stringify(session))
 * Chunked into 3180-byte pieces, again matching the library.
 */

const CHUNK_SIZE = 3180;

export function projectRefFromUrl(supabaseUrl: string): string {
  try {
    return new URL(supabaseUrl).hostname.split('.')[0] ?? 'project';
  } catch {
    return 'project';
  }
}

export interface SessionPayload {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
  user?: unknown;
}

export function buildSessionCookies(
  payload: SessionPayload,
  supabaseUrl: string,
): { name: string; value: string; options: Partial<ResponseCookie> }[] {
  const ref = projectRefFromUrl(supabaseUrl);
  const base = `sb-${ref}-auth-token`;

  const encoded =
    'base64-' +
    Buffer.from(JSON.stringify(payload), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

  const options: Partial<ResponseCookie> = {
    path: '/',
    sameSite: 'lax',
    // Secure in production; localhost over http still needs to work for dev.
    secure: process.env.NODE_ENV === 'production',
    httpOnly: false, // the browser client must be able to read it
    maxAge: 60 * 60 * 24 * 7,
  };

  if (encoded.length <= CHUNK_SIZE) {
    return [{ name: base, value: encoded, options }];
  }

  const chunks: { name: string; value: string; options: Partial<ResponseCookie> }[] = [];
  for (let i = 0; i * CHUNK_SIZE < encoded.length; i++) {
    chunks.push({
      name: `${base}.${i}`,
      value: encoded.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE),
      options,
    });
  }
  return chunks;
}
