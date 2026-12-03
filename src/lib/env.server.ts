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

function required(key: string): string {
  const value = process.env[key] ?? readDotEnvLocal(key);
  if (!value) {
    throw new Error(`Missing server-only environment variable ${key}.`);
  }
  return value;
}

export function serviceRoleKey(): string {
  return required('SUPABASE_SERVICE_ROLE_KEY');
}

export function gatewaySharedSecret(): string | undefined {
  return process.env.GATEWAY_SHARED_SECRET ?? readDotEnvLocal('GATEWAY_SHARED_SECRET');
}
