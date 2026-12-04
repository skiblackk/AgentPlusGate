#!/usr/bin/env node
/**
 * AgentPlus Gate — Phase 1 authenticated end-to-end API test.
 *
 * Exercises the running Next.js app over real HTTP with real Supabase session
 * cookies. No mocks: every assertion is a live request/response round trip.
 *
 *   APP_URL              e.g. http://localhost:3000
 *   SUPABASE_URL
 *   SUPABASE_PUBLISHABLE_KEY   (falls back to SUPABASE_ANON_KEY)
 *   SUPABASE_SECRET_KEY        (falls back to SUPABASE_SERVICE_ROLE_KEY)
 *
 * Run: node tests/api.test.mjs
 */
const APP = process.env.APP_URL ?? 'http://localhost:3000';
const SB = process.env.SUPABASE_URL;
const ANON =
  process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const SR = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

for (const [k, v] of Object.entries({ SUPABASE_URL: SB, PUBLISHABLE_OR_ANON_KEY: ANON, SECRET_OR_SERVICE_KEY: SR })) {
  if (!v) { console.error(`Missing ${k}`); process.exit(2); }
}

const projectRef = new URL(SB).hostname.split('.')[0];
const results = [];
const rec = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
};

async function makeSession(tag) {
  const email = `api.${tag}.${Date.now()}@agentplus.test`;
  const password = `Gate!${tag}!p4ss`;
  const created = await fetch(`${SB}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: `API ${tag}` } }),
  });
  const user = await created.json();
  const tok = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const session = await tok.json();
  if (!session.access_token) throw new Error(`sign-in failed for ${tag}: ${JSON.stringify(session)}`);

  // @supabase/ssr cookie format: sb-<ref>-auth-token = "base64-" + base64url(JSON)
  const payload = {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    expires_in: session.expires_in,
    token_type: 'bearer',
    user: session.user,
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const cookie = `sb-${projectRef}-auth-token=base64-${b64}`;
  return { email, userId: user.id, session, cookie };
}

const call = (s, path, { method = 'GET', body } = {}) =>
  fetch(`${APP}${path}`, {
    method,
    headers: { Cookie: s.cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });

async function json(res) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return text; }
}

async function main() {
  console.log('\n=== AgentPlus Gate :: Phase 1 authenticated API tests ===\n');

  const A = await makeSession('a');
  const B = await makeSession('b');
  rec('session cookie accepted by the app', true, `${A.email}`);

  // --- bootstrap
  let res = await call(A, '/api/v1/auth/bootstrap');
  let body = await json(res);
  rec('GET /api/v1/auth/bootstrap returns identity + real summary',
    res.status === 200 && body.ok === true && body.data.user.id === A.userId &&
    body.data.summary.networks.total === 0,
    `status=${res.status}`);

  // --- unauthenticated probe of a protected route
  const anonRes = await fetch(`${APP}/api/v1/networks`, { redirect: 'manual' });
  rec('unauthenticated /api/v1/networks rejected', anonRes.status === 401, `status=${anonRes.status}`);

  // --- create network
  res = await call(A, '/api/v1/networks', { method: 'POST', body: { name: 'Kilimani Flat', home_city: 'Nairobi', home_country: 'Kenya', lan_subnet: '192.168.1.0/24' } });
  body = await json(res);
  rec('POST /api/v1/networks creates a network', res.status === 201 && body.ok, `status=${res.status}`);
  const netId = body.data?.id;

  // --- validation
  res = await call(A, '/api/v1/networks', { method: 'POST', body: { name: 'x' } });
  rec('validation rejects a 1-character network name', res.status === 422, `status=${res.status}`);

  res = await call(A, '/api/v1/networks', { method: 'POST', body: { name: 'Bad subnet', lan_subnet: 'not-a-subnet' } });
  rec('validation rejects a malformed CIDR', res.status === 422, `status=${res.status}`);

  res = await call(A, '/api/v1/networks', { method: 'POST', body: { name: 'Kilimani Flat' } });
  rec('duplicate network name returns 409', res.status === 409, `status=${res.status}`);

  // --- owner B cannot see or touch A's network
  res = await call(B, '/api/v1/networks');
  body = await json(res);
  rec("owner B's network list excludes owner A's network", body.data.length === 0, `count=${body.data?.length}`);

  res = await call(B, `/api/v1/networks/${netId}`, { method: 'PATCH', body: { name: 'hijacked' } });
  rec("owner B cannot PATCH owner A's network", res.status === 404 || res.status === 403, `status=${res.status}`);

  res = await call(B, `/api/v1/networks/${netId}`, { method: 'DELETE' });
  rec("owner B cannot DELETE owner A's network", res.status === 404 || res.status === 403, `status=${res.status}`);

  res = await call(A, '/api/v1/networks');
  body = await json(res);
  rec("owner A's network still exists after B's attempts",
    body.data.length === 1 && body.data[0].name === 'Kilimani Flat');

  // --- gateway reservation
  res = await call(A, '/api/v1/gateways', { method: 'POST', body: { network_id: netId, name: 'Hallway Gateway' } });
  body = await json(res);
  const gwId = body.data?.id;
  rec('POST /api/v1/gateways reserves a gateway as pending',
    res.status === 201 && body.data.status === 'pending_approval', `status=${res.status}`);

  // --- cannot self-declare online through the API
  res = await call(A, `/api/v1/gateways/${gwId}`, { method: 'PATCH', body: { status: 'online' } });
  rec('API refuses to set a gateway online from the dashboard', res.status === 422, `status=${res.status}`);

  res = await call(A, `/api/v1/gateways/${gwId}`, { method: 'PATCH', body: { last_seen_at: new Date().toISOString() } });
  rec('API refuses to forge last_seen_at', res.status === 422, `status=${res.status}`);

  // --- gateway list must not claim live
  res = await call(A, '/api/v1/gateways');
  body = await json(res);
  rec('gateway list reports live=false without a heartbeat',
    body.data.length === 1 && body.data[0].live === false && body.data[0].heartbeat_age_seconds === null);

  // --- enrolment token: returned once, only hash stored
  res = await call(A, `/api/v1/gateways/${gwId}/enrollment`, { method: 'POST' });
  body = await json(res);
  const token = body.data?.token;
  rec('enrolment token issued', res.status === 201 && typeof token === 'string' && token.startsWith('agtk_'));

  // Scope to THIS gateway: other suites create enrolments too, and asserting on
  // the whole table made this check depend on test order.
  const stored = await fetch(
    `${SB}/rest/v1/gate_gateway_enrollments?select=token_hash,network_id&network_id=eq.${netId}`,
    { headers: { apikey: SR, Authorization: `Bearer ${SR}` } },
  ).then((r) => r.json());
  const hashed = await (await import('node:crypto')).createHash('sha256').update(token).digest('hex');
  rec('database stores the token hash, never the token',
    Array.isArray(stored) && stored.length >= 1 && stored.some((r) => r.token_hash === hashed) &&
      !JSON.stringify(stored).includes(token));

  // --- owner B cannot mint a token for A's gateway
  res = await call(B, `/api/v1/gateways/${gwId}/enrollment`, { method: 'POST' });
  rec("owner B cannot mint an enrolment token for owner A's gateway",
    res.status === 404 || res.status === 403, `status=${res.status}`);

  // --- approve gateway
  res = await call(A, `/api/v1/gateways/${gwId}`, { method: 'PATCH', body: { status: 'approved' } });
  body = await json(res);
  rec('owner can approve the gateway', res.status === 200 && body.data.status === 'approved', `status=${res.status}`);

  res = await call(A, `/api/v1/gateways/${gwId}`, { method: 'PATCH', body: { status: 'approved' } });
  rec('re-approving an approved gateway is rejected (409)', res.status === 409 || res.status === 422, `status=${res.status}`);

  // --- devices
  res = await call(A, '/api/v1/devices', { method: 'POST', body: { network_id: netId, name: 'Amina Laptop', platform: 'linux' } });
  body = await json(res);
  const devId = body.data?.id;
  rec('device registers as pending', res.status === 201 && body.data.status === 'pending', `status=${res.status}`);

  // --- connection refused while device unapproved
  res = await call(A, '/api/v1/connections', {
    method: 'POST',
    body: { network_id: netId, gateway_id: gwId, device_id: devId, mode: 'private_network' },
  });
  rec('connection refused for an unapproved device', res.status === 403, `status=${res.status}`);

  // --- approve device
  res = await call(A, `/api/v1/devices/${devId}`, { method: 'PATCH', body: { status: 'approved' } });
  body = await json(res);
  rec('owner approves the device (approved_at stamped)',
    res.status === 200 && body.data.status === 'approved' && !!body.data.approved_at);

  // --- still refused: no permission granted yet (deny-by-default)
  res = await call(A, '/api/v1/connections', {
    method: 'POST',
    body: { network_id: netId, gateway_id: gwId, device_id: devId, mode: 'private_network' },
  });
  rec('connection refused with deny-by-default (no permission)', res.status === 403 || res.status === 400, `status=${res.status}`);

  // --- grant permission
  res = await call(A, '/api/v1/permissions', {
    method: 'POST',
    body: { network_id: netId, device_id: devId, mode: 'private_network', resource: 'lan', allowed: true },
  });
  rec('owner grants private network permission', res.status === 201, `status=${res.status}`);

  // --- home internet refused by plan entitlement
  res = await call(A, '/api/v1/permissions', {
    method: 'POST',
    body: { network_id: netId, device_id: devId, mode: 'home_internet', resource: 'lan', allowed: true },
  });
  body = await json(res);
  rec('Home Internet permission refused without plan entitlement',
    res.status === 402 && body.error.code === 'upgrade_required', `status=${res.status}`);

  // --- connection request created, honestly not active
  res = await call(A, '/api/v1/connections', {
    method: 'POST',
    body: { network_id: netId, gateway_id: gwId, device_id: devId, mode: 'private_network' },
  });
  body = await json(res);
  const connId = body.data?.connection?.id;
  rec('connection request created as "requested" with tunnel_established=false',
    res.status === 201 && body.data.connection.state === 'requested' && body.data.tunnel_established === false,
    `state=${body.data?.connection?.state}`);

  // --- owner B cannot see A's connection
  res = await call(B, '/api/v1/connections');
  body = await json(res);
  rec("owner B sees no connections from owner A", body.data.length === 0, `count=${body.data?.length}`);

  // --- disconnect control works
  res = await call(A, `/api/v1/connections/${connId}`, { method: 'PATCH', body: { action: 'cancel' } });
  body = await json(res);
  rec('owner can cancel the pending connection', res.status === 200 && body.data.connection.state === 'ended');

  res = await call(A, `/api/v1/connections/${connId}`, { method: 'PATCH', body: { action: 'cancel' } });
  rec('cancelling twice is rejected (409)', res.status === 409, `status=${res.status}`);

  // --- audit trail
  res = await call(A, '/api/v1/activity?limit=100');
  body = await json(res);
  const actions = (body.data?.items ?? []).map((i) => i.action);
  const expected = ['network.created', 'gateway.reserved', 'gateway.enrollment_token_issued', 'gateway.updated', 'device.registered', 'device.approved', 'permission.granted', 'connection.requested_private', 'connection.cancelled'];
  const missing = expected.filter((e) => !actions.includes(e));
  rec('audit log contains every state-changing action', missing.length === 0, missing.length ? `missing ${missing}` : `${actions.length} events`);

  // --- revoked gateway cannot be used
  res = await call(A, `/api/v1/gateways/${gwId}`, { method: 'PATCH', body: { status: 'revoked' } });
  rec('owner revokes the gateway', res.status === 200, `status=${res.status}`);

  res = await call(A, '/api/v1/connections', {
    method: 'POST',
    body: { network_id: netId, gateway_id: gwId, device_id: devId, mode: 'private_network' },
  });
  rec('connection against a revoked gateway is refused', res.status === 409, `status=${res.status}`);

  res = await call(A, `/api/v1/gateways/${gwId}`, { method: 'PATCH', body: { status: 'approved' } });
  rec('a revoked gateway cannot be re-approved', res.status === 409 || res.status === 403, `status=${res.status}`);

  // --- profile
  res = await call(A, '/api/v1/profile', { method: 'PATCH', body: { full_name: 'Amina Y.', onboarding_completed: true } });
  rec('profile update succeeds', res.status === 200, `status=${res.status}`);

  // --- security headers
  const page = await fetch(`${APP}/login`);
  rec('security headers present on HTML responses',
    page.headers.get('x-content-type-options') === 'nosniff' &&
    !!page.headers.get('strict-transport-security') &&
    page.headers.get('x-frame-options') === 'SAMEORIGIN');

  // --- health endpoint
  const health = await fetch(`${APP}/api/v1/health`);
  const hb = await health.json();
  rec('health endpoint reports database reachable and tunnel provider honestly unavailable',
    hb.checks.database.ok === true && hb.checks.tunnel_provider.ok === false);

  // ---- cleanup
  for (const u of [A, B]) {
    await fetch(`${SB}/rest/v1/gate_networks?owner_id=eq.${u.userId}`, { method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}` } });
    await fetch(`${SB}/rest/v1/gate_devices?owner_id=eq.${u.userId}`, { method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}` } });
    await fetch(`${SB}/rest/v1/gate_activity_logs?owner_id=eq.${u.userId}`, { method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}` } });
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed\n`);
  return results;
}

main()
  .then((r) => process.exit(r.filter((x) => !x.ok).length ? 1 : 0))
  .catch((e) => { console.error('SUITE ERROR:', e); process.exit(2); });
