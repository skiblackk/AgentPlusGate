# AgentPlus Gate — Pre-Build Infrastructure Audit

Date: 2026-12-04
Auditor: Lead architect (Arena Agent Mode)

## 1. Repository inspection

| Item | Finding |
| --- | --- |
| Working directory `/home/user` | Empty. No existing repository, no `SKILL.md`, no installed skill packages. |
| Git | Available, v2.47.3. New repository initialised at `/home/user/agentplus-gate`. |
| Node / npm | v20.20.2 / 10.8.2 |
| Go toolchain | **Not installed** (only relevant from Phase 2) |
| Python | 3.13.18 (used for tooling/test harnesses) |
| Outbound network | Available (npm registry reachable) |

Because no prior skills or repo existed, nothing was overwritten. `agentplus-gate`
is a clean, additive repository.

## 2. Supabase

Connected via the Supabase connector.

| Item | Finding |
| --- | --- |
| Organisation | `Joshua's projects` (`vercel_icfg_ZazZ13GKsGuZdfIpk4BkK6xJ`) |
| Project selected | `AgentplusWebsite` — ref `evjmldyntpadgcqxxlzp`, region `eu-central-1`, Postgres 17.6, status ACTIVE_HEALTHY |
| Auth | Reachable (`/auth/v1/settings` → 200), 0 existing users |
| Pre-existing tables | 16 legacy `agentplus_*` tables (site content/analytics). **No auth triggers, no `gate_*` objects.** |
| Free-plan project cap | **Reached (2/2 active).** Creating a dedicated project was rejected by the provider. |

**Decision:** Gate objects live in a strictly separate `gate_*` namespace inside the
existing project. No existing table, function or trigger is touched. A dedicated
project should be provisioned before production (see *Outstanding issues* in the
Phase 1 report).

## 3. Vercel

| Item | Finding |
| --- | --- |
| Team | `team_ubM4GCEkGpu0VPDqadzjghjq` (Joshua's projects) |
| Existing projects | Several unrelated (`agentplusmanagement`, `bkm`, `v0-*`). None touched. |
| Plan | Hobby — suitable for the Phase 1 frontend |

## 4. Networking layer (Phase 3 preview)

Nothing is integrated in Phase 1 by design. Recorded constraints for later phases:

- WireGuard is kernel/L3; it cannot be implemented inside a browser. The web app
  must never claim to open a full-device tunnel.
- WireGuard is GPLv2 (kernel module) / MIT-style for tools. Headscale is BSD-3-Clause.
  Tailscale's coordination service is **commercial and not white-labellable** —
  integrating it would require a paid plan and would not permit resale of their
  coordination service.
- Therefore the plan is: **self-hosted Headscale as the coordination server +
  WireGuard as the data plane**, behind a `NetworkProvider` adapter interface so a
  commercial provider can be swapped in later. Commercial/legal review is required
  before any hosted provider is sold to customers.

## 5. Phase 1 scope decision

Phase 1 = web foundation only: branding, landing page, auth, onboarding, dashboard,
networks, gateways, devices, permissions, connections, security centre, activity,
settings, help, `/api/v1` REST surface, migrations, RLS, tests, deployment.
Gateway agent, tunnel establishment, desktop and mobile apps are explicitly deferred
to Phases 2–6.
