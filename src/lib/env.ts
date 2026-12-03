/**
 * Environment access.
 *
 * `publicEnv` is safe for both server and browser bundles: it reads only
 * NEXT_PUBLIC_* variables, which Next.js inlines at build time.
 *
 * Server-only secrets live in `src/lib/env.server.ts`, which imports node:fs.
 * Keeping them in a separate module means a Client Component can never pull a
 * Node built-in (or a secret key) into the browser bundle.
 */
function requirePublic(key: string, value: string | undefined): string {
  if (!value) {
    throw new Error(
      `${key} is not set. Add it to .env.local for development, or to the project environment variables in Vercel.`,
    );
  }
  return value;
}

/** Reads the first non-empty variable. Lets one code path serve both key formats. */
function firstOf(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  return undefined;
}

export const publicEnv = {
  get supabaseUrl() {
    return requirePublic('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL);
  },
  /**
   * Publishable client key. Two formats are supported:
   *   - `sb_publishable_…`  (current — Supabase's new API key system)
   *   - `eyJ…`              (legacy anon JWT, kept so older deployments boot)
   * Both are safe to ship to the browser; RLS is what actually protects data.
   */
  get supabasePublishableKey() {
    return requirePublic(
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY)',
      firstOf('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'),
    );
  },
  /** JWKS endpoint used to verify Supabase-issued JWTs offline (Phase 2 gateway agent). */
  get supabaseJwksUrl() {
    return firstOf('SUPABASE_JWKS_URL') ?? undefined;
  },
  get appUrl() {
    return process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  },
};
