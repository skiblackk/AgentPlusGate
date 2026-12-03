/**
 * Environment access.
 *
 * `publicEnv` is safe for both server and browser bundles: it reads only
 * NEXT_PUBLIC_* variables, which Next.js inlines at build time.
 *
 * Server-only secrets live in `src/lib/env.server.ts`, which imports node:fs.
 * Keeping them in a separate module means a Client Component can never pull a
 * Node built-in (or a service key) into the browser bundle.
 */
function requirePublic(key: string, value: string | undefined): string {
  if (!value) {
    throw new Error(
      `${key} is not set. Add it to .env.local for development, or to the project environment variables in Vercel.`,
    );
  }
  return value;
}

export const publicEnv = {
  get supabaseUrl() {
    return requirePublic('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL);
  },
  get supabaseAnonKey() {
    return requirePublic('NEXT_PUBLIC_SUPABASE_ANON_KEY', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  },
  get appUrl() {
    return process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  },
};
