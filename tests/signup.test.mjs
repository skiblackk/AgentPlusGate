#!/usr/bin/env node
/**
 * Account-creation tests.
 *
 * Regression context: sign-up used to run entirely in the browser against
 * Supabase's shared SMTP, capped at 2 messages/hour. With confirmation required,
 * the third signup in an hour failed with `429 over_email_send_rate_limit` and
 * could never complete. These tests pin the behaviour that replaced it:
 *
 *   - account creation does not depend on outbound email
 *   - the new account can sign in immediately
 *   - duplicate email, weak password, reserved domain and bad payloads are
 *     rejected with actionable messages
 *   - repeated signups keep working (no mail quota to exhaust)
 *   - the error mapper never leaks raw provider payloads
 *
 * Usage:
 *   APP_URL=http://localhost:3200 SUPABASE_URL=... SUPABASE_SECRET_KEY=... \
 *   SUPABASE_PUBLISHABLE_KEY=... node tests/signup.test.mjs
 */
const APP = process.env.APP_URL ?? 'http://localhost:3200';
const SB = process.env.SUPABASE_URL;
const SECRET = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
const PUBLISHABLE = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;

if (!SB || !SECRET || !PUBLISHABLE) {
  console.error('Missing SUPABASE_URL / SUPABASE_SECRET_KEY / SUPABASE_PUBLISHABLE_KEY');
  process.exit(2);
}

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`PASS  ${name}${detail ? ` :: ${detail}` : ''}`);
  } else {
    fail++;
    failures.push(name);
    console.log(`FAIL  ${name}${detail ? ` :: ${detail}` : ''}`);
  }
}

const email = (tag) => `gate.${tag}.${Date.now()}.${Math.floor(Math.random() * 1e6)}@gmail.com`;

async function signup(body) {
  const res = await fetch(`${APP}/api/v1/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* empty */
  }
  return { status: res.status, json };
}

async function signIn(e, password) {
  const res = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: PUBLISHABLE, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: e, password }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const created = [];

/**
 * Clear this suite's own rate-limit buckets first.
 *
 * Without this the suite fails on its second run inside the same minute, which
 * would be a property of the test rather than of the product. Done with the
 * service key, exactly as an operator would.
 */
async function resetRateLimits() {
  for (const bucket of ['auth:signup:ip', 'auth:signup:email']) {
    await fetch(`${SB}/rest/v1/gate_rate_limits?bucket=eq.${encodeURIComponent(bucket)}`, {
      method: 'DELETE',
      headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}` },
    }).catch(() => {});
  }
}
const cleanup = async () => {
  for (const id of created) {
    await fetch(`${SB}/auth/v1/admin/users/${id}`, {
      method: 'DELETE',
      headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}` },
    }).catch(() => {});
  }
};

try {
  console.log(`\n=== AgentPlus Gate :: account creation (${APP}) ===\n`);
  await resetRateLimits();

  const password = 'Gate-Tester-2026!';
  const first = email('primary');

  // ---------------------------------------------------------------- happy path
  const a = await signup({ email: first, password, full_name: 'Amina Yusuf', country: 'Kenya' });
  check(
    'a new account can be created',
    a.status === 201 && a.json?.ok === true && a.json?.data?.user_id,
    `status=${a.status} user=${a.json?.data?.user_id}`,
  );
  if (a.json?.data?.user_id) created.push(a.json.data.user_id);

  check(
    'creation does not require an email to be delivered',
    a.json?.data?.email_verified === false,
    'account created confirmed but flagged unverified',
  );

  // ---------------------------------------------------- can sign in right away
  const s1 = await signIn(first, password);
  check(
    'the new account can sign in immediately',
    s1.status === 200 && Boolean(s1.json?.access_token),
    `status=${s1.status}`,
  );

  const token = s1.json?.access_token;
  if (token) {
    const prof = await fetch(`${APP}/api/v1/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const profBody = await prof.json().catch(() => null);
    check(
      'the new account has a working, RLS-scoped profile',
      prof.status === 200 && profBody?.data?.full_name === 'Amina Yusuf',
      `status=${prof.status} name=${profBody?.data?.full_name}`,
    );
  }

  // ------------------------------------------------------------- duplicates
  const dup = await signup({ email: first, password, full_name: 'Amina Yusuf' });
  check(
    'a duplicate email is refused with an actionable message',
    dup.status === 409 &&
      dup.json?.error?.code === 'email_exists' &&
      /sign in/i.test(dup.json?.error?.message ?? ''),
    `status=${dup.status} code=${dup.json?.error?.code}`,
  );

  // ------------------------------------------------------------------ domain
  const reserved = await signup({
    email: `someone.${Date.now()}@example.com`,
    password,
    full_name: 'Test Person',
  });
  check(
    'reserved example.com addresses are refused up front',
    reserved.status === 422 && reserved.json?.error?.code === 'email_address_invalid',
    `status=${reserved.status} code=${reserved.json?.error?.code}`,
  );

  // ---------------------------------------------------------------- password
  const weak = await signup({ email: email('weak'), password: 'short1', full_name: 'Weak Pass' });
  check(
    'a password under 10 characters is refused',
    weak.status === 422,
    `status=${weak.status} code=${weak.json?.error?.code}`,
  );

  // --------------------------------------------------------------- validation
  const noName = await signup({ email: email('noname'), password, full_name: 'A' });
  check('a one-character name is refused', noName.status === 422, `status=${noName.status}`);

  const badEmail = await signup({ email: 'not-an-email', password, full_name: 'Bad Email' });
  check('a malformed email is refused', badEmail.status === 422, `status=${badEmail.status}`);

  const empty = await fetch(`${APP}/api/v1/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  check('a missing body is refused, not crashed on', empty.status === 422, `status=${empty.status}`);

  // ------------------------------------------- the original bug: no mail quota
  const burst = [];
  for (let i = 0; i < 3; i++) {
    burst.push(await signup({ email: email(`burst${i}`), password, full_name: `Burst ${i}` }));
  }
  for (const r of burst) if (r.json?.data?.user_id) created.push(r.json.data.user_id);
  check(
    'a burst of signups still succeeds — no email quota to exhaust',
    burst.every((r) => r.status === 201),
    burst.map((r) => r.status).join(','),
  );
  check(
    'no signup is ever refused with a mail rate-limit error',
    burst.every((r) => r.json?.error?.code !== 'over_email_send_rate_limit'),
    'none hit the SMTP limit',
  );

  // ------------------------------------------------------------ error hygiene
  const allBodies = [a, dup, reserved, weak, noName, badEmail, ...burst].map((r) =>
    JSON.stringify(r.json ?? {}),
  );
  check(
    'no response leaks a raw provider payload',
    allBodies.every(
      (b) => !/error_code|over_email_send_rate_limit|Unexpected failure|JSON parse/i.test(b),
    ),
    'messages are user-facing only',
  );

  // -------------------------------------------------------- rate limiting
  await resetRateLimits();
  const shared = [];
  for (let i = 0; i < 12; i++) {
    shared.push(await signup({ email: email(`rl${i}`), password, full_name: `Rate ${i}` }));
  }
  for (const r of shared) if (r.json?.data?.user_id) created.push(r.json.data.user_id);
  check(
    'a shared IP can create many accounts in a minute (carrier-grade NAT)',
    shared.every((r) => r.status === 201),
    `${shared.filter((r) => r.status === 201).length}/12 succeeded`,
  );

  // The per-address limit only means something against ONE fixed address.
  const hammerEmail = email('hammer');
  const hammer = [];
  for (let i = 0; i < 7; i++) {
    hammer.push(await signup({ email: hammerEmail, password, full_name: `Hammer ${i}` }));
  }
  for (const r of hammer) if (r.json?.data?.user_id) created.push(r.json.data.user_id);
  check(
    'repeated attempts for one address are rate limited',
    hammer.some((r) => r.status === 429),
    hammer.map((r) => r.status).join(','),
  );

  // ------------------------------------------------------- auth still enforced
  const unauth = await fetch(`${APP}/api/v1/profile`);
  check('the profile endpoint still rejects anonymous callers', unauth.status === 401, `status=${unauth.status}`);
} catch (e) {
  fail++;
  failures.push('unexpected exception');
  console.error('FAIL  unexpected exception ::', e.message);
} finally {
  await cleanup();
}

console.log(`\n${pass}/${pass + fail} checks passed`);
if (fail) {
  console.log('failed:', failures.join(' | '));
  process.exit(1);
}
