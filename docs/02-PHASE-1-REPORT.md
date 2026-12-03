# AgentPlus Gate — Phase 1 Completion Report

**Release:** `v1.0.0-phase1`
**Date:** 2026-12-04
**Scope:** Web foundation only (as instructed). Phases 2–7 were deliberately not started.

---

## 1. Features completed

**Product & brand**
- Landing page with AgentPlus Gate identity, dark-navy/electric-blue/cyan design system,
  animated hero topology card, connection-mode cards, security section, CTA, footer.
- Reusable design primitives (buttons, cards, chips, inputs, tables, skeletons, notices)
  with reduced-motion and focus-visible handling.
- Inline SVG logo (`GateMark`) — no external assets, so the in-app preview renders fully.

**Authentication & accounts**
- Registration with password-strength meter and a server-side guard.
- Login with neutral error messaging (no account enumeration).
- Password recovery (always reports success) and single-use reset flow.
- Email-confirmation aware: shows a "check your inbox" state when a session is not issued.
- Session refresh + route protection via middleware; protected routes redirect with `next=`.
- Onboarding wizard: profile → network creation → gateway orientation, then dashboard.
- Sign out, and sign out everywhere (global scope).

**Dashboard (all 13 required screens)**
1. Landing page ✅ 2. Registration ✅ 3. Login ✅ 4. Password recovery ✅ 5. Onboarding ✅
6. Overview ✅ 7. My Networks ✅ 8. My Gateways ✅ 9. My Devices ✅ 10. Connections ✅
11. Security Centre ✅ 12. Activity History ✅ 13. Account Settings ✅ (+ Help Centre ✅)

Overview shows registered networks, gateways online, approved devices, active connections,
connection health, security posture and recent activity — **all from real SQL aggregates**.

**Management capabilities**
- Networks: create, edit, delete, plan-limit enforcement, per-network gateway/device counts.
- Gateways: reserve, generate single-use enrolment token (shown once), approve, revoke,
  delete (only after revoke), derived liveness, health metrics when reported.
- Devices: register (always `pending`), approve, suspend, restore, revoke, delete,
  per-device × per-mode permission toggles, plan-limit enforcement.
- Connections: request Private Network / Home Internet, consent gate, cancel, disconnect,
  honest state display, no-fabrication notice.
- Security Centre: computed posture score, 5 live control checks, access-control tallies,
  recent warnings/critical events.
- Activity History: paginated, severity- and action-filtered real audit trail.
- Settings: profile update, plan/entitlement view, session security, danger zone.

**API** — versioned `/api/v1` with 16 route handlers, typed contracts, consistent error
envelope, session auth, ownership proof, rate limiting, and audit logging.

---

## 2. Files created / modified

Repository root: `/home/user/agentplus-gate` (new git repository — no pre-existing code was
modified or overwritten).

| Group | Files |
| --- | --- |
| Config (8) | `package.json`, `tsconfig.json`, `next.config.mjs`, `postcss.config.mjs`, `tailwind.config.ts`, `.env.example`, `.env.local` (git-ignored), `.gitignore` |
| Migrations (5) | `0001_init_schema.sql`, `0002_functions_rls.sql`, `0003_gateway_status_approved.sql`, `0004_gateway_lifecycle_guard.sql` (create via connector), `0005` rate-limit RPC |
| Lib (7) | `env.ts`, `env.server.ts`, `cn.ts`, `types.ts`, `api.ts`, `api-client.ts`, `supabase/{server,browser,admin}.ts` |
| App shell (4) | `layout.tsx`, `page.tsx` (landing), `globals.css`, `middleware.ts` |
| Auth pages (5) | `(auth)/layout.tsx`, `login`, `register`, `forgot-password`, `reset-password` |
| Onboarding (2) | `onboarding/page.tsx`, `components/onboarding/onboarding-wizard.tsx` |
| Dashboard pages (9) | `dashboard/layout.tsx`, `page.tsx`, `networks`, `gateways`, `devices`, `connections`, `security`, `activity`, `settings` |
| Components (14) | `logo`, `site-header`, `logout-button`, `landing/connection-visual`, `dashboard/{shell,ui,networks-manager,gateways-manager,devices-manager,connections-manager,activity-filters,settings-form,danger-zone}` |
| API routes (16) | `health`, `auth/bootstrap`, `profile`, `networks`(+`[id]`), `gateways`(+`[id]`, `[id]/enrollment`), `devices`(+`[id]`), `permissions`(+`[id]`), `connections`(+`[id]`), `activity` |
| Help (1) | `help/page.tsx` |
| Tests (2) | `tests/rls.test.mjs`, `tests/api.test.mjs` |
| Docs (4) | `README.md`, `docs/00-INFRASTRUCTURE-AUDIT.md`, `docs/01-ARCHITECTURE.md`, this report |

---

## 3. Technologies integrated

| Technology | Version | Role |
| --- | --- | --- |
| Next.js (App Router, Turbopack) | 16.5.0 | web app + API |
| React | 19.0.0 | UI |
| TypeScript (strict) | 5.7.3 | end-to-end typing |
| Tailwind CSS | 3.4.17 | design system |
| Supabase Auth (GoTrue) | hosted | identity, sessions, recovery |
| Supabase Postgres | 17.6 | data + invariants |
| `@supabase/ssr` | 0.5.2 | cookie-based sessions |
| `@supabase/supabase-js` | 2.109.0 | query client |
| Zod | 4.6.7 | request validation |
| Lucide React | 0.469.0 | icon set |
| Vercel | — | project `agentplus-gate` created, env vars configured |

**Dependency security:** the initial `next@15.1.6` pin was rejected by `npm audit`
(CVE-2025-66478). Upgraded to `next@16.5.0`, `supabase-js@2.109.0` and `zod@4.6.7`.
`npm audit --omit=dev` now reports **0 vulnerabilities**.

---

## 4. Database changes

Applied to Supabase project `evjmldyntpadgcqxxlzp` (`AgentplusWebsite`, eu-central-1) in a
strict `gate_*` namespace. **No existing `agentplus_*` table, function or trigger was
touched**; `auth.users` had zero users and no prior triggers.

- 9 enums, 13 tables, 20 indexes, 6 guard-rail functions, 3 helper functions
  (`gate_owns_network`, `gate_owns_device`, `gate_effective_permission`), 1 aggregate
  (`gate_dashboard_summary`), 1 rate-limit RPC, 1 audit helper (`gate_log_activity`).
- 13 tables with RLS enabled; 24 policies; `anon` stripped of all table privileges.
- `auth.users` AFTER INSERT trigger boots a profile + free subscription for every signup.

---

## 5. Tests performed

Two live suites, no mocks, executed repeatedly during development:

1. `tests/rls.test.mjs` — provisions two real accounts via the GoTrue admin API, signs both
   in with the password grant, and attacks the database directly over HTTPS.
2. `tests/api.test.mjs` — builds real `@supabase/ssr` session cookies and drives the
   running Next.js app over HTTP, covering every endpoint plus headers and health.
3. `npx tsc --noEmit` and `npx next build` (production) — both clean.
4. Manual probe of all 11 rendered routes with an authenticated cookie (all `200`, no
   render errors; `/onboarding` correctly `307`s once completed).
5. Adversarial database probes to confirm the `anon` role is blocked at the grant layer.

### Defects found and fixed during testing

| # | Defect | Fix |
| --- | --- | --- |
| 1 | `gate_gateway_status` lacked an `approved` state (approved-but-never-seen) | Migration 0003 adds it before `online` |
| 2 | Gateway guard blocked *legitimate* owner revocation | Migration 0004 permits only `pending→approved` and `*→revoked`, keeps telemetry agent-only |
| 3 | Gateway reservation returned RLS error (no browser INSERT policy existed) | Route now proves ownership then inserts with the service client, status pinned server-side |
| 4 | `global.css` used invalid Tailwind opacity classes (`/12`) | Replaced with `/[0.12]` |
| 5 | `node:fs` leaked into the browser bundle via `env.ts` | Split into `env.ts` (public) and `env.server.ts` (server-only, `server-only` guarded) |
| 6 | Weak `as` cast on gateway list result | Removed; API returns the derived shape directly |
| 7 | Test asserted a connection should be `active` | Corrected: `active` must stay `0` until an agent confirms the handshake |

---

## 6. Test results

```
tests/rls.test.mjs     30 / 30 passed
tests/api.test.mjs     37 / 37 passed
tsc --noEmit           clean (0 errors)
next build             clean (33 routes compiled)
npm audit --omit=dev   0 vulnerabilities
```

**Security-critical assertions that pass**

| Assertion | Result |
| --- | --- |
| Anonymous REST probe of `gate_*` | `401` (privilege layer) |
| Owner B reading/renaming/deleting Owner A's network | empty / `404` / unchanged |
| Inserting a network with a foreign `owner_id` | `403` |
| Dashboard setting a gateway to `online` | `403` (trigger) |
| Forging `last_seen_at` | `403` |
| Connection for an unapproved device | `403` |
| Connection with no explicit permission | `400`/`403` |
| Home Internet without consent | `400`/`403` |
| Connection against a revoked gateway | `409` |
| Re-approving a revoked gateway | `409` |
| Reading back an enrolment token | impossible — hash only |
| Client forging audit rows | `403` |
| Every state change appears in the audit log | 9/9 actions present |

---

## 7. Deployment status

| Item | Status |
| --- | --- |
| Supabase schema + RLS + auth config | **Deployed and live** |
| Auth redirect URLs (production + preview + localhost) | **Configured** |
| Vercel project `agentplus-gate` | **Created** (`prj_7jAdqxHV43l47p6wopLhEX1ar5Ob`) |
| Vercel env vars (4) | **Configured** (service key stored encrypted) |
| Production build artifact | **Built successfully locally** |
| GitHub repository | **Populated** — `skiblackk/AgentPlusGate`, 6 commits on `main` |
| Vercel ↔ GitHub link | **Live** — production branch `main`, pushes auto-deploy |
| Vercel deployment (public URL) | **Live** — https://agentplus-gate.vercel.app |

### Deployment: completed

Deployment `dpl_2vmzYUxMzMHQQxSrNGnYnANYmLh4` reached **READY / PROMOTED** and holds the
production alias `agentplus-gate.vercel.app`. Build: `next build` (Turbopack), ~39 s.

Verified against the live deployment (not locally):

| Check | Result |
| --- | --- |
| `/api/v1/health` | `ok: true`, `version ec7d430`, database reachable |
| `/`, `/login`, `/register`, `/forgot-password`, `/help` | `200` |
| `/dashboard` unauthenticated | `307` → `/login?next=%2Fdashboard` |
| All five `/api/v1/*` resources unauthenticated | `401` |
| Security headers | `nosniff`, HSTS, `SAMEORIGIN`, `referrer-policy` present |
| `tests/api.test.mjs` against production | **37/37 passed** |

The tunnel-provider health check correctly reports `ok: false` ("phase 3 — not provisioned") and
the gateway agent check reports "phase 2 — not yet deployed". Neither is mocked.

---

## 8. Outstanding issues

| # | Issue | Impact | Owner |
| --- | --- | --- | --- |
| 1 | Supabase free plan is at its project cap, so Gate shares a project with the legacy AgentPlus site | namespace isolation is strict (`gate_*`), but a dedicated project is better for production | you |
| 2 | `gate_*` tables carry default `GRANT ALL` to `authenticated`; guard rails are trigger- and RPC-based rather than column-privilege-based | no exploit found — cross-tenant writes are blocked by RLS + triggers | recommended hardening in Phase 7 |
| 3 | Password minimum length is 6 in Supabase Auth; the UI enforces 10 | API-level signups could be weaker | Phase 7 |
| 4 | No 2FA, no session device list, no signed-update verification | documented as not-yet-built in the UI | Phase 7 |
| 5 | Account deletion is a support-assisted request, not self-service | deliberate: needs re-auth + grace period | Phase 7 |
| 6 | Billing is not connected | plan upgrades applied manually | Phase 4/7 |
| 7 | Transactional email uses Supabase defaults | deliverability/rebranding needed (custom SMTP) | Phase 7 |
| 8 | No automated UI/browser tests — Chromium cannot run in this sandbox (no root for system libs) | server-rendered output verified via HTTP instead | Phase 7 CI |

---

## 9. Required credentials / infrastructure

**Already provided / configured**
- Supabase URL, anon key, service-role key (project `evjmldyntpadgcqxxlzp`).
- Vercel team + project + environment variables.

**Needed before Phase 2**
- A Linux host (VPS or home box) with root, for the Go gateway agent and systemd.
- Supabase **Pro** plan + dedicated project (removes the cap, adds PITR/backups).

**Needed before Phase 3**
- A coordination host for self-hosted Headscale (2 vCPU / 2 GB, public IP, TCP 443,
  UDP 3478 for STUN) and a domain, e.g. `coord.agentplus.app`.
- Decision on relay fallback topology (DERP-equivalent) and its bandwidth budget.

**Needed before commercial release**
- Written confirmation of licence/commercial terms for whichever networking components are
  redistributed. Non-negotiables already identified: WireGuard (GPLv2 kernel / MIT tools),
  Headscale (BSD-3-Clause), and **Tailscale's hosted coordination service is commercial and
  may not be white-labelled or resold**.
- App-store accounts (Apple Developer, Google Play), code-signing certificates
  (Windows EV + Apple Developer ID), and notarisation credentials for Phase 5/6.

---

## 10. Next development phase

**Phase 2 — Gateway agent.** Planned, not started:

1. Go module `gateway/` with an `enroll` command that exchanges a single-use token for
   agent credentials (HMAC-signed, stored in `/etc/agentplus-gate/agent.key`, mode 0600).
2. `POST /api/v1/agent/heartbeat` (service-role, agent-authenticated) writing
   `status`, `last_seen_at` and `health` — the only path by which a gateway may appear online.
3. Interface discovery (default route, WAN IP, LAN subnet) and WireGuard key generation
   (private key stays on the host).
4. systemd unit, automatic reconnect with exponential backoff, structured logs, revocation
   handling, and a signed static binary release.
5. Extend both test suites: heartbeat authenticity, replay rejection, revocation enforcement,
   offline→stale transition after 2 minutes of silence.

Definition of done for Phase 2: a real Linux host enrolled against this production schema,
visible as `online` in the dashboard purely from its own heartbeats, and reverting to `stale`
within 2 minutes of stopping the service.
