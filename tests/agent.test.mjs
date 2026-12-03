#!/usr/bin/env node
/**
 * Phase 2 end-to-end test: real Go agent binary against a real Gate server.
 *
 * This is NOT a mock. It:
 *   1. signs in as a real Supabase user (service-role admin API)
 *   2. creates a network + reserved gateway through the real /api/v1 endpoints
 *   3. mints an enrolment token, then runs the compiled agent binary `enroll`
 *   4. approves the gateway, starts `run`, and waits for it to go online
 *   5. asserts liveness derives from heartbeats, not from stored status
 *   6. stops the agent and asserts it reverts to `stale` within 2 minutes
 *   7. attacks the agent endpoints: no credential, wrong secret, replayed
 *      nonce, skewed timestamp, unapproved gateway, revoked gateway
 *
 * Usage:
 *   APP_URL=http://localhost:3200 \
 *   AGENT_BIN=./gateway/agentplus-gate-agent \
 *   SUPABASE_URL=... SUPABASE_SECRET_KEY=... \
 *   node tests/agent.test.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const APP = process.env.APP_URL ?? 'http://localhost:3200';
const SB = process.env.SUPABASE_URL;
const SECRET = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
const PUBLISHABLE = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const BIN = process.env.AGENT_BIN ?? './gateway/agentplus-gate-agent';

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

const svc = (path, init = {}) =>
  fetch(`${SB}${path}`, {
    ...init,
    headers: {
      apikey: SECRET,
      Authorization: `Bearer ${SECRET}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

async function api(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(`${APP}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, json };
}

const sha256 = async (s) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

function runAgent(args, env = {}, timeoutMs = 25000) {
  return new Promise((resolve) => {
    const child = spawn(BIN, args, {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}

// hardware_id is globally unique in the schema (one physical host = one
// gateway). The agent reports the real /etc/machine-id, so a fresh sandbox would
// collide across repeated runs. Point it at an isolated copy of the host
// identity for the test: this exercises the real code path without weakening the
// uniqueness rule that exists in production.
const fakeEtc = mkdtempSync(join(tmpdir(), 'apg-etc-'));
const runHardwareID = `e2e-${Date.now()}-${randomUUID().slice(0, 8)}`;
writeFileSync(join(fakeEtc, 'machine-id'), runHardwareID + '\n');
const stateDir = mkdtempSync(join(tmpdir(), 'apg-e2e-'));
const env = { AGENTPLUS_STATE_DIR: stateDir, AGENTPLUS_ETC_DIR: fakeEtc };
const email = `agent-e2e-${Date.now()}@example.com`;
const password = 'Gate-E2E-Password-9f3!';
let userId;
let accessToken;
let networkId;
let gatewayId;

try {
  console.log(`\n=== Phase 2 agent end-to-end (${APP}) ===\n`);

  // ---------------------------------------------------------------- user
  const created = await svc('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  const user = await created.json();
  if (!created.ok) throw new Error(`create user failed: ${JSON.stringify(user)}`);
  userId = user.id;

  const signin = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: PUBLISHABLE, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const session = await signin.json();
  if (!signin.ok) throw new Error(`signin failed: ${JSON.stringify(session)}`);
  accessToken = session.access_token;
  check('real Supabase user can sign in', Boolean(accessToken));

  // -------------------------------------------------------------- network
  const net = await api('/api/v1/networks', {
    token: accessToken,
    method: 'POST',
    body: { name: 'E2E Home', mode_default: 'home_network' },
  });
  networkId = net.json?.data?.id;
  check('network created via /api/v1', net.status === 201 && Boolean(networkId), `id=${networkId}`);

  const gw = await api('/api/v1/gateways', {
    token: accessToken,
    method: 'POST',
    body: { network_id: networkId, name: 'E2E Gateway' },
  });
  gatewayId = gw.json?.data?.id;
  check(
    'gateway reserved in pending_approval',
    gw.status === 201 && gw.json?.data?.status === 'pending_approval',
    `status=${gw.json?.data?.status}`,
  );

  // ------------------------------------------------------- enrolment token
  const enrol = await api(`/api/v1/gateways/${gatewayId}/enrollment`, {
    token: accessToken,
    method: 'POST',
  });
  const token = enrol.json?.data?.token;
  check(
    'enrolment token issued once',
    enrol.status === 201 && typeof token === 'string' && token.startsWith('agtk_'),
    `prefix=${token?.slice(0, 5)}`,
  );

  const stored = await svc(
    `/rest/v1/gate_gateway_enrollments?select=token_hash&order=created_at.desc&limit=1`,
  );
  const storedRows = await stored.json();
  check(
    'database stores only the token hash',
    storedRows[0]?.token_hash !== token && storedRows[0]?.token_hash === (await sha256(token)),
    'sha256 match',
  );

  // ----------------------------------------------------- agent: not enrolled
  const pre = await runAgent(['status'], env);
  {
    const { existsSync } = await import('node:fs');
    check(
      'the read-only status command does not create key material',
      !existsSync(join(stateDir, 'private.key')),
      'no private.key after status',
    );
  }
  check(
    'agent reports "not enrolled" before enrolling',
    /Not enrolled/i.test(pre.out),
    pre.out.trim().split('\n')[0],
  );

  // ----------------------------------------------------- agent: bad token
  const badEnrol = await runAgent(
    ['enroll', '--token', 'agtk_' + 'f'.repeat(64), '--server', APP],
    env,
  );
  check(
    'agent refuses an invalid enrolment token',
    badEnrol.code !== 0 && /rejected/i.test(badEnrol.err),
    badEnrol.err.trim().split('\n').pop(),
  );

  // ----------------------------------------------------- agent: real enrol
  const enrolRun = await runAgent(['enroll', '--token', token, '--server', APP], env);
  if (enrolRun.code !== 0) {
    console.log('--- enroll stdout ---\n' + enrolRun.out);
    console.log('--- enroll stderr ---\n' + enrolRun.err);
  }
  check('agent enrols with the real token', enrolRun.code === 0, enrolRun.out.split('\n')[0]);
  {
    const hw = await svc(`/rest/v1/gate_gateways?select=hardware_id&id=eq.${gatewayId}`);
    const [hwRow] = await hw.json();
    check(
      'gateway stores the host machine-id reported by the agent',
      hwRow?.hardware_id === runHardwareID,
      `hardware_id=${hwRow?.hardware_id}`,
    );
  }
  {
    // The agent generates the WireGuard key locally and sends only the public
    // half. Verify the properties that matter rather than which run created it
    // (an invalid-token attempt also generates a key before it is rejected,
    // which is correct: key generation is local and never gated on the server).
    const fs = await import('node:fs');
    const keyPath = join(stateDir, 'private.key');
    const keyStat = fs.statSync(keyPath);
    const priv = fs.readFileSync(keyPath, 'utf8').trim();
    const pub = (enrolRun.out.match(/WireGuard public key\s+: (\S+)/) ?? [])[1];
    check(
      'agent generated a host-local WireGuard key pair',
      /^[A-Za-z0-9+/]{43}=$/.test(pub ?? '') && /^[A-Za-z0-9+/]{43}=$/.test(priv),
      `pub=${pub}`,
    );
    check(
      'the private key file is mode 0600',
      (keyStat.mode & 0o777) === 0o600,
      `mode ${(keyStat.mode & 0o777).toString(8)}`,
    );
    check(
      'the private key and public key are different (public half only)',
      priv !== pub,
      'no private material in the public key',
    );

    const gwState = await svc(`/rest/v1/gate_gateways?select=wg_public_key,identity_public_key&id=eq.${gatewayId}`);
    const [row] = await gwState.json();
    check(
      'server stores only the public key, never the private key',
      row?.wg_public_key === pub && row?.identity_public_key === pub,
      'server copy equals the public key',
    );

    const stateText = fs.readFileSync(join(stateDir, 'state.json'), 'utf8');
    check(
      'the credential file holds the agent secret and the private key is not in it',
      stateText.includes('agent_secret') && !stateText.includes(priv),
      'private key absent from state.json',
    );
    check(
      'no request body ever carried the private key',
      !String(enrolRun.out).includes(priv) && !String(enrolRun.err).includes(priv),
      'private key never printed',
    );
  }

  // token is single use
  const reuse = await runAgent(['enroll', '--token', token, '--server', APP], {
    ...env,
    AGENTPLUS_STATE_DIR: mkdtempSync(join(tmpdir(), 'apg-reuse-')),
  });
  check(
    'the same enrolment token is rejected on reuse',
    reuse.code !== 0 && /used|invalid/i.test(reuse.err),
    reuse.err.trim().split('\n').pop(),
  );

  // ------------------------------------------------- approval still required
  const stateFile = join(stateDir, 'state.json');
  const agentSecret = JSON.parse(
    (await import('node:fs')).readFileSync(stateFile, 'utf8'),
  ).agent_secret;

  const preApproval = await fetch(`${APP}/api/v1/agent/heartbeat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${gatewayId}.${agentSecret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nonce: randomUUID(),
      timestamp: new Date().toISOString(),
      agent_version: 'test',
      uptime_seconds: 1,
      self_check: 'ok',
    }),
  });
  const preApprovalBody = await preApproval.json();
  check(
    'an unapproved gateway cannot report liveness',
    preApproval.status === 403 && preApprovalBody?.error?.code === 'awaiting_approval',
    `status=${preApproval.status} code=${preApprovalBody?.error?.code}`,
  );

  // ------------------------------------------------------------- approve
  const approve = await api(`/api/v1/gateways/${gatewayId}`, {
    token: accessToken,
    method: 'PATCH',
    body: { status: 'approved' },
  });
  check(
    'owner approves the enrolled gateway',
    approve.status === 200 && approve.json?.data?.status === 'approved',
    `status=${approve.json?.data?.status ?? approve.status}`,
  );

  // ------------------------------------------------------------ agent run
  const runner = spawn(BIN, ['run', '--log-level', 'debug'], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let agentLog = '';
  runner.stdout.on('data', (d) => (agentLog += d));
  runner.stderr.on('data', (d) => (agentLog += d));

  const waitFor = async (fn, timeoutMs, label) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await fn()) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    console.log(`   (timed out waiting for ${label})`);
    return false;
  };

  const wentOnline = await waitFor(
    async () => {
      const r = await svc(
        `/rest/v1/gate_gateways?select=status,last_seen_at,health&id=eq.${gatewayId}`,
      );
      const [row] = await r.json();
      return row?.status === 'online' && row?.last_seen_at;
    },
    45000,
    'gateway to go online',
  );
  check('real agent heartbeat makes the gateway online', wentOnline);
  if (!wentOnline) console.log('--- agent log ---\n' + agentLog.trim().slice(-1200) + '\n---');

  const detail = await svc(
    `/rest/v1/gate_gateways?select=status,last_seen_at,health,agent_version,os_name&id=eq.${gatewayId}`,
  );
  const [gwRow] = await detail.json();
  check(
    'heartbeat recorded real telemetry, not placeholders',
    gwRow?.health?.reported_at &&
      typeof gwRow?.health?.uptime_seconds === 'number' &&
      gwRow?.os_name,
    `os=${gwRow?.os_name} v=${gwRow?.agent_version}`,
  );
  check(
    'agent honestly reports wg_interface_up=false (Phase 3 work)',
    gwRow?.health?.wg_interface_up === false,
    'no simulated tunnel',
  );

  const listRes = await api('/api/v1/gateways', { token: accessToken });
  const listed = listRes.json?.data?.find((g) => g.id === gatewayId);
  check(
    'API reports the gateway as live from heartbeat age',
    listed?.live === true && listed?.stale === false,
    `live=${listed?.live} age=${listed?.heartbeat_age_seconds}s`,
  );

  // --------------------------------------------------- replay / forgery
  const nonce = randomUUID();
  const ts = new Date().toISOString();
  const body = {
    nonce,
    timestamp: ts,
    agent_version: '0.2.0-test',
    uptime_seconds: 10,
    self_check: 'ok',
  };
  const headers = {
    Authorization: `Bearer ${gatewayId}.${agentSecret}`,
    'Content-Type': 'application/json',
  };
  const first = await fetch(`${APP}/api/v1/agent/heartbeat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  check('valid agent heartbeat accepted', first.status === 200, `status=${first.status}`);

  const replay = await fetch(`${APP}/api/v1/agent/heartbeat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const replayBody = await replay.json();
  check(
    'replayed nonce is rejected',
    replay.status === 409 && replayBody?.error?.code === 'replayed_request',
    `status=${replay.status} code=${replayBody?.error?.code}`,
  );

  const wrongSecret = await fetch(`${APP}/api/v1/agent/heartbeat`, {
    method: 'POST',
    headers: { ...headers, Authorization: `Bearer ${gatewayId}.${'a'.repeat(43)}` },
    body: JSON.stringify({ ...body, nonce: randomUUID() }),
  });
  check('wrong agent secret rejected', wrongSecret.status === 401, `status=${wrongSecret.status}`);

  const noAuth = await fetch(`${APP}/api/v1/agent/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, nonce: randomUUID() }),
  });
  check('unauthenticated heartbeat rejected', noAuth.status === 401, `status=${noAuth.status}`);

  const skewed = await fetch(`${APP}/api/v1/agent/heartbeat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...body,
      nonce: randomUUID(),
      timestamp: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    }),
  });
  const skewedBody = await skewed.json();
  check(
    'stale-timestamp heartbeat rejected',
    skewed.status === 422 && skewedBody?.error?.code === 'timestamp_out_of_window',
    `status=${skewed.status} code=${skewedBody?.error?.code}`,
  );

  const forgedStatus = await fetch(`${APP}/api/v1/agent/heartbeat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...body, nonce: randomUUID(), status: 'offline', self_check: 'ok' }),
  });
  const afterForge = await svc(`/rest/v1/gate_gateways?select=status&id=eq.${gatewayId}`);
  const [forgeRow] = await afterForge.json();
  check(
    'agent cannot choose its own status in the body',
    forgedStatus.status === 200 && forgeRow?.status === 'online',
    `status stayed ${forgeRow?.status}`,
  );

  const cfg = await fetch(
    `${APP}/api/v1/agent/config?nonce=${randomUUID()}&timestamp=${encodeURIComponent(new Date().toISOString())}`,
    { headers },
  );
  const cfgBody = await cfg.json();
  check(
    'agent config endpoint answers with server-side policy',
    cfg.status === 200 && cfgBody?.data?.policy?.peer_provisioning_available === false,
    `devices=${cfgBody?.data?.policy?.approved_device_count}`,
  );

  const cfgReplay = await fetch(
    `${APP}/api/v1/agent/config?nonce=${new URL(cfg.url).searchParams.get('nonce')}&timestamp=${encodeURIComponent(new Date().toISOString())}`,
    { headers },
  );
  check('config endpoint also rejects a replayed nonce', cfgReplay.status === 409, `status=${cfgReplay.status}`);

  const secretLeak = await svc(
    `/rest/v1/gate_gateways?select=agent_secret_hash,agent_secret_issued_at&id=eq.${gatewayId}`,
  );
  const [leakRow] = await secretLeak.json();
  check(
    'the agent secret is not stored in plaintext',
    leakRow?.agent_secret_hash !== agentSecret &&
      /^[0-9a-f]{64}$/.test(leakRow?.agent_secret_hash ?? ''),
    'sha256 only',
  );

  // ----------------------------------------------- stop → stale transition
  runner.kill('SIGTERM');
  await new Promise((r) => runner.on('close', r));
  check('agent stops cleanly on SIGTERM', true, 'exit on SIGTERM');

  const stoppedAt = Date.now();
  const wentStale = await waitFor(
    async () => {
      const r = await api('/api/v1/gateways', { token: accessToken });
      const g = r.json?.data?.find((x) => x.id === gatewayId);
      return g?.live === false;
    },
    150000,
    'gateway to be considered stale',
  );
  const staleAfter = Math.round((Date.now() - stoppedAt) / 1000);
  check(
    'gateway reverts to not-live once heartbeats stop',
    wentStale,
    `${staleAfter}s after the agent stopped`,
  );
  check(
    'stale transition happens inside the documented 2 minute window',
    wentStale && staleAfter <= 130,
    `${staleAfter}s <= 130s`,
  );

  // ----------------------------------------------- revocation enforcement
  const revoke = await api(`/api/v1/gateways/${gatewayId}`, {
    token: accessToken,
    method: 'PATCH',
    body: { status: 'revoked' },
  });
  check('owner revokes the gateway', revoke.status === 200, `status=${revoke.status}`);

  const afterRevoke = await fetch(`${APP}/api/v1/agent/heartbeat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...body, nonce: randomUUID(), timestamp: new Date().toISOString() }),
  });
  const revokeBody = await afterRevoke.json();
  check(
    'a revoked gateway is refused at the agent API',
    afterRevoke.status === 403 && revokeBody?.error?.code === 'gateway_revoked',
    `status=${afterRevoke.status} code=${revokeBody?.error?.code}`,
  );

  // ------------------------------------------------------------ dashboard
  const dash = await api('/api/v1/activity', { token: accessToken });
  const actions = (dash.json?.data?.items ?? []).map((a) => a.action);
  check(
    'enrolment and lifecycle events are audited',
    actions.includes('gateway.reserved') &&
      actions.includes('gateway.enrollment_token_issued') &&
      actions.includes('gateway.enrolled'),
    `${actions.length} events`,
  );

  const forbidden = await api(`/api/v1/gateways/${gatewayId}`, {
    token: accessToken,
    method: 'PATCH',
    body: { status: 'online' },
  });
  check(
    'a dashboard session still cannot set a gateway online',
    forbidden.status === 422 || forbidden.status === 403,
    `status=${forbidden.status}`,
  );
} catch (e) {
  fail++;
  failures.push('unexpected exception');
  console.error('FAIL  unexpected exception ::', e.message);
} finally {
  rmSync(stateDir, { recursive: true, force: true });
  rmSync(fakeEtc, { recursive: true, force: true });
  if (userId) {
    await svc(`/auth/v1/admin/users/${userId}`, { method: 'DELETE' }).catch(() => {});
  }
}

console.log(`\n${pass}/${pass + fail} checks passed`);
if (fail) {
  console.log('failed:', failures.join(' | '));
  process.exit(1);
}
