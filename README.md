# AgentPlus Gate

[![CI](https://github.com/skiblackk/AgentPlusGate/actions/workflows/ci.yml/badge.svg)](https://github.com/skiblackk/AgentPlusGate/actions/workflows/ci.yml)

**Connect to home. From anywhere.**
A product by AgentPlus · Nairobi, Kenya

AgentPlus Gate gives people a secure, authorised path back to their home network from
anywhere in the world — to reach their own computers and devices, and optionally to route
their internet through their home connection.

> **Current release: `v1.0.0-phase1`** — the web control plane, database, security model
> and API are live and tested. The gateway agent and the real tunnel transport are
> Phases 2–3 and are **not** implemented yet. Nothing in this codebase fakes a
> connection; see [Honesty contract](#honesty-contract).

---

## What is actually built (Phase 1)

| Area | Status |
| --- | --- |
| Landing page, branding, responsive design | ✅ built |
| Registration, login, password recovery, reset | ✅ built (Supabase Auth) |
| Onboarding wizard → network creation | ✅ built |
| Dashboard overview with **real** aggregates | ✅ built |
| My Networks (create/edit/delete) | ✅ built |
| My Gateways (reserve/approve/revoke/enrolment token) | ✅ built |
| My Devices (register/approve/suspend/revoke) | ✅ built |
| Permissions matrix (per device, per mode, deny-by-default) | ✅ built |
| Connections (request/cancel/disconnect, honest state) | ✅ built |
| Security Centre (computed posture) | ✅ built |
| Activity History (append-only audit trail) | ✅ built |
| Account Settings | ✅ built |
| Help Centre | ✅ built |
| Versioned REST API `/api/v1` | ✅ built |
| PostgreSQL schema, RLS, guard-rail triggers | ✅ built & tested |
| Go gateway agent | ⛔ Phase 2 |
| Real WireGuard tunnel / Headscale coordination | ⛔ Phase 3 |
| Home Internet routing verification | ⛔ Phase 4 |
| Tauri desktop apps (Windows/macOS) | ⛔ Phase 5 |
| Flutter apps + native VPN (Android/iOS) | ⛔ Phase 6 |
| 2FA, signed updates, pentest | ⛔ Phase 7 |

---

## Honesty contract

These rules are enforced in code, not just in prose:

1. **A browser cannot mark a gateway online.** `gate_gateways_guard()` rejects any
   `status`, `last_seen_at`, `health` or key change coming from an `authenticated`
   session. Only the service role (the future agent API) can report liveness.
2. **A connection cannot be born "active".** Requests are created in `requested` and the
   API returns `tunnel_established: false` with an explicit message. Only a real
   WireGuard handshake report may advance the state.
3. **Approval is enforced in the database.** `gate_connections_validate()` raises if the
   device is not `approved` or has no explicit allow rule for that exact mode.
4. **Home Internet needs consent.** A `CHECK` constraint requires `consent_granted_at`
   for any `home_internet` connection, plus a paid entitlement checked in the API.
5. **Dashboard numbers are queries.** Every statistic comes from
   `gate_dashboard_summary()` — there are no seeded or hard-coded values.

---

## Repository layout

```
agentplus-gate/
├── src/
│   ├── app/
│   │   ├── page.tsx                  landing page
│   │   ├── (auth)/                   login, register, forgot/reset password
│   │   ├── onboarding/               three-step setup wizard
│   │   ├── dashboard/                overview + 7 management pages + settings
│   │   ├── help/                     help centre
│   │   └── api/v1/                   versioned REST API
│   ├── components/                   design system + feature UI
│   ├── lib/
│   │   ├── env.ts                    browser-safe public env
│   │   ├── env.server.ts             server-only secrets
│   │   ├── api.ts                    auth guard, error envelope, rate limiting
│   │   ├── types.ts                  shared domain contracts
│   │   └── supabase/                 server / browser / admin clients
│   └── middleware.ts                 session refresh + route protection
├── supabase/migrations/              applied in order, all idempotent
├── tests/                            live security + API test suites
└── docs/                             audit, architecture, Phase 1 report
```

---

## Local development

```bash
git clone https://github.com/skiblackk/AgentPlusGate.git
cd AgentPlusGate
npm install
cp .env.example .env.local        # fill in the four values
npm run dev                       # http://localhost:3000
```

Verify it is genuinely working:

```bash
npm run typecheck
npm run build
npm run test:security             # 30 checks against the live database
npm run test:api                  # 37 checks against the running app
```

The suites create throwaway `*.@agentplus.test` accounts, exercise the real database and
HTTP stack, then clean up after themselves.

### Environment variables

| Name | Scope | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | public | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | RLS-bound key (safe in the browser) |
| `NEXT_PUBLIC_APP_URL` | public | Canonical app URL for auth redirects |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only** | Ownership-proofed admin operations |
| `GATEWAY_SHARED_SECRET` | **server only** | Phase 2 agent authentication |

`SUPABASE_SERVICE_ROLE_KEY` must never be prefixed with `NEXT_PUBLIC_`. The service client
lives in `src/lib/supabase/admin.ts` and is only imported from route handlers.

---

## API surface

All routes are under `/api/v1`, return `{ ok: true, data }` or
`{ ok: false, error: { code, message, details } }`, and require a session except
`GET /api/v1/health`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | dependency health (public) |
| GET | `/auth/bootstrap` | identity + profile + plan + real summary |
| GET/PATCH | `/profile` | profile read/update |
| GET/POST | `/networks` | list / create networks |
| GET/PATCH/DELETE | `/networks/:id` | read / update / delete |
| GET/POST | `/gateways` | list (with derived liveness) / reserve |
| PATCH/DELETE | `/gateways/:id` | approve \| revoke / delete |
| POST | `/gateways/:id/enrollment` | mint single-use agent token |
| GET/POST | `/devices` | list / register (always `pending`) |
| PATCH/DELETE | `/devices/:id` | approve \| suspend \| revoke / delete |
| GET/POST | `/permissions` | list / upsert allow-or-deny rule |
| DELETE | `/permissions/:id` | revoke a rule |
| GET/POST | `/connections` | list / request a connection |
| PATCH | `/connections/:id` | cancel \| disconnect |
| GET | `/activity` | paginated audit trail |

---

## Security model

- **Row Level Security on every `gate_*` table.** The `anon` role has *no* table
  privileges at all, so an anonymous REST probe fails at the privilege layer before RLS is
  even consulted.
- **Ownership is proven twice:** once by RLS when using the user's JWT, and again
  explicitly in route handlers before any service-role write.
- **No private keys anywhere.** Only public keys are stored. Gateway enrolment tokens and
  device pairing codes are persisted as SHA-256 hashes and returned exactly once.
- **Audit trail is append-only.** `authenticated` has no INSERT/UPDATE/DELETE on
  `gate_activity_logs`; entries are written by a `security definer` function.
- **Rate limiting** on credential-sensitive endpoints via `gate_rate_limits`; it fails
  closed (503) rather than open if the limiter is unavailable.
- **Security headers** (`HSTS`, `nosniff`, `X-Frame-Options`, `Referrer-Policy`,
  `Permissions-Policy`) on every response, plus `Cache-Control: no-store` on `/api/*`.

Verified attack attempts that are rejected (see `tests/`):

| Attempt | Result |
| --- | --- |
| Anonymous read of any `gate_*` table | `401` at the privilege layer |
| Cross-tenant read, update, delete by ID | empty result / `404` / no rows changed |
| Forging `owner_id` on insert | `403` |
| Dashboard declaring a gateway `online` | `403` (database trigger) |
| Forging `last_seen_at` | `403` |
| Connection for an unapproved device | `403` |
| Connection without an explicit permission | `403` |
| Home Internet connection without consent | `400` |
| Connection against a revoked gateway | `409` |
| Client writing or editing audit rows | `403` |
| Reading back an enrolment token from the DB | impossible — only a hash exists |

---

## Networking design (Phases 3–4)

The web app is the **control plane**; it never opens a tunnel. The data plane will be:

- **WireGuard** for transport (kernel module on the gateway, userspace on clients) —
  GPLv2 kernel module, MIT-style tooling.
- **Headscale** (BSD-3-Clause) for self-hosted coordination, so there is no dependency on
  a commercial coordination service that cannot be white-labelled or resold.
- A `NetworkProvider` adapter interface in the Go gateway so a commercial provider can be
  swapped in without touching the business API.

Commercial and licensing review is still required before any hosted provider is resold.
This is tracked as an outstanding item in the Phase 1 report.

---

## License / ownership

Proprietary — © AgentPlus. All rights reserved.
