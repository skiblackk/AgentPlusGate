import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { publicEnv } from '@/lib/env';

/**
 * Session refresh + route protection.
 *
 * Protected:      /dashboard/*  /onboarding
 * Auth-only-ish:  /login /register /forgot-password /reset-password
 * Public:         / and docs/marketing pages
 */
const PROTECTED = ['/dashboard', '/onboarding'];
const AUTH_PAGES = ['/login', '/register', '/forgot-password', '/reset-password'];

/**
 * Performance design note.
 *
 * The obvious implementation refreshes the Supabase session on every matched
 * request. That costs one round trip to Supabase Auth per navigation — from
 * Nairobi to an EU region that is hundreds of milliseconds added to *every*
 * page, including the public marketing page and the sign-up form.
 *
 * So the expensive work is done only where it changes an outcome:
 *   - the public landing page: no Supabase call at all
 *   - auth pages: only when a session cookie exists (to bounce signed-in users)
 *   - protected pages: always, because the answer decides access
 *
 * Everything else is a pass-through that only touches headers.
 */
function hasSessionCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((c) => c.name.startsWith('sb-') && c.name.includes('auth-token'));
}

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { pathname, search } = request.nextUrl;

  const isProtected = PROTECTED.some((p) => pathname.startsWith(p));
  const isAuthPage = AUTH_PAGES.some((p) => pathname === p);

  // Fast paths: no Supabase call.
  if (!isProtected && !isAuthPage) {
    if (pathname.startsWith('/api/')) {
      response.headers.set('Cache-Control', 'no-store, max-age=0');
    }
    return response;
  }
  if (isAuthPage && !hasSessionCookie(request)) {
    return response;
  }

  const supabase = createServerClient(
    publicEnv.supabaseUrl,
    publicEnv.supabasePublishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && isProtected) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  if (user && isAuthPage) {
    const url = request.nextUrl.clone();
    url.pathname = '/dashboard';
    url.search = '';
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
