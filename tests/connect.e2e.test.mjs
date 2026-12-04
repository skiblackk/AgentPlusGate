#!/usr/bin/env node
/**
 * Proves the "connect a device" path end to end, using the exact API the
 * dashboard calls.
 *
 * The important part is the last third: the generated .conf is not just
 * inspected, it is handed to real WireGuard, and traffic is pushed through it.
 * A profile that looks right but does not connect is the failure mode this test
 * exists to catch.
 *
 * Requires root, wireguard-tools, a running server and a running agent.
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
const check = (name, cond, detail = '') => {
  if (cond) {
    pass++;
    console.log(`PASS  ${name}${detail ? ` :: ${detail}` : ''}`);
  } else {
    fail++;
    failures.push(name);
    console.log(`FAIL  ${name}${detail ? ` :: ${detail}` : ''}`);
  }
};

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', ...opts });
const pubkeyOf = (priv) => sh('wg', ['pubkey'], { input: priv }).trim();
const WORK = '/tmp/apg-connect';
const ETC = `${WORK}/agent-etc`;
const NS = 'apg-client';

function cleanup() {
  for (const l of ['apg0', 'apg-vh', 'wg-client']) {
    try {
      sh('ip', ['link', 'del', l]);
    } catch {}
  }
  try {
    sh('ip', ['netns', 'del', NS]);
  } catch {}
  try {
    fs.rmSync(WORK, { recursive: true, force: true });
  } catch {}
}

async function rest(method, url, body, cookie) {
  const res = await fetch(`${APP}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  // Read the body once, here, and hand back a re-readable copy. Cloning after
  // json() has consumed the stream is what broke this before.
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

try {
  try { sh('pkill', ['-9', '-f', 'agentplus-gate-agent run']); } catch {}
  try { sh('pkill', ['-9', '-f', 'http.server 81']); } catch {}
  await sleep(300);
  cleanup();
  fs.mkdirSync(ETC, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(ETC, 'machine-id'), `connect-${Date.now()}\n`);

  console.log(`\n=== AgentPlus Gate :: connect a device with a WireGuard profile (${APP}) ===\n`);

  // ------------------------------------------------------------------ account
  const email = `connect.${Date.now()}@gmail.com`;
  const password = 'Gate-Tester-2026!';
  const signup = await rest('POST', '/api/v1/auth/signup', { email, password, full_name: 'Connect Test' });
  check('account created', signup.status === 201, `status=${signup.status}`);

  const signin = await fetch(`${APP}/api/v1/auth/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = signin.headers.getSetCookie().find((c) => /auth-token=/.test(c)).split(';')[0];

  const net = await rest('POST', '/api/v1/networks', { name: 'Home' }, cookie);
  const networkId = net.json.data.id ?? net.json.data.network?.id;
  const gw = await rest('POST', '/api/v1/gateways', { network_id: networkId, name: 'Home gateway' }, cookie);
  const gatewayId = gw.json.data.id ?? gw.json.data.gateway?.id;

  await fetch(`${SB}/rest/v1/gate_gateways?id=eq.${gatewayId}`, {
    method: 'PATCH',
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'approved' }),
  });

  // --------------------------------------------------------- agent up + running
  const enr = await rest('POST', `/api/v1/gateways/${gatewayId}/enrollment`, null, cookie);
  const enrollToken = enr.json.data.token;
  const enrollProc = spawn(AGENT_BIN, ['enroll', '--token', enrollToken, '--server', APP], {
    env: { ...process.env, AGENTPLUS_ETC_DIR: ETC },
    stdio: 'ignore',
  });
  await new Promise((r) => enrollProc.on('exit', r));

  const runner = spawn(AGENT_BIN, ['run'], {
    env: { ...process.env, AGENTPLUS_ETC_DIR: ETC },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let runOut = '';
  runner.stdout.on('data', (d) => (runOut += d));
  runner.stderr.on('data', (d) => (runOut += d));

  let iface = false;
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    try {
      if (sh('ip', ['-o', 'link', 'show', 'dev', 'apg0']).includes('apg0')) { iface = true; break; }
    } catch {}
  }
  check('the agent is running with a real interface', iface);

  // ------------------------------------------------------------- the device
  const dev = await rest('POST', '/api/v1/devices', {
    network_id: networkId, name: 'My phone', platform: 'android',
  }, cookie);
  const deviceId = dev.json.data.id ?? dev.json.data.device?.id;

  // A device must NOT be able to get a profile before it is approved.
  const privBefore = sh('wg', ['genkey']).trim();
  const early = await rest('POST', `/api/v1/devices/${deviceId}/tunnel/key`,
    { public_key: pubkeyOf(privBefore) }, cookie);
  check('a pending device can register its key', early.status === 200, `status=${early.status}`);

  const earlyProfile = await rest('POST', `/api/v1/devices/${deviceId}/tunnel/profile`,
    { private_key: privBefore }, cookie);
  check('but it is refused a profile until approved',
    earlyProfile.status === 403 && /approve/i.test(earlyProfile.json?.error?.message ?? ''),
    `status=${earlyProfile.status} code=${earlyProfile.json?.error?.code}`);

  // Approve it, and grant the allow rule the permission matrix requires.
  await fetch(`${SB}/rest/v1/gate_devices?id=eq.${deviceId}`, {
    method: 'PATCH',
    headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'approved', approved_at: new Date().toISOString() }),
  });
  await fetch(`${SB}/rest/v1/gate_permissions`, {
    method: 'POST',
    headers: {
      apikey: SECRET, Authorization: `Bearer ${SECRET}`,
      'Content-Type': 'application/json', Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      device_id: deviceId, network_id: networkId, mode: 'private_network',
      resource: 'lan', allowed: true,
    }),
  });

  // ------------------------------------------- device generates its own keys
  // Exactly what the browser panel does: keypair on the device, public half
  // registered, private half kept.
  const priv = sh('wg', ['genkey']).trim();
  const pub = pubkeyOf(priv);
  const reg = await rest('POST', `/api/v1/devices/${deviceId}/tunnel/key`, { public_key: pub }, cookie);
  check('the device registers the public half of its key', reg.status === 200, `status=${reg.status}`);

  const status = await rest('GET', `/api/v1/devices/${deviceId}/tunnel`, null, cookie);
  check('the device can read its own tunnel status', status.status === 200,
    `blockers=${(status.json?.data?.blockers ?? []).join(',') || 'none'}`);

  // ------------------------------------------------- the profile the phone gets
  const profile = await rest('POST', `/api/v1/devices/${deviceId}/tunnel/profile`,
    { private_key: priv, format: 'config' }, cookie);
  const conf = profile.text;
  check('a config is issued', profile.status === 200 && conf.includes('[Interface]'),
    `status=${profile.status}`);
  check('the config contains no placeholder endpoint',
    !/REPLACE|PLACEHOLDER|endpoint\s*=\s*$/i.test(conf),
    conf.split('\n').find((l) => l.startsWith('Endpoint')) ?? 'missing');
  check('the private key in the config is the device\'s own',
    conf.includes(priv), 'matches device key');
  check('the profile tells the client not to cache it',
    /no-store/.test(profile.headers.get('cache-control') ?? ''),
    profile.headers.get('cache-control') ?? 'none');

  // QR is what a phone actually scans.
  const qr = await rest('POST', `/api/v1/devices/${deviceId}/tunnel/profile`,
    { private_key: priv, format: 'qr' }, cookie);
  check('a QR code is generated for the official app',
    qr.status === 200 && typeof qr.json?.data?.svg === 'string' && qr.json.data.svg.startsWith('<svg'),
    `svg bytes=${qr.json?.data?.svg?.length ?? 0}`);

  // --------------------------------------- does the generated config WORK?
  // Rename the interface so it does not collide with the gateway's apg0, and
  // point the endpoint at the host over a veth link (this sandbox cannot be
  // reached from the public internet). Everything else is used verbatim.
  const endpoint = conf.match(/^Endpoint = (.+)$/m)?.[1];
  check('the endpoint is a real host:port', /^[\w.:\[\]-]+:\d+$/.test(endpoint ?? ''), endpoint ?? 'missing');

  fs.writeFileSync(`${WORK}/client.key`, priv + '\n', { mode: 0o600 });

  sh('ip', ['netns', 'add', NS]);
  sh('ip', ['-n', NS, 'link', 'set', 'lo', 'up']);
  sh('ip', ['link', 'add', 'apg-vh', 'type', 'veth', 'peer', 'name', 'apg-vp']);
  sh('ip', ['link', 'set', 'apg-vp', 'netns', NS]);
  sh('ip', ['addr', 'add', '10.210.0.1/30', 'dev', 'apg-vh']);
  sh('ip', ['link', 'set', 'apg-vh', 'up']);
  sh('ip', ['-n', NS, 'addr', 'add', '10.210.0.2/30', 'dev', 'apg-vp']);
  sh('ip', ['-n', NS, 'link', 'set', 'apg-vp', 'up']);

  const gwPub = conf.match(/^PublicKey = (.+)$/m)?.[1];
  const assigned = conf.match(/^Address = (.+)$/m)?.[1];
  const allowed = conf.match(/^AllowedIPs = (.+)$/m)?.[1];

  sh('ip', ['link', 'add', 'wg-client', 'type', 'wireguard']);
  sh('ip', ['link', 'set', 'wg-client', 'netns', NS]);
  sh('ip', ['-n', NS, 'addr', 'add', assigned, 'dev', 'wg-client']);
  sh('ip', ['-n', NS, 'link', 'set', 'wg-client', 'up']);
  sh('ip', ['netns', 'exec', NS, 'wg', 'set', 'wg-client', 'private-key', `${WORK}/client.key`]);
  sh('ip', ['netns', 'exec', NS, 'wg', 'set', 'wg-client', 'peer', gwPub,
    'allowed-ips', allowed, 'endpoint', `10.210.0.1:${endpoint.split(':').pop()}`]);

  // Let the agent pick up the new peer.
  let peerOnGateway = false;
  for (let i = 0; i < 45; i++) {
    await sleep(1000);
    try {
      if (sh('wg', ['show', 'apg0', 'peers']).includes(pub)) { peerOnGateway = true; break; }
    } catch {}
  }
  check('the agent programmed the new peer from the profile', peerOnGateway);

  // A service only reachable through the tunnel.
  fs.writeFileSync(`${WORK}/index.html`, 'connected through AgentPlus Gate\n');
  const port = String(8150 + (process.pid % 40));
  // The reachable address is what AllowedIPs points at — the gateway's tunnel
  // address — not this client's own address.
  const reachable = (allowed.split(',')[0] ?? '100.64.0.1/32').trim().replace(/\/\d+$/, '');
  const httpSrv = spawn('python3',
    ['-m', 'http.server', port, '--bind', reachable, '--directory', WORK],
    { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let httpErr = '';
  httpSrv.stderr.on('data', (d) => (httpErr += d));
  httpSrv.on('error', (e) => (httpErr += ` spawn-error: ${e.message}`));
  await sleep(2000);
  const listening = (() => {
    try { return sh('ss', ['-ltn']).split('\n').filter((l) => l.includes(port)).join(' '); } catch { return ''; }
  })();
  check('the test service is listening on the tunnel address', listening.length > 0,
    listening || `nothing on ${port}; stderr=${httpErr.slice(0, 120)} exit=${httpSrv.exitCode}`);

  // Bring the client's route up explicitly and exercise the tunnel with a raw
  // TCP connect first: that isolates "no route" from "server not answering".
  sh('ip', ['-n', NS, 'route', 'replace', allowed.split(',')[0].trim(), 'dev', 'wg-client']);

  let tcpOK = false;
  let tcpDetail = '';
  for (let i = 0; i < 15; i++) {
    try {
      tcpDetail = sh('ip', ['netns', 'exec', NS, 'python3', '-c',
        `import socket\ntry:\n s=socket.socket();s.settimeout(3);s.connect(('${reachable}',${port}));print('OK')\nexcept Exception as e: print('ERR',type(e).__name__,e)`]);
      if (/OK/.test(tcpDetail)) { tcpOK = true; break; }
    } catch (e) { tcpDetail = `${e.stderr ?? ''}${e.message}`.slice(0, 200); }
    await sleep(1000);
  }
  if (!tcpOK) {
    try { console.log('    gw listen:', (sh('ss', ['-lunp']).split('\n').filter((l) => /51820/.test(l)).join(' ') || 'GATEWAY NOT LISTENING ON UDP 51820')); } catch {}
    try { console.log('    gw iface :', sh('ip', ['-o', 'link', 'show', 'dev', 'apg0']).trim().slice(0, 120)); } catch {}
    try { console.log('    gw addrs :', sh('ip', ['-o', 'addr', 'show', 'dev', 'apg0']).trim().slice(0, 120)); } catch {}
    try { console.log('    gw routes:', sh('ip', ['route', 'show', 'dev', 'apg0']).trim() || 'NO ROUTES ON apg0'); } catch {}
    try { console.log('    gw all rt:', sh('ip', ['route', 'get', assigned]).trim()); } catch (e) { console.log('    gw route-get failed:', String(e.stderr ?? e.message).slice(0,80)); }
    try { console.log('    client wg:', sh('ip', ['netns', 'exec', NS, 'wg', 'show', 'wg-client'])
      .split('\n').filter((l) => /handshake|transfer|endpoint/.test(l)).map((l) => l.trim()).join(' | ')); } catch {}
    try { console.log('    gateway wg:', sh('wg', ['show', 'apg0']).split('\n')
      .filter((l) => /handshake|transfer|peer/.test(l)).map((l) => l.trim()).join(' | ').slice(0, 300)); } catch {}
    console.log('    tcp:', tcpDetail.trim().slice(0, 160), '| service:', httpErr.slice(0, 100));
  }
  check('the profile reaches the gateway over the tunnel', tcpOK, tcpOK ? 'connected' : 'no route');

  let ok = false;
  let got = '';
  for (let i = 0; i < 20; i++) {
    try {
      got = sh('ip', ['netns', 'exec', NS, 'curl', '-s', '-m', '4',
        `http://${reachable}:${port}/`]);
      if (/connected through AgentPlus Gate/.test(got)) { ok = true; break; }
    } catch (e) {
      got = `${e.stderr ?? ''}${e.message}`.slice(0, 160);
    }
    await sleep(1000);
  }
  if (!ok) console.log('    client detail:', got.trim().slice(0, 200), '| service:', httpErr.slice(0, 120));
  check('the GENERATED PROFILE carries real traffic through the tunnel', ok,
    ok ? 'fetched the page' : 'no traffic');

  try { httpSrv.kill('SIGKILL'); } catch {}
  try { sh('pkill', ['-9', '-f', `http.server ${port}`]); } catch {}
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
