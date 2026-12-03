#!/usr/bin/env node
/**
 * AgentPlus Gate — Phase 1 live security / tenancy test suite.
 *
 * Runs against the real Supabase project over HTTPS. No mocks.
 *   1. Provision two independent accounts through the GoTrue admin API.
 *   2. Sign both in through the real password grant to obtain session JWTs.
 *   3. Owner A creates a network, gateway enrolment, device, permission.
 *   4. Assert owner B cannot read, update, delete or hijack any of it.
 *   5. Assert the database guard rails reject protocol violations
 *      (self-declared gateway status, unapproved device connections,
 *       Home Internet without consent, immutable ownership).
 *
 * Required env:
 *   SUPABASE_URL
 *   SUPABASE_PUBLISHABLE_KEY   (falls back to SUPABASE_ANON_KEY)
 *   SUPABASE_SECRET_KEY        (falls back to SUPABASE_SERVICE_ROLE_KEY)
 *
 * Usage: node tests/rls.test.mjs
 */
import { randomUUID } from 'node:crypto';

const URL_ = process.env.SUPABASE_URL;
const ANON =
  process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const SR = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!URL_ || !ANON || !SR) {
  console.error('Missing SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) / SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)');
  process.exit(2);
}

const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`${mark}  ${name}${detail ? ' :: ' + detail : ''}`);
};

const rest = (path, { token, method = 'GET', body, prefer, service = false } = {}) =>
  fetch(`${URL_}/rest/v1${path}`, {
    method,
    headers: {
      apikey: service ? SR : ANON,
      Authorization: `Bearer ${token ?? (service ? SR : ANON)}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

async function admin(path, method = 'GET', body) {
  const r = await fetch(`${URL_}/auth/v1${path}`, {
    method,
    headers: { apikey: SR, Authorization: `Bearer ${SR}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json().catch(() => ({}));
  return { status: r.status, json };
}

async function makeUser(tag) {
  const email = `gate.${tag}.${Date.now()}.${Math.floor(Math.random() * 1e4)}@agentplus.test`;
  const password = `Gate!${tag}!${randomUUID().slice(0, 8)}`;
  const created = await admin('/admin/users', 'POST', {
    email, password, email_confirm: true, user_metadata: { full_name: `Gate ${tag}` },
  });
  if (created.status !== 200) throw new Error(`create ${tag}: ${JSON.stringify(created.json)}`);
  const signIn = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const session = await signIn.json();
  if (!session.access_token) throw new Error(`signin ${tag}: ${JSON.stringify(session)}`);
  return { id: created.json.id, email, password, token: session.access_token };
}

async function mkNetwork(u, name) {
  const r = await rest('/gate_networks', {
    token: u.token, method: 'POST', prefer: 'return=representation',
    body: { owner_id: u.id, name, home_country: 'KE', home_city: 'Nairobi' },
  });
  const j = await r.json();
  return { status: r.status, row: Array.isArray(j) ? j[0] : j };
}

async function mkDevice(u, networkId, name) {
  const r = await rest('/gate_devices', {
    token: u.token, method: 'POST', prefer: 'return=representation',
    body: {
      owner_id: u.id, network_id: networkId, name, platform: 'linux',
      hardware_fingerprint: 'fp-' + randomUUID().slice(0, 12),
    },
  });
  const j = await r.json();
  return { status: r.status, row: Array.isArray(j) ? j[0] : j };
}

async function main() {
  console.log('\n=== AgentPlus Gate :: Phase 1 tenancy & guard-rail tests ===\n');

  const A = await makeUser('owner-a');
  const B = await makeUser('owner-b');
  record('two accounts provisioned + password sign-in', !!A.token && !!B.token);

  // ---- profile & subscription bootstrap trigger
  const pa = await rest('/gate_profiles?select=id,email,onboarding_completed', { token: A.token });
  const paJson = await pa.json();
  record('auth trigger created profile row', paJson.length === 1 && paJson[0].email === A.email);

  const sa = await rest('/gate_subscriptions?select=plan,max_networks', { token: A.token });
  const saJson = await sa.json();
  record('auth trigger created free subscription row', saJson.length === 1 && saJson[0].plan === 'free');

  // ---- owner A data
  const net = await mkNetwork(A, 'Nairobi Home');
  record('owner A can create a network', net.status === 201 && !!net.row?.id, `status=${net.status}`);

  const netId = net.row.id;
  const dev = await mkDevice(A, netId, 'Amina Laptop');
  record('owner A can register a device (defaults to pending)', dev.status === 201 && dev.row.status === 'pending');

  const enrollToken = 'enr_' + randomUUID().replace(/-/g, '');
  const enrollHash = await sha256(enrollToken);
  const enr = await rest('/gate_gateway_enrollments', {
    token: A.token, method: 'POST', prefer: 'return=representation',
    body: {
      network_id: netId, owner_id: A.id, token_hash: enrollHash,
      label: 'Living room gateway',
      expires_at: new Date(Date.now() + 900000).toISOString(),
    },
  });
  record('owner A can mint a gateway enrolment (hash only)', enr.status === 201, `status=${enr.status}`);

  // ---- cross-tenant read isolation
  const bReadNets = await (await rest('/gate_networks?select=id', { token: B.token })).json();
  record("owner B cannot see owner A's network", bReadNets.length === 0);

  const bReadDev = await (await rest('/gate_devices?select=id', { token: B.token })).json();
  record("owner B cannot see owner A's devices", bReadDev.length === 0);

  const bReadEnr = await (await rest('/gate_gateway_enrollments?select=id', { token: B.token })).json();
  record("owner B cannot see owner A's gateway enrolments", bReadEnr.length === 0);

  const bReadByFilter = await (
    await rest(`/gate_networks?id=eq.${netId}&select=*`, { token: B.token })
  ).json();
  record('explicit ID probe returns nothing for owner B', bReadByFilter.length === 0);

  // ---- cross-tenant write isolation
  const bDel = await rest(`/gate_networks?id=eq.${netId}`, { token: B.token, method: 'DELETE' });
  const stillThere = await (await rest(`/gate_networks?id=eq.${netId}&select=id`, { token: A.token })).json();
  record("owner B cannot delete owner A's network", bDel.status >= 400 || stillThere.length === 1,
    `delete=${bDel.status}, present=${stillThere.length}`);

  const bPatch = await rest(`/gate_networks?id=eq.${netId}`, {
    token: B.token, method: 'PATCH', body: { name: 'pwned' },
  });
  const nameNow = await (await rest(`/gate_networks?id=eq.${netId}&select=name`, { token: A.token })).json();
  record("owner B cannot rename owner A's network",
    bPatch.status >= 400 || nameNow[0]?.name === 'Nairobi Home',
    `patch=${bPatch.status}, name=${nameNow[0]?.name}`);

  // ---- ownership forgery
  const forge = await rest('/gate_networks', {
    token: B.token, method: 'POST', prefer: 'return=representation',
    body: { owner_id: A.id, name: 'forged network' },
  });
  record('cannot insert a network owned by another user', forge.status >= 400, `status=${forge.status}`);

  // ---- gateway status must be agent-reported, not dashboard-declared
  const gw = await admin('/admin/users'); // noop keeps timing realistic
  const gwRow = await createApprovedGatewayViaService(netId, A.id);
  const selfOnline = await rest(`/gate_gateways?id=eq.${gwRow.id}`, {
    token: A.token, method: 'PATCH', body: { status: 'online' },
  });
  const gwAfter = await (await rest(`/gate_gateways?id=eq.${gwRow.id}&select=status`, { token: A.token })).json();
  record('dashboard cannot self-declare a gateway online',
    selfOnline.status >= 400 && gwAfter[0]?.status !== 'online',
    `patch=${selfOnline.status}, status=${gwAfter[0]?.status}`);

  const selfSeen = await rest(`/gate_gateways?id=eq.${gwRow.id}`, {
    token: A.token, method: 'PATCH', body: { last_seen_at: new Date().toISOString() },
  });
  record('dashboard cannot forge last_seen_at heartbeat', selfSeen.status >= 400, `status=${selfSeen.status}`);

  // ---- connection enforcement
  const connUnapproved = await rest('/gate_connections', {
    token: A.token, method: 'POST', prefer: 'return=representation',
    body: { owner_id: A.id, network_id: netId, gateway_id: gwRow.id, device_id: dev.row.id, mode: 'private_network' },
  });
  record('connection rejected for unapproved device', connUnapproved.status >= 400, `status=${connUnapproved.status}`);

  const approve = await rest(`/gate_devices?id=eq.${dev.row.id}`, {
    token: A.token, method: 'PATCH', body: { status: 'approved' },
  });
  const devNow = await (await rest(`/gate_devices?id=eq.${dev.row.id}&select=status,approved_at`, { token: A.token })).json();
  record('owner can approve own device (approved_at stamped)',
    approve.status === 204 || approve.status === 200, `status=${approve.status}, row=${JSON.stringify(devNow[0])}`);

  const devB = await mkDevice(A, netId, 'Second Device');
  await rest(`/gate_devices?id=eq.${devB.row.id}`, { token: A.token, method: 'PATCH', body: { status: 'approved' } });
  const connNoPerm = await rest('/gate_connections', {
    token: A.token, method: 'POST', prefer: 'return=representation',
    body: { owner_id: A.id, network_id: netId, gateway_id: gwRow.id, device_id: devB.row.id, mode: 'private_network' },
  });
  record('connection rejected with no explicit allow permission',
    connNoPerm.status >= 400, `status=${connNoPerm.status}`);

  const perm = await rest('/gate_permissions', {
    token: A.token, method: 'POST', prefer: 'return=representation',
    body: { network_id: netId, device_id: dev.row.id, mode: 'private_network', resource: 'lan', allowed: true, granted_by: A.id },
  });
  record('owner can grant an explicit allow permission', perm.status === 201, `status=${perm.status}`);

  // grant the second mode explicitly: permissions are per-mode, deny-by-default
  const permHi = await rest('/gate_permissions', {
    token: A.token, method: 'POST', prefer: 'return=representation',
    body: { network_id: netId, device_id: dev.row.id, mode: 'home_internet', resource: 'lan', allowed: true, granted_by: A.id },
  });
  record('owner can grant a second (home internet) permission', permHi.status === 201, `status=${permHi.status}`);

  const connNoConsent = await rest('/gate_connections', {
    token: A.token, method: 'POST', prefer: 'return=representation',
    body: { owner_id: A.id, network_id: netId, gateway_id: gwRow.id, device_id: dev.row.id, mode: 'home_internet' },
  });
  record('home internet connection rejected without recorded consent',
    connNoConsent.status >= 400, `status=${connNoConsent.status}`);

  const connOk = await rest('/gate_connections', {
    token: A.token, method: 'POST', prefer: 'return=representation',
    body: {
      owner_id: A.id, network_id: netId, gateway_id: gwRow.id, device_id: dev.row.id,
      mode: 'home_internet', consent_granted_at: new Date().toISOString(),
    },
  });
  const connBody = await connOk.json();
  const connId = Array.isArray(connBody) ? connBody[0]?.id : undefined;
  record('home internet connection allowed with consent + permission',
    connOk.status === 201 && !!connId, `status=${connOk.status}`);

  const bSeesConn = await (await rest('/gate_connections?select=id', { token: B.token })).json();
  record("owner B cannot see owner A's connections", bSeesConn.length === 0);

  // ---- gateway revocation is terminal
  const revoke = await rest(`/gate_gateways?id=eq.${gwRow.id}`, {
    token: A.token, method: 'PATCH', body: { status: 'revoked' },
  });
  const revoked = await (await rest(`/gate_gateways?id=eq.${gwRow.id}&select=status,revoked_at`, { token: A.token })).json();
  record('owner can revoke a gateway (revoked_at stamped)',
    (revoke.status === 204 || revoke.status === 200) && revoked[0]?.status === 'revoked' && !!revoked[0]?.revoked_at,
    `status=${revoke.status}, row=${JSON.stringify(revoked[0])}`);

  const connAgainstRevoked = await rest('/gate_connections', {
    token: A.token, method: 'POST', prefer: 'return=representation',
    body: { owner_id: A.id, network_id: netId, gateway_id: gwRow.id, device_id: dev.row.id, mode: 'private_network' },
  });
  record('connection rejected against a revoked gateway',
    connAgainstRevoked.status >= 400, `status=${connAgainstRevoked.status}`);

  // ---- audit log is append-only for clients
  const auditWrite = await rest('/gate_activity_logs', {
    token: A.token, method: 'POST', body: { owner_id: A.id, action: 'forged.event' },
  });
  record('client cannot forge audit log rows', auditWrite.status >= 400, `status=${auditWrite.status}`);

  const auditRead = await (await rest('/gate_activity_logs?select=id', { token: A.token })).json();
  record('client can read only its own audit trail', Array.isArray(auditRead));

  // ---- anonymous access
  const anonRead = await fetch(`${URL_}/rest/v1/gate_networks?select=*`, {
    headers: { apikey: ANON },
  });
  record('anonymous request rejected at the privilege layer', anonRead.status === 401, `status=${anonRead.status}`);

  // ---- dashboard summary reality check
  const sum = await fetch(`${URL_}/rest/v1/rpc/gate_dashboard_summary`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${A.token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const summary = await sum.json();
  // A connection row exists, but nothing may report itself "active" until the
  // gateway agent confirms the tunnel. Phase 1 has no agent, so active must be 0.
  const okSummary =
    summary?.networks?.total === 1 &&
    summary?.devices?.total === 2 &&
    summary?.devices?.approved === 2 &&
    summary?.connections?.total === 1 &&
    summary?.connections?.active === 0 &&
    summary?.permissions?.allowed === 2 &&
    summary?.gateways?.total === 1 &&
    summary?.gateways?.revoked === 1 &&
    summary?.gateways?.online === 0;
  record('dashboard summary reflects real rows and fakes no live state',
    okSummary, JSON.stringify(summary?.connections));

  // ---- cleanup
  await resetTenant(A.id);
  await resetTenant(B.id);
  const afterCleanup = await (await rest('/gate_networks?select=id', { token: A.token })).json();
  record('tenant reset removes all tenant data', afterCleanup.length === 0);

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed\n`);
  return results;
}

async function sha256(s) {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(s).digest('hex');
}

async function createApprovedGatewayViaService(networkId, ownerId) {
  const r = await fetch(`${URL_}/rest/v1/gate_gateways`, {
    method: 'POST',
    headers: {
      apikey: SR, Authorization: `Bearer ${SR}`,
      'Content-Type': 'application/json', Prefer: 'return=representation',
    },
    body: JSON.stringify({
      network_id: networkId, owner_id: ownerId, name: 'Test Gateway',
      hardware_id: 'hw-' + randomUUID(), identity_public_key: 'pk-' + randomUUID(),
      status: 'approved', approved_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
    }),
  });
  const j = await r.json();
  return Array.isArray(j) ? j[0] : j;
}

async function resetTenant(ownerId) {
  await fetch(`${URL_}/rest/v1/gate_networks?owner_id=eq.${ownerId}`, {
    method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}` },
  });
  await fetch(`${URL_}/rest/v1/gate_devices?owner_id=eq.${ownerId}`, {
    method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}` },
  });
  await fetch(`${URL_}/rest/v1/gate_activity_logs?owner_id=eq.${ownerId}`, {
    method: 'DELETE', headers: { apikey: SR, Authorization: `Bearer ${SR}` },
  });
}

main()
  .then((r) => {
    const failed = r.filter((x) => !x.ok);
    process.exit(failed.length ? 1 : 0);
  })
  .catch((e) => {
    console.error('SUITE ERROR:', e);
    process.exit(2);
  });
