import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { publicEnv } from '@/lib/env';

/**
 * Supabase client bound to the incoming request's cookie session.
 * Always uses the *publishable* key + the user's JWT, so every query is subject to
 * Row Level Security. This is the only client the web app uses for data.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();

  return createServerClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options?: CookieOptions }[]) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Called from a Server Component render: safe to ignore because
          // middleware refreshes the session cookies on every request.
        }
      },
    },
  });
}

/** Returns the authenticated user or null. Never throws. */
export async function getSessionUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error) return null;
  return user;
}

/**
 * Supabase client bound to a caller-supplied JWT instead of a cookie session.
 *
 * This exists so the versioned REST API is usable by non-browser clients
 * (the gateway agent, and later the Tauri desktop and Flutter mobile apps).
 * It keeps RLS intact: the Auth header carries the *user's* access token with
 * the publishable key, exactly as the cookie client does.
 *
 * Never pass a service/secret key here.
 */
export function createSupabaseTokenClient(accessToken: string) {
  const { createClient } = require('@supabase/supabase-js') as typeof import('@supabase/supabase-js');
  return createClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
