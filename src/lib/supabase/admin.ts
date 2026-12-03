import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { publicEnv } from '@/lib/env';
import { secretKey } from '@/lib/env.server';

let cached: SupabaseClient | null = null;

/**
 * Secret-key (service role) client. Bypasses RLS, therefore it is only ever constructed on
 * the server, inside route handlers, and every call site must independently
 * prove ownership with an explicit `.eq('owner_id', user.id)` filter.
 *
 * Never import this from a Client Component.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  if (cached) return cached;
  cached = createClient(publicEnv.supabaseUrl, secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}
