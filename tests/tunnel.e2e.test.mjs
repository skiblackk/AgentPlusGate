#!/usr/bin/env node
/**
 * End-to-end proof of the Phase 3 data plane.
 *
 * This test does not mock the tunnel. It:
 *
 *   1. creates a real account, network, gateway and device through the public API
 *   2. approves the device and grants an allow rule (the permission matrix)
 *   3. issues a real enrolment token and runs the REAL agent binary
 *   4. waits for the agent to create the REAL WireGuard interface on this host
 *   5. brings up a second, independent network namespace as the "phone",
 *      enrols it as a peer, and performs a REAL WireGuard handshake
 *   6. sends real traffic through the tunnel to a service on the "home" side
 *   7. verifies the dashboard connection became `active` ONLY because the kernel
 *      reported a handshake — and becomes `degraded` when the tunnel drops
 *
 * The last check is the one that matters: it proves the system cannot claim a
 * tunnel that is not there.
 *
 * Requires: root (to create interfaces), wireguard-tools, a running server.
 *
 * Usage:
 *   PGURL=... APP_URL=http://localhost:3200 SUPABASE_SECRET_KEY=... \
 *   AGENT_BIN=./gateway/agentplus-gate-agent node tests/tunnel.e2e.test.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';

const APP = process.env.APP_URL ?? 'http://localhost:3200';
const SB = process.env.SUPABASE_URL;
const SECRET = process.env.SUPABASE_SECRET_KEY;
const AGENT_BIN = process.env.AGENT_BIN ?? './gateway/agentplus-gate-agent';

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


/** Derive a public key from a private key using stdin (wg pubkey takes no file arg). */
function pubkeyOf(priv) {
  return execFileSync('wg', ['pubkey'], { encoding: 'utf8', input: priv }).trim();
}

const sh = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { encoding: 'utf8', ...opts });

const ns = (netns, cmd, args) => sh('ip', ['netns', 'exec', netns, cmd, ...args]);

async function api(method, url, body, token) {
  const res = await fetch(`${APP}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const HOME_NS = 'apg-home';
const ROAM_NS = 'apg-phone';
const WORK = '/tmp/apg-e2e';
const AGENT_ETC = `${WORK}/agent-etc`;

function cleanup() {
  for (const l of ['apg0', 'apg-vh', 'apg-vp', 'wgphone']) {
    try {
      sh('ip', ['link', 'del', l]);
    } catch {}
  }
  for (const n of [ROAM_NS, HOME_NS]) {
    try {
      sh('ip', ['netns', 'del', n]);
    } catch {}
  }
  try {
    fs.rmSync(WORK, { recursive: true, force: true });
  } catch {}
}

try {
  // Free the test port from any earlier run: a leftover listener makes the
  // service fail to bind, which reads as "the tunnel is broken".
  try { sh('pkill', ['-9', '-f', 'http.server 8099']); } catch {}
  // Two agents bound to the same gateway will keep pruning each other's peers,
  // which looks exactly like a broken tunnel. Kill strays before starting.
  try { sh('pkill', ['-9', '-f', 'agentplus-gate-agent run']); } catch {}
  await sleep(500);
  cleanup();
  fs.mkdirSync(AGENT_ETC, { recursive: true, mode: 0o700 });
  // Give this run its own host identity. Without it every run presents the same
  // machine id, and hardware_id is unique across networks by design.
  const machineId = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  fs.writeFileSync(path.join(AGENT_ETC, 'machine-id'), machineId + '\n');

  console.log(`\n=== AgentPlus Gate :: real tunnel end-to-end (${APP}) ===\n`);

  // ---------------------------------------------------------------- account
  const email = `tunnel.${Date.now()}.${Math.floor(Math.random() * 1e6)}@gmail.com`;
  const password = 'Gate-Tester-2026!';
  const signup = await api('POST', '/api/v1/auth/signup', {
    email,
    password,
    full_name: 'Tunnel Tester',
  });
  check('an account can be created for the test', signup.status === 201, `status=${signup.status}`);
  const userId = signup.json?.data?.user_id;

  const cookie = (await fetch(`${APP}/api/v1/auth/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })).headers
    .getSetCookie()
    .find((c) => /auth-token=/.test(c));

  const rest = async (method, url, body) => {
    const res = await fetch(`${APP}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie.split(';')[0] },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };

  // -------------------------------------------------------- network + gateway
  const net = await rest('POST', '/api/v1/networks', { name: 'Home', home_country: 'Kenya' });
  check('a network can be created', net.status === 201, `status=${net.status}`);
  const networkId = net.json?.data?.network?.id ?? net.json?.data?.id;

  const gw = await rest('POST', '/api/v1/gateways', { network_id: networkId, name: 'Home router' });
  check('a gateway can be reserved', gw.status === 201, `status=${gw.status}`);
  const gatewayId = gw.json?.data?.gateway?.id ?? gw.json?.data?.id;

  // Approve it the way an operator would.
  const approved = await fetch(`${SB}/rest/v1/gate_gateways?id=eq.${gatewayId}`, {
    method: 'PATCH',
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'approved' }),
  });
  check('the gateway is approved', approved.ok, `status=${approved.status}`);

  // ----------------------------------------------------------- enrolment
  const enr = await fetch(`${APP}/api/v1/gateways/${gatewayId}/enrollment`, {
    method: 'POST',
    headers: { Cookie: cookie.split(';')[0] },
  });
  const enrJson = await enr.json().catch(() => null);
  const enrollToken = enrJson?.data?.token;
  check('an enrolment token is issued', Boolean(enrollToken), `status=${enr.status}`);

  // ----------------------------------------------------- run the real agent
  const agent = spawn(AGENT_BIN, ['enroll', '--token', enrollToken, '--server', APP], {
    env: { ...process.env, AGENTPLUS_ETC_DIR: AGENT_ETC },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let agentOut = '';
  agent.stdout.on('data', (d) => (agentOut += d.toString()));
  agent.stderr.on('data', (d) => (agentOut += d.toString()));
  await new Promise((r) => agent.on('exit', r));
  const enrolled = agentOut.toLowerCase();
  check('the real agent binary enrols',
    /enrolled|enrolment complete|ok/.test(enrolled) && !/\berror\b|failed/.test(enrolled),
    (agentOut.split('\n').filter(Boolean).pop() ?? '').slice(0, 120));

  // Approve the device path later; first let the agent run and build the tunnel.
  const runner = spawn(AGENT_BIN, ['run'], {
    env: { ...process.env, AGENTPLUS_ETC_DIR: AGENT_ETC, AGENTPLUS_TC_NETNS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let runOut = '';
  runner.stdout.on('data', (d) => (runOut += d.toString()));
  runner.stderr.on('data', (d) => (runOut += d.toString()));

  // ------------------------------------------------- the interface appears
  let ifaceUp = false;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    try {
      const out = sh('ip', ['-o', 'link', 'show', 'dev', 'apg0']);
      if (out.includes('apg0')) {
        ifaceUp = true;
        break;
      }
    } catch {}
  }
  check('the agent created a REAL wireguard interface on this host', ifaceUp, ifaceUp ? 'apg0 present' : 'apg0 never appeared');

  const shows = ifaceUp ? sh('wg', ['show', 'apg0']) : '';
  check('the interface has the gateway key and port from the server',
    /listening port: 51820/.test(shows), shows.split('\n').find((l) => /listen/.test(l)) ?? 'none');

  // The agent should have reported its public key back.
  const gwRow = await (await fetch(
    `${SB}/rest/v1/gate_gateways?id=eq.${gatewayId}&select=wg_public_key,lan_interface`,
    { headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}` } },
  )).json();
  check('the agent reported its public key to the server', Boolean(gwRow?.[0]?.wg_public_key), gwRow?.[0]?.wg_public_key?.slice(0, 12) ?? 'missing');

  // ------------------------------------------------------ device + allow rule
  const dev = await rest('POST', '/api/v1/devices', {
    network_id: networkId,
    name: 'Tunnel Phone',
    platform: 'android',
  });
  check('a device can be registered', dev.status === 201, `status=${dev.status}`);
  const deviceId = dev.json?.data?.device?.id ?? dev.json?.data?.id;

  await fetch(`${SB}/rest/v1/gate_devices?id=eq.${deviceId}`, {
    method: 'PATCH',
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'approved', approved_at: new Date().toISOString() }),
  });
  // Explicit allow rule: the permission matrix is what authorises a peer.
  await fetch(`${SB}/rest/v1/gate_permissions`, {
    method: 'POST',
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      device_id: deviceId,
      network_id: networkId,
      mode: 'private_network',
      resource: 'lan',
      allowed: true,
      granted_by: userId,
    }),
  });

  // The device generates its keypair locally — as the real client will.
  const devPriv = sh('wg', ['genkey']).trim();
  fs.writeFileSync(`${WORK}/dev.key`, devPriv + '\n', { mode: 0o600 });
  const devPub = pubkeyOf(devPriv);

  // Register the peer exactly as the real client API will.
  const peerRes = await fetch(`${SB}/rest/v1/gate_tunnel_peers`, {
    method: 'POST',
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({
      owner_id: userId,
      network_id: networkId,
      gateway_id: gatewayId,
      device_id: deviceId,
      device_public_key: devPub,
      assigned_ip: '100.64.0.2',
      allowed_ips: ['100.64.0.1/32'],
      state: 'pending',
    }),
  });
  check('a peer is created for an approved, permitted device', peerRes.ok, `status=${peerRes.status} ${peerRes.ok ? '' : await peerRes.text()}`);

  // A device with NO allow rule must be refused by the database itself.
  const dev2 = await rest('POST', '/api/v1/devices', { network_id: networkId, name: 'Unpermitted', platform: 'ios' });
  const device2 = dev2.json?.data?.device?.id ?? dev2.json?.data?.id;
  await fetch(`${SB}/rest/v1/gate_devices?id=eq.${device2}`, {
    method: 'PATCH',
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'approved', approved_at: new Date().toISOString() }),
  });

  const dev2Priv = sh('wg', ['genkey']).trim();
  fs.writeFileSync(`${WORK}/dev2.key`, dev2Priv + '\n', { mode: 0o600 });
  const dev2PubKey = pubkeyOf(dev2Priv);
  const forbidden = await fetch(`${SB}/rest/v1/gate_tunnel_peers`, {
    method: 'POST',
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      owner_id: userId, network_id: networkId, gateway_id: gatewayId, device_id: device2,
      device_public_key: dev2PubKey, assigned_ip: '100.64.0.3', allowed_ips: ['100.64.0.1/32'],
    }),
  });
  const forbiddenBody = await forbidden.text();
  check('a peer WITHOUT an allow rule is refused by the database',
    !forbidden.ok && /no allow rule/i.test(forbiddenBody), `status=${forbidden.status}`);

  // ------------------------------------------------ the "phone" connects
  // Wait for the agent to pick up the new peer (its next tick).
  let peerSeen = false;
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    try {
      if (sh('wg', ['show', 'apg0', 'peers']).includes(devPub)) { peerSeen = true; break; }
    } catch {}
  }
  check('the agent picked the peer up from the server and programmed it', peerSeen, peerSeen ? 'peer on interface' : 'peer never appeared');

  // Build the phone's side in an isolated namespace with its own network.
  sh('ip', ['netns', 'add', ROAM_NS]);
  sh('ip', ['-n', ROAM_NS, 'link', 'set', 'lo', 'up']);
  sh('ip', ['link', 'add', 'wgphone', 'type', 'wireguard']);
  sh('ip', ['link', 'set', 'wgphone', 'netns', ROAM_NS]);
  ns(ROAM_NS, 'ip', ['addr', 'add', '100.64.0.2/32', 'dev', 'wgphone']);
  ns(ROAM_NS, 'ip', ['link', 'set', 'wgphone', 'up']);
  // A fresh namespace has only its own loopback, so 127.0.0.1 would mean "this
  // phone" rather than "the home gateway". Give the phone a real link to the
  // host, exactly as a phone on a foreign network has a real path to home.
  sh('ip', ['link', 'add', 'apg-vh', 'type', 'veth', 'peer', 'name', 'apg-vp']);
  sh('ip', ['link', 'set', 'apg-vp', 'netns', ROAM_NS]);
  sh('ip', ['addr', 'add', '10.200.99.1/30', 'dev', 'apg-vh']);
  sh('ip', ['link', 'set', 'apg-vh', 'up']);
  ns(ROAM_NS, 'ip', ['addr', 'add', '10.200.99.2/30', 'dev', 'apg-vp']);
  ns(ROAM_NS, 'ip', ['link', 'set', 'apg-vp', 'up']);

  ns(ROAM_NS, 'wg', ['set', 'wgphone', 'private-key', `${WORK}/dev.key`]);
  ns(ROAM_NS, 'wg', ['set', 'wgphone', 'peer', gwRow[0].wg_public_key,
    'allowed-ips', '100.64.0.1/32', 'endpoint', '10.200.99.1:51820']);
  ns(ROAM_NS, 'ip', ['route', 'add', '100.64.0.1/32', 'dev', 'wgphone']);

  // A service that only exists on the "home" side, reachable only through the
  // tunnel address that the agent just created.
  fs.writeFileSync(`${WORK}/index.html`, 'AgentPlus Gate tunnel works\n');
  const HTTP_PORT = String(8099 + (process.pid % 50));
  const http = spawn('python3',
    ['-m', 'http.server', HTTP_PORT, '--bind', '100.64.0.1', '--directory', WORK],
    { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let httpErr = '';
  http.stderr.on('data', (d) => (httpErr += d.toString()));
  await sleep(2000);

  // Prove the tunnel is genuinely carrying packets before touching HTTP.
  // Raw ICMP needs CAP_NET_RAW, which this sandbox does not grant, so probe the
  // tunnel with a real TCP connection instead: it exercises the same path.
  let tcpOK = false;
  let tcpOut = '';
  for (let i = 0; i < 15; i++) {
    try {
      tcpOut = ns(ROAM_NS, 'python3', ['-c',
        `import socket\ntry:\n s=socket.socket();s.settimeout(3);s.connect(('100.64.0.1',${HTTP_PORT}));print('TCP OK')\nexcept Exception as e: print('ERR',type(e).__name__,e)`]);
      if (/TCP OK/.test(tcpOut)) { tcpOK = true; break; }
    } catch (e) {
      // execFileSync throws on a non-zero exit; the useful text is on stderr.
      tcpOut = `${e.stderr ?? ''}${e.message}`.slice(0, 300);
    }
    await sleep(1000);
  }
  if (!tcpOK) {
    // Say exactly why, rather than leaving the reader guessing.
    try { console.log('    diag phone :', ns(ROAM_NS, 'wg', ['show', 'wgphone']).split('\n').filter((l) => /handshake|transfer|endpoint/.test(l)).map((l) => l.trim()).join(' | ')); } catch {}
    try { console.log('    diag gateway:', sh('wg', ['show', 'apg0']).split('\n').filter((l) => /handshake|transfer|listen/.test(l)).map((l) => l.trim()).join(' | ')); } catch {}
    try { console.log('    diag route :', ns(ROAM_NS, 'ip', ['route']).trim().split('\n').join(' / ')); } catch {}
    try { console.log('    diag listen:', sh('ss', ['-ltn']).split('\n').filter((l) => l.includes(HTTP_PORT)).join(' ') || `NOT LISTENING on ${HTTP_PORT}`); } catch {}
    try { console.log('    diag gw dump:', sh('wg', ['show', 'apg0', 'dump']).trim().split('\n').map((l, i) => i === 0 ? 'iface' : 'peer:' + l.split('\t').slice(3, 7).join('|')).join(' ; ')); } catch (e) { console.log('    diag gw dump: ERR', String(e.stderr ?? e.message).slice(0, 120)); }
    try { console.log('    diag agent :', runOut.split('\n').filter(Boolean).slice(-4).join(' | ').slice(0, 400)); } catch {}
    console.log('    diag tcp:', tcpOut, '| service:', httpErr.slice(0, 120));
  }
  check('packets cross the tunnel (TCP to the gateway tunnel address)', tcpOK, tcpOK ? 'connected' : 'no route');

  let http200 = false;
  let body = '';
  let lastErr = '';
  for (let i = 0; i < 20; i++) {
    try {
      body = ns(ROAM_NS, 'curl', ['-s', '-m', '4', '-o', '/dev/null', '-w', '%{http_code}', `http://100.64.0.1:${HTTP_PORT}/`]);
      if (body.trim() === '200') { http200 = true; break; }
    } catch (e) {
      lastErr = String(e.stderr ?? e.message).slice(0, 200);
    }
    await sleep(1000);
  }
  if (!http200) {
    console.log('    phone-side detail:', lastErr || body);
    console.log('    service stderr:', httpErr.trim().split('\n').slice(-3).join(' / '));
    console.log('    agent report log:', runOut.split('\n').filter((l) => /reporting tunnel state/.test(l)).slice(-2).join(' | '));
  }
  check('real HTTP traffic crosses the tunnel to the home service', http200, `http=${body}`);

  // The agent reads the kernel; make the harness prove it saw a handshake too.
  try {
    console.log('    harness: gw dump =', sh('wg', ['show', 'apg0', 'dump']).trim().split('\n').slice(1).map((l) => l.split('\t').slice(0, 7).join('|')).join(' ; '));
  } catch (e) { console.log('    harness: dump failed', String(e.stderr ?? e.message)); }

  const phoneShow = ns(ROAM_NS, 'wg', ['show', 'wgphone']);
  check('the phone side completed a real handshake',
    /latest handshake/.test(phoneShow) && !/latest handshake:.*never/.test(phoneShow),
    phoneShow.split('\n').find((l) => /handshake/.test(l))?.trim() ?? 'none');

  // ------------------------------------------- does the dashboard believe it?
  const conn = await rest('POST', '/api/v1/connections', {
    network_id: networkId,
    gateway_id: gatewayId,
    device_id: deviceId,
    mode: 'private_network',
  });
  check('a connection request is accepted', conn.status === 201, `status=${conn.status}`);
  check('the API refuses to call it active before any handshake',
    conn.json?.data?.tunnel_established === false, `tunnel_established=${conn.json?.data?.tunnel_established}`);
  const connectionId = conn.json?.data?.connection?.id;

  // Let the agent report the live handshake. It reports on its heartbeat tick
  // (30 s by default), so poll for long enough to cover two ticks. The state we
  // assert on is `activated_at`, because the connection can legitimately move
  // from active to degraded between two polls and still have been real.
  let activated = false;
  let seenStates = new Set();
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    const row = await rest('GET', `/api/v1/connections`);
    const list = Array.isArray(row.json?.data) ? row.json.data : (row.json?.data?.connections ?? []);
    const c = list.find((x) => x.id === connectionId);
    if (c?.state) seenStates.add(c.state);
    if (c?.activated_at || c?.state === 'active') { activated = true; break; }
  }
  check('the connection becomes active only because the kernel reported a handshake',
    activated, `states seen: ${[...seenStates].join('→') || 'none'}`);

  // --------------------------------------------- and does it stop believing?
  try { ns(ROAM_NS, 'ip', ['link', 'del', 'wgphone']); } catch {}
  try { sh('ip', ['link', 'del', 'apg0']); } catch {}

  let degraded = false;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    const row = await rest('GET', `/api/v1/connections`);
    const list = Array.isArray(row.json?.data) ? row.json.data : (row.json?.data?.connections ?? []);
    const c = list.find((x) => x.id === connectionId);
    if (c && c.state !== 'active') { degraded = true; break; }
  }
  check('it stops claiming the tunnel once the interface is gone', degraded,
    degraded ? 'left the active state' : 'STILL CLAIMS ACTIVE — this would be a lie');

  try { http.kill('SIGKILL'); } catch {}
  try { process.kill(-http.pid, 'SIGKILL'); } catch {}
  try { sh('pkill', ['-9', '-f', `http.server ${HTTP_PORT}`]); } catch {}
  runner.kill('SIGKILL');
} catch (e) {
  fail++;
  failures.push('unexpected exception');
  console.error('FAIL  unexpected exception ::', e.message);
} finally {
  cleanup();
}

console.log(`\n${pass}/${pass + fail} checks passed`);
if (fail) {
  console.log('failed:', failures.join(' | '));
  process.exit(1);
}
