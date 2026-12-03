import 'server-only';

/**
 * Server-only environment access. Importing this from a Client Component is a
 * build-time error thanks to `server-only`.
 *
 * A local `.env.local` fallback keeps the workspace runnable without exporting
 * variables in every shell; in deployment these come from Vercel's encrypted
 * environment variables.
 */
function readDotEnvLocal(key: string): string | undefined {
  if (process.env.NODE_ENV === 'production') return undefined;
  try {
    // Node built-in, only ever loaded on the server.
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const raw = readFileSync('.env.local', 'utf8');
    const line = raw.split('\n').find((l) => l.trim().startsWith(`${key}=`));
    return line?.slice(key.length + 1).trim();
  } catch {
    return undefined;
  }
}

function firstOf(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name] ?? readDotEnvLocal(name);
    if (value) return value;
  }
  return undefined;
}

function required(names: string[], label: string): string {
  const value = firstOf(...names);
  if (!value) {
    throw new Error(`Missing server-only environment variable ${label}.`);
  }
  return value;
}

/**
 * Secret/admin key. Supports both Supabase formats:
 *   - `sb_secret_…` (current — new API key system)
 *   - `eyJ…`        (legacy service_role JWT)
 * Either one bypasses RLS, so this must never reach the browser.
 */
export function secretKey(): string {
  return required(
    ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'],
    'SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)',
  );
}

/** JWKS endpoint for verifying Supabase-issued JWTs. Consumed starting Phase 2. */
export function supabaseJwksUrl(): string | undefined {
  return firstOf('SUPABASE_JWKS_URL');
}

export function gatewaySharedSecret(): string | undefined {
  return firstOf('GATEWAY_SHARED_SECRET');
}
