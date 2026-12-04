# AgentPlus Gate — Phase 2 Completion Report

**Phase:** 2 — Gateway agent (Go) and the agent control plane
**Date:** 2026-12-03
**Commit:** `ee1d472` (agent API, Go agent, replay protection) + this report
**Production:** https://agentplus-gate.vercel.app
**Database:** `olggwudubbybeuchjfhk` (PostgreSQL 17.12)

Definition of done from the Phase 1 report was:

> a real Linux host enrolled against this production schema, visible as `online` in the
> dashboard purely from its own heartbeats, and reverting to `stale` within 2 minutes of
> stopping the service.

**Status: met.** The host is this Linux sandbox, driving the real compiled agent binary.
The one thing genuinely still missing is the WireGuard interface itself, which is Phase 3
by design — see §8.

---

## 1. Features completed

### Gateway agent (`gateway/`)

| Feature | State |
| --- | --- |
| `enroll` — exchange single-use token for a credential | Done |
| `run` — heartbeat loop with jittered exponential backoff | Done |
| `status` — local + server view, read-only | Done |
| `doctor` — prerequisites, permissions, connectivity | Done |
| `logout` — remove local credential and key | Done |
| WireGuard Curve25519 keypair generated on host | Done |
| Private key file mode 0600, directory 0700 | Done |
| Private key never transmitted, logged, or stored server-side | Done, tested |
| Structured single-line logs suitable for journald | Done |
| SIGTERM-clean shutdown | Done, tested |
| Refuse plain `http://` to a remote host | Done, tested |
| Refuse redirects (credential cannot follow a 307) | Done, tested |
| Reject oversized responses rather than truncating them | Done, tested |
| Static `CGO_ENABLED=0` build, no libc dependency | Done, 5.5 MB |
| Cross-compile targets linux/amd64, arm64, arm | Makefile `dist` |
| systemd unit with `ProtectSystem=strict` etc. | Done |
| Installer script | Done |
| WireGuard interface programming | **Not in this phase** (Phase 3) |

### Agent control plane (`/api/v1/agent/*`)

| Endpoint | Behaviour |
| --- | --- |
| `POST /agent/enroll` | Token → one-time agent secret. Atomic token claim, per-IP rate limit, `hardware_id` collision → 409, no status change |
| `POST /agent/heartbeat` | The **only** path to `online`. Status derived server-side from the agent's self-check; the agent cannot request a status |
| `GET /agent/config` | Server-side policy: gateway state, network mode, approved device count |

Security properties, each covered by a test:

- Agent credential is `agsk_…`, stored **only** as SHA-256; no column can return it.
- Every authenticated call carries a random 16-byte nonce; a reused nonce is rejected
  (`409 replayed_request`). Nonces are reaped after 15 minutes.
- Request timestamps more than 5 minutes out are rejected (`422 timestamp_out_of_window`).
- An enrolled but unapproved gateway may enrol and identify itself, but **may not report
  liveness** (`403 awaiting_approval`).
- A revoked gateway is refused at the agent API (`403 gateway_revoked`) and the agent stops
  instead of retrying.
- Enrolment tokens are HMAC-derived from a server-side secret and stored as SHA-256 only,
  so a database dump cannot reproduce or forge a token.

---

## 2. Files created / modified

**Created — Go agent (21 files)**

```
gateway/go.mod  go.sum  Makefile  install.sh  .gitignore
gateway/cmd/agentplus-gate-agent/main.go
gateway/internal/agent/agent.go           enroll + heartbeat loop + status
gateway/internal/agent/proc.go
gateway/internal/agent/agent_test.go
gateway/internal/api/client.go            typed client, 3 endpoints
gateway/internal/api/client_test.go
gateway/internal/config/state.go          credential persistence, AuthToken()
gateway/internal/config/state_test.go
gateway/internal/crypto/keys.go           Curve25519 keygen/parse/load
gateway/internal/crypto/keys_test.go
gateway/internal/hostinfo/hostinfo.go     machine-id, distro, LAN/WAN facts
gateway/internal/logging/logging.go       journald-friendly logs
gateway/deploy/agentplus-gate-agent.service
```

**Created — web/API**

```
src/lib/agent-auth.ts                     credential + nonce authentication
src/lib/gateway-liveness.ts               single source of truth for liveness
src/app/api/v1/agent/enroll/route.ts
src/app/api/v1/agent/heartbeat/route.ts
src/app/api/v1/agent/config/route.ts
supabase/migrations/0006_agent_credentials.sql
tests/agent.test.mjs
```

**Modified**

```
src/lib/api.ts                            Bearer-token authentication (was cookie-only)
src/lib/supabase/server.ts                createSupabaseTokenClient()
src/lib/cn.ts                             liveness re-exported, duplicate removed
src/components/dashboard/ui.tsx           awaiting_first_heartbeat chip
src/app/api/v1/gateways/[id]/enrollment/route.ts   HMAC token, already-enrolled guard
src/app/api/v1/health/route.ts            reports the real agent-API state
.github/workflows/ci.yml                  new Go job: gofmt, vet, test -race, build
.env.example                              new key names + signing key
```

---

## 3. Technologies integrated

- **Go 1.23.4**, stdlib only apart from `golang.org/x/crypto` (Curve25519).
- **WireGuard key format** implemented directly: clamping, base64, `Public()` via X25519.
  Verified against an OpenSSL-derived public key, not against our own output.
- **systemd** hardening directives; **journald** logging.
- **GitHub Actions** job for the agent, pinned to `gateway/go.mod`.
- Supabase: `SECURITY DEFINER` RPCs, RLS, service-role scoping.
- Node's `crypto` for HMAC token derivation and constant-time comparison.

No third-party networking product was integrated, so the licensing question flagged in
Phase 1 (Headscale/WireGuard redistribution terms) is still open and still Phase 3.

---

## 4. Database changes

Migration `0006_agent_credentials`:

- `gate_gateways` + `agent_secret_hash`, `agent_secret_issued_at`,
  `agent_secret_rotated_at`, `enrolled_at`
- constraint `gate_gateways_secret_consistency` — a credential implies enrolment
- table `gate_agent_nonces` (RLS on, **no policies**, revoked from anon/authenticated)
- `gate_consume_nonce(uuid, text) → boolean` — SECURITY DEFINER, service_role only
- `gate_reap_nonces() → integer` — housekeeping
- `gate_gateway_liveness(status, last_seen_at, interval) → text` — derived liveness

Applied to `olggwudubbybeuchjfhk` and verified: 13 tables, 13 with RLS, 28 policies.

---

## 5. Tests performed

### Go unit and integration tests (`go test ./...`)

| Area | Coverage |
| --- | --- |
| Crypto | Known-vector public key derivation (cross-checked with OpenSSL), clamping on 64 generated keys, uniqueness over 128 keys, garbage rejection, `LoadOrCreate` 0600 + no temp leftovers, `Load` never creates |
| Config | Round trip, 0600, incomplete/corrupt state, idempotent `Clear`, URL normalisation (https-only for remote hosts), `AuthToken` format |
| API client | Payload shape, credential parsing, error envelope → typed error, retry/fatal classification, bearer header, redirect refusal, oversize rejection, nonce uniqueness, config query params |
| Agent loop | Backoff sequence and 5-minute cap, jitter bounds, context cancellation, **fatal error is not retried**, retry-then-succeed, not-enrolled handling |

### End-to-end against the real binary and real database (`tests/agent.test.mjs`)

**39/39.** Highlights:

- real Supabase user → network → gateway → token → compiled agent `enroll`
- token hash verified against `SHA-256(token)` in the database
- token reuse rejected; invalid token rejected by the binary itself
- `status` proven not to create key material
- private key 0600, absent from `state.json`, never in a request or log
- server holds only the public key
- unapproved gateway → `403 awaiting_approval`
- after approval, a real heartbeat makes the gateway `online`
- `live: true, heartbeat_age_seconds: 1`
- replayed nonce → `409`; wrong secret → `401`; no credential → `401`;
  skewed timestamp → `422`; forged `status` in body ignored
- SIGTERM stop → **not-live after 119 s** (inside the 2-minute contract)
- revoke → agent API `403 gateway_revoked`
- audit trail contains `gateway.reserved`, `gateway.enrollment_token_issued`, `gateway.enrolled`
- a dashboard session still cannot set a gateway online (`422`)

### Regression

- `tests/rls.test.mjs` — **30/30**
- `tests/api.test.mjs` — **37/37**

**Total: 106 checks passing.**

---

## 6. Test results — defects found and fixed

Every one of these was found by running the tests, not by reading the code.

| # | Defect | Severity | Fix |
| --- | --- | --- | --- |
| 1 | The versioned API **only** accepted cookie sessions. No non-browser client — agent, Tauri, Flutter — could ever authenticate | **critical** | Bearer-token authentication via a publishable-key client; RLS still applies |
| 2 | Agent sent a bare secret instead of `<gateway_id>.<secret>` → every heartbeat 401 | **critical** | `State.AuthToken()`, one place composes it |
| 3 | `status` created WireGuard key material as a side effect of a read; the following `enroll` then reported "reused existing" | high | `wgcrypto.Load` (read-only) for status; regression test |
| 4 | Enrolment failures returned a bare 500 with **no server-side logging** — undiagnosable | high | Structured `console.error` + specific 409 for duplicate `hardware_id` |
| 5 | Oversized response bodies were silently truncated and parsed as valid | medium | Read `max+1` and refuse |
| 6 | Liveness logic duplicated between `cn.ts` and the API | medium | Single module, re-exported |
| 7 | `/api/v1/health` still claimed the agent API was "not yet deployed" | medium | Reports endpoint state, signing-key configuration, enrolled count |

Two test failures were **test** bugs, not product bugs, and are recorded here for honesty:
the public-key regex rejected valid 44-char base64, and the activity endpoint returns
`{items,total}` rather than a bare array.

---

## 7. Deployment status

| Item | Status |
| --- | --- |
| Migration `0006` applied | **Live** |
| `AGENT_ENROLLMENT_SIGNING_KEY` in Vercel (encrypted) | **Set** |
| Production deploy of `ee1d472` | **Ready / promoted** |
| `/api/v1/agent/enroll` reachable in production | **Yes** (`422` on an empty body, `401` for a bad token) |
| `/api/v1/agent/heartbeat` requires credentials | **Yes** (`401`) |
| `/api/v1/health` | `ok:true`, database reachable, agent API reported accurately |
| Go agent CI job | Added; runs on push |

---

## 8. Outstanding issues

| # | Issue | Impact | Owner |
| --- | --- | --- | --- |
| 1 | **No WireGuard interface is created.** The agent reports `wg_interface_up: false` honestly; there is no tunnel | no traffic can flow yet — that is Phase 3 | me |
| 2 | `hardware_id` is globally unique, so one physical host cannot be enrolled on two networks | deliberate, but a real constraint for multi-home users | decide in Phase 3 |
| 3 | The agent secret never rotates | long-lived credential; rotation designed (`agent_secret_rotated_at`) but not implemented | Phase 3 |
| 4 | Nonce reaping is only called from tests, not on a schedule | table grows slowly (one row per heartbeat) | add `pg_cron` in Phase 7 |
| 5 | Agent has no self-update or release signing | operator updates manually | Phase 3 |
| 6 | `touch_updated_at`/liveness now in two places (SQL + TS) | guarded only by a test | Phase 7 |
| 7 | Repo is still public and now contains agent internals | design disclosure | your call |
| 8 | Supabase DB password and three API keys were pasted in chat | rotate when convenient | you |
| 9 | **Email addresses are not verified.** Signup creates accounts directly so it does not depend on the mail service; `user_metadata.email_verified` is `false` and the UI says so | someone could register an address they do not own. Must be replaced by a verified flow before public launch | Phase 7 |
| 10 | The project's mailer is Supabase's shared SMTP, capped at ~2 messages/hour, and the connector cannot configure it | password-reset mail will fail under load until custom SMTP is set | you: configure SMTP in the dashboard |
| 11 | `/forgot-password` and `/reset-password` still import the Supabase browser client (the reset link it produces is a `#access_token` fragment the client must read) | those two pages still download the full bundle; lower traffic than sign-in, not yet converted | Phase 3 |

---

## 9c. Latency fix — "creating an account takes forever, signing in also takes forever"

**Reported:** account creation and sign-in were both slow enough to be a product problem,
not a polish item.

Everything below was measured from Nairobi against the deployed site, before and after
each change. Nothing was declared fixed without numbers.

### What was actually slow

| Symptom | Measured (before) | Cause |
| --- | --- | --- |
| `/register` | 0.42–0.64 s | middleware awaited a Supabase Auth round trip on **every** matched request, including public pages |
| `/register`, `/login` download | **810 KB** of JS, 10 chunks | the pages imported `@supabase/supabase-js` just to call `signInWithPassword` / `setSession` |
| sign-up request | 0.98–1.67 s | two sequential Supabase Auth hops (create user, then a token grant) plus two rate-limit RPCs |
| every function call | +~75 ms per DB round trip | functions ran in `iad1` (US East) while Supabase is in `eu-west-1` |

### What changed

1. **Middleware** only talks to Supabase where the answer changes an outcome: never on
   public pages, only when a session cookie exists on auth pages, always on protected
   pages. (`4a5e7f4`)
2. **Sign-up** creates the account and mints the session in one request, and writes the
   `sb-<ref>-auth-token` cookies itself; the browser made one request instead of two.
   Migration `0007` adds `gate_rate_limit_hit2()`, so both limits are consumed in a single
   RPC instead of two. (`2c40f53`)
3. **Functions run in `lhr1`** (`vercel.json`), ~10–20 ms from the database instead of
   ~75–90 ms, and much closer to the users this is built for. (`0ab9651`)
4. **Sign-in** no longer imports the Supabase client. New `POST /api/v1/auth/signin`
   exchanges credentials for a token pair and sets the same cookies. (`722c9a2`)

### Measured result

| | Before | After |
| --- | --- | --- |
| `/register` | 0.42–0.64 s | **0.22–0.25 s** (warm) |
| `/login` | 0.34 s + 810 KB of JS | **0.12–0.22 s** + **574 KB** |
| sign-up, wall clock from Nairobi | 0.98–1.67 s | **0.59–0.95 s** |
| sign-up, server-side function | ~1.08 s | **0.34–0.60 s** |
| sign-in | 0.33 s + full client download | **0.42–0.51 s**, no download |
| function region | `iad1` | **`lhr1`** |

The remaining sign-up time is three sequential Supabase calls (rate limit, create user,
token grant), which cannot be parallelised or removed without giving up account integrity.
Each is now a short hop instead of a transatlantic one.

**Kept as a permanent instrument:** the sign-up endpoint returns a `Server-Timing` header,
so a future regression can be attributed per hop with one `curl` instead of a rebuild:

```
server-timing: pre;dur=2, ratelimit;dur=86, create_user;dur=207, token;dur=339,
               session;dur=340, total;dur=340
```

### Deliberately not done

- **Streaming or optimistic UI on sign-up.** It would only hide the remaining ~0.3 s, and
  this endpoint is also the API other clients use.
- **Skipping the rate limit on the happy path.** It is one RPC (~80 ms) and removing it
  would make account creation an unthrottled public endpoint.
- **A custom SMTP provider.** It is the real fix for issue #10 (password-reset mail), but
  it needs an account and credentials from you; it does not affect sign-up or sign-in
  latency, because neither of them sends mail.

Tests after this work: `signup` **24/24** (8 new sign-in checks, including that a wrong
password and an unknown address are indistinguishable), `rls` 30/30, `api` 37/37.

---

## 9. Required credentials / infrastructure

**Already configured:** Supabase URL + publishable + secret keys, `SUPABASE_JWKS_URL`,
`AGENT_ENROLLMENT_SIGNING_KEY`, Vercel project, GitHub link.

**Needed for a real rollout (not needed for development):**

- A Linux host with systemd and root — the agent must run as root to program WireGuard
  in Phase 3. Any Debian/Ubuntu/Raspberry Pi OS machine works today for enrolment.
- For Phase 3: a dedicated Linux box for the coordination service (Headscale or
  equivalent), its TLS certificate, and a decision on the provider licence terms.

**Blocked / not attempted:** none this phase. Unlike Phase 1, a Go toolchain could be
installed here, so the agent was really compiled and really tested.

---

## 9b. Sign-up fix (post-Phase-2 defect report)

**Reported:** "i cant create an account".

**Root cause, reproduced before changing anything:** the new project sends confirmation
mail through Supabase's shared SMTP with `rate_limit_email_sent = 2`. Because
`mailer_autoconfirm = false`, every signup required a delivered email, so the third signup
in an hour returned:

```
HTTP 429 {"code":429,"error_code":"over_email_send_rate_limit","msg":"email rate limit exceeded"}
```

The account was never created and the raw error was shown to the user. A second, quieter
bug: `example.com` addresses were accepted by the form and then rejected by Supabase with
`email_address_invalid` — the placeholder in the email field is exactly that domain.

**Fix:** `POST /api/v1/auth/signup` creates the account server-side with the service client,
confirmed, so registration no longer depends on outbound mail. The browser then signs in
with the password it already has. Supabase remains the only account store and the profile
trigger still runs. `AUTH_USE_SUPABASE_CONFIRMATION=true` restores the native flow once
custom SMTP exists.

Also added: one shared error mapper for register/login/reset (no raw payloads, no account
enumeration, every message actionable), client-side email and password validation matching
the server, and two-layer rate limiting — 30/minute per IP (so carrier-grade NAT users are
not locked out) plus 5/hour per address.

**Verified:** `tests/signup.test.mjs` **16/16**, including a 3-signup burst, a 12-signup
burst from one IP, and per-address limiting. Against production: signup `201`, immediate
sign-in `200`, `/register` and `/login` `200`. Phase 1 regressions unchanged at 30/30 and
37/37.

---

## 9d. Phase 3 started — the data plane (real WireGuard)

**Question that prompted this:** "can the current system enable me to access my home wifi
through my phone when I am not around my house?" At the time the honest answer was **no**.
The agent enrolled and heartbeated; it never created an interface, and there was no client.

The gateway half of that is now built and verified against a real kernel.

### What now exists

| Piece | State |
| --- | --- |
| `gateway/internal/tunnel` — programs and inspects `apg0` | built, 6 tests against the real kernel |
| Agent reconciliation loop (fetch intent → program → report reality) | built |
| `GET /api/v1/agent/tunnel` — approved peers only | built |
| `POST /api/v1/agent/tunnel/report` — kernel facts only | built |
| `gate_tunnel_peers` + two guard triggers (migration `0008`) | applied |
| Connection lifecycle driven by real handshakes | verified |
| Device/client that a phone can run | **still missing** (Phase 6) |

### The honesty rules, enforced

1. A peer can only exist for an **approved** device with an explicit **allow rule** — a
   database trigger, not an API convention. Verified: an unpermitted device is refused 403.
2. Only a **real handshake** may make a connection `active`. The agent reports a
   zero timestamp when none has happened, and the server ignores any boolean claim.
3. Only the gateway may write tunnel state; a browser session that tries is rejected by
   `gate_tunnel_peers_guard_reality()`.
4. The private key is generated **on the host**, stored `0600`, and never transmitted.
   The server only ever holds the public half.

### Three real bugs the end-to-end test caught

Each of these would have shipped as "the tunnel is up but nothing works":

- The gateway was given the peer's **reach list** (the LAN) as `allowed-ips` instead of
  the device's **own tunnel IP**. WireGuard then drops every packet as unattributable:
  handshake never completes, no error anywhere.
- `wg set` installs **no routes** — `wg-quick` normally derives them. Without one, replies
  from the home network had nowhere to go. Routes are now added explicitly, and *after*
  link-up, because the kernel refuses a route through a device that is down.
- A stale agent bound to the same gateway silently pruned peers every tick, which looks
  exactly like a broken tunnel. The test harness now kills strays first.

### Verified end to end (`tests/tunnel.e2e.test.mjs`, 20/20)

Account → network → gateway → approval → enrolment token → **real agent binary** → real
`apg0` interface → real device peer → an isolated network namespace acting as the phone
over a veth link → real handshake → **real HTTP 200 through the tunnel** → the dashboard
connection becoming `active` only after that handshake → and leaving the active state when
the interface is destroyed.

### What is still required before it works for a real phone

1. **Something at home to run the agent.** The user has no host yet; the agent needs a
   Linux box (Raspberry Pi, mini-PC, or a router that can run containers) as root.
2. **Device-side client.** Either the Tauri/Flutter apps (chosen direction, Phase 5–6) or,
   much sooner, exporting a WireGuard profile the phone imports into the official app.
3. **Reachability.** The user reports a public IP, so `wg_endpoint` can be the real
   address; that column exists and the agent reports it.
4. **Revocation teardown** beyond the peer level (Phase 3, second half).

---

## 9e. Connect a phone today — WireGuard profile export

**Decision:** rather than waiting for the native clients, the same tunnel is now
exportable as a standard WireGuard profile. A phone imports it into the official
WireGuard app and is connected. Nothing here is throwaway: the Tauri and Flutter
clients will consume the identical configuration.

### The path a person takes

1. Open **Devices**, approve the phone, grant it access (the existing permission matrix).
2. Press **Connect**. The browser generates a keypair with WebCrypto (X25519).
3. Scan the QR code with the WireGuard app, or download the `.conf`.
4. The dashboard shows the device connected only once a real handshake arrives.

### What makes it safe

- **The private key is generated on the device.** Only the public half is registered.
  It is never stored, never logged, and we cannot recover it. A database breach does
  not expose anyone's tunnel.
- **A key grants nothing by itself.** The device must still be approved, and the
  permission matrix must still allow the mode. Both are enforced in the database
  function the profile endpoint calls, so calling the API directly does not help.
- **Key material is never cached**: the profile response carries `no-store`.
- **No placeholder endpoints.** If the gateway has not reported a public address, the
  endpoint returns `409 endpoint_unknown` with an explanation instead of a config that
  would silently fail on the phone.

### Two real bugs this work uncovered

Both were invisible to code review and to any test that merely inspected the config:

1. **The address allocator handed out the gateway's own IP.** It started at
   `100.64.0.1`, which is the gateway. The first client on every network was given
   that address, so its traffic looped back into the host: a peer that never
   handshakes, and traffic delivered to the wrong machine. Migration `0010` starts
   clients at `.2`, reserves `.1`, reuses freed addresses, and adds a `CHECK`
   constraint so it cannot regress.
2. **A device could get a profile before approval.** Fixed by provisioning through
   `gate_provision_device_tunnel()`, which re-checks approval and the allow rule and
   returns `403 device_not_approved`.

### Verified (`tests/connect.e2e.test.mjs`, 16/16)

Account → network → gateway → agent running → device → **pending device refused a
profile** → approve → device registers only its public key → `.conf` issued with a real
discovered endpoint (`136.86.215.159:51820` in the test run) → QR code generated →
**that exact config loaded into a real WireGuard client and used to fetch a page over
the tunnel** → no-store headers present.

### What the user still needs

1. **A Linux host at home** running the agent (Pi, mini-PC, or a container-capable
   router). Nothing else works without it.
2. **A port opened** for UDP 51820 on the home router, forwarded to that host, if the
   ISP does not already pass it.
3. **The WireGuard app** on the phone, from the official store listing.

Known limitation, stated plainly: this is one-tunnel-per-device with no DNS push and no
split-tunnel UI. The native clients add those; the export path does not need to.

---

## 10. Next development phase

**Phase 3 — Home Network Anywhere (the tunnel itself).** Planned, not started:

1. Evaluate and licence-check Headscale vs. running WireGuard coordination directly;
   record the decision and the redistribution terms before writing code.
2. Coordination service on a dedicated Linux host with real TLS, its own database.
3. `POST /api/v1/agent/peers` — versioned, server-driven WireGuard peer provisioning for
   approved devices only. The agent must never accept a peer the server did not authorise.
4. Agent programs the interface: `wg set`, route to the home LAN only, `wg-quick` teardown
   on stop, key material from the existing 0600 file.
5. Per-device permission enforcement at the gateway, plus connection lifecycle
   (`requested → active → ended`) driven by real tunnel state.
6. Extend the suites: tunnel up/down, peer authorisation, permission denial,
   revocation tearing down a live tunnel.

**Definition of done:** a real device, on a different network, reaches one port on the home
LAN through a real WireGuard tunnel, and the dashboard shows the connection only while that
tunnel is genuinely up.
