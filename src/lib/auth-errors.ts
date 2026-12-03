/**
 * Maps Supabase Auth errors to messages a person can act on.
 *
 * Why this exists: the raw payloads are developer-facing and, in the worst
 * case, actively misleading. The default Supabase project sends confirmation
 * mail through a shared SMTP service with a very low allowance, so a real
 * signup can fail with "email rate limit exceeded" — which reads like the user
 * did something wrong when in fact the server could not send mail.
 *
 * Rules:
 *   - never surface a raw JSON blob or an error_code to the user
 *   - never tell someone their account does not exist (enumeration)
 *   - always say what to do next
 */

export interface MappedAuthError {
  message: string;
  /** True when retrying immediately is pointless without operator action. */
  operatorAction?: boolean;
}

interface RawAuthError {
  message?: string;
  code?: string;
  error_code?: string;
  status?: number;
}

/** Supabase rejects these domains outright; catch it before hitting the API. */
const DISALLOWED_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'invalid',
  'localhost',
]);

export function validateEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (!email) return 'Enter your email address.';
  // Deliberately permissive: the server is the authority on deliverability.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return "That doesn't look like an email address. Check for a typo.";
  }
  const domain = email.split('@')[1] ?? '';
  if (DISALLOWED_DOMAINS.has(domain)) {
    return 'Please use a real email address — example and test domains are blocked.';
  }
  return null;
}

export function mapAuthError(err: unknown, context: 'signup' | 'login' | 'reset'): MappedAuthError {
  const e = (err ?? {}) as RawAuthError;
  const msg = (e.message ?? '').toLowerCase();
  const code = (e.code ?? e.error_code ?? '').toLowerCase();
  const status = e.status ?? 0;

  // ---- email could not be sent (server-side, not the user's fault) --------
  if (
    status === 429 ||
    code.includes('over_email_send_rate_limit') ||
    msg.includes('email rate limit') ||
    msg.includes('email send rate limit')
  ) {
    return {
      message:
        'We could not send the confirmation email: the mail service is temporarily over its limit. ' +
        'Your details were not saved. Please try again in about an hour, or contact support if it persists.',
      operatorAction: true,
    };
  }
  if (code.includes('over_request_rate_limit') || msg.includes('too many requests')) {
    return { message: 'Too many attempts. Please wait a minute and try again.' };
  }

  // ---- address problems --------------------------------------------------
  if (code.includes('email_address_invalid') || msg.includes('is invalid')) {
    return {
      message:
        'That email address was rejected. Please use a different one — example and test domains do not work.',
    };
  }
  if (code.includes('email_exists') || msg.includes('already registered') || msg.includes('already exists')) {
    return {
      message:
        'An account with this email already exists. Sign in instead, or use “Forgot password” if you cannot recall it.',
    };
  }
  if (code.includes('email_not_confirmed') || msg.includes('not confirmed')) {
    return {
      message:
        'This account is not confirmed yet. Open the link in your confirmation email, or ask support to resend it.',
    };
  }

  // ---- password problems -------------------------------------------------
  if (code.includes('weak_password') || msg.includes('password should be') || msg.includes('weak')) {
    return {
      message: 'That password is too weak. Use at least 10 characters with letters and numbers.',
    };
  }
  if (code.includes('invalid_credentials') || msg.includes('invalid login')) {
    return { message: 'That email and password combination is not correct.' };
  }

  // ---- provider / config problems ---------------------------------------
  if (code.includes('email_provider_disabled') || msg.includes('provider is disabled')) {
    return {
      message:
        'Email sign-in is currently disabled for this project. Please contact support.',
      operatorAction: true,
    };
  }
  if (code.includes('signup_disabled') || msg.includes('signups not allowed')) {
    return {
      message: 'New signups are temporarily closed. Please contact support.',
      operatorAction: true,
    };
  }
  if (status >= 500 || msg.includes('unexpected_failure') || msg.includes('database error')) {
    return {
      message: 'The service is having a problem on our side. Please try again in a moment.',
      operatorAction: true,
    };
  }
  if (msg.includes('fetch') || msg.includes('network') || msg.includes('failed to fetch')) {
    return { message: 'Could not reach the service. Check your connection and try again.' };
  }

  // ---- fallback ----------------------------------------------------------
  // Never echo the raw payload: it can include error_codes and provider detail.
  const fallback: Record<typeof context, string> = {
    signup: 'We could not create your account. Please check your details and try again.',
    login: 'We could not sign you in. Please check your details and try again.',
    reset: 'We could not send the reset email. Please try again shortly.',
  };
  return { message: fallback[context] };
}

/** Client-side password policy, kept in sync with the copy on the form. */
export function passwordProblem(password: string): string | null {
  if (password.length < 10) return 'Use at least 10 characters.';
  if (!/[a-zA-Z]/.test(password)) return 'Include at least one letter.';
  if (!/[0-9]/.test(password)) return 'Include at least one number.';
  return null;
}
