# AgentPlus Gate — Architecture

## Control plane vs data plane

```
                 ┌──────────────────────────────────────────────┐
   Browser /     │  CONTROL PLANE  (built in Phase 1)           │
   Desktop /     │                                              │
   Mobile  ────► │  Next.js on Vercel                           │
   clients       │   ├── /dashboard  (server-rendered, RLS)     │
                 │   └── /api/v1     (authN + authZ + audit)    │
                 │                    │                         │
                 │                    ▼                         │
                 │  Supabase Postgres + Auth                    │
                 │   ├── gate_* tables, RLS, guard triggers     │
                 │   └── gate_dashboard_summary() aggregates    │
                 └────────────────────┬─────────────────────────┘
                                      │ outbound HTTPS only
                                      ▼
                 ┌──────────────────────────────────────────────┐
   HOME          │  DATA PLANE  (Phase 3)                       │
                 │  Headscale coordination (self-hosted)        │
                 │          ▲                                   │
                 │          │ WireGuard control               │
                 │  Gateway agent (Go, Phase 2) ── WireGuard ──►│ clients
                 │  192.168.1.0/24 at home                     │
                 └──────────────────────────────────────────────┘
```

**Why this split matters:** a web page cannot create an OS-level tunnel interface. The
browser can only *request*, *display* and *control* a connection. Every claim of "connected"
must therefore originate from the native client or the gateway agent, never from React.

## Request lifecycle (example: request a connection)

1. Client `POST /api/v1/connections` with `{ network_id, gateway_id, device_id, mode, consent }`.
2. `requireUser()` verifies the Supabase session cookie → `userId`.
3. `rateLimit('connections:create', userId, 30, 60)` — fails closed.
4. Zod validates the payload; `home_internet` requires `consent === true`.
5. Explicit ownership/state checks: gateway belongs to network, device belongs to network,
   device `approved`, gateway not `revoked`, plan entitlement for Home Internet.
6. `INSERT` through the user's RLS-bound client into `gate_connections` with
   `state = 'requested'`.
7. Database trigger `gate_connections_validate()` re-checks ownership, device approval,
   per-mode permission and consent — so a direct PostgREST call cannot bypass step 5.
8. `gate_log_activity(...)` writes an immutable audit row.
9. API returns `{ connection, tunnel_established: false, message }`.

State can only progress to `authenticating`/`active` when the Phase 2 agent reports a real
WireGuard handshake through the service-role agent API.

## Layer responsibilities

| Layer | Owns | Never does |
| --- | --- | --- |
| React UI | presentation, optimistic affordances, explicit error surfacing | decide authorisation, invent status |
| Route handlers (`/api/v1`) | validation, ownership proof, rate limits, audit, response envelope | store keys, trust the body for `owner_id` |
| PostgreSQL | invariants: approval, consent, ownership, lifecycle transitions, immutability | — |
| Gateway agent (Phase 2) | real network state: heartbeats, keys, peer handshakes | touch other tenants' rows |
| Networking provider adapter | WireGuard config, relay fallback | leak vendor specifics into the business API |

## Database schema map

| Table | Purpose | Notable constraints |
| --- | --- | --- |
| `gate_profiles` | identity mirror of `auth.users` | created by `auth.users` trigger |
| `gate_subscriptions` | plan entitlements | server-writable only |
| `gate_networks` | a location's network | unique `(owner_id, name)` |
| `gate_gateways` | home agent | unique `hardware_id`; status transitions guarded |
| `gate_gateway_enrollments` | single-use agent tokens | `token_hash` unique, expiry > created |
| `gate_devices` | clients | unique `(network_id, fingerprint)`; cannot revive a revoked device |
| `gate_pairing_codes` | mobile pairing | hash only, expires |
| `gate_permissions` | deny-by-default ACL | unique `(device_id, mode, resource)` |
| `gate_connections` | session records | Home Internet requires consent; bytes ≥ 0 |
| `gate_activity_logs` | audit trail | append-only (no client write grants) |
| `gate_notifications` | user notices | owner-scoped |
| `gate_api_tokens` | agent/device auth | hash only, scoped, revocable |
| `gate_rate_limits` | fixed-window counters | service-role only |

### Guard-rail functions

- `gate_networks/deleted` etc. → `gate_log_activity()` (security definer, cannot be forged).
- `gate_gateways_guard()` — owner may only `pending_approval → approved` or `→ revoked`;
  all telemetry fields are rejected for dashboard sessions.
- `gate_devices_guard()` — owner/network immutable; revoked is terminal; `approved_at`
  auto-stamped.
- `gate_permissions_guard()` — a permission must match its device's network and be granted
  by the owner.
- `gate_connections_validate()` — the central enforcement point for device approval,
  per-mode permission, consent and gateway validity.
- `gate_effective_permission(device, mode, resource)` — the single definition of "allowed".

## Scalability notes

- All hot paths are indexed (`owner_id`, `(network_id, status)`, partial index on active
  connections).
- Aggregates run in one `gate_dashboard_summary()` round trip instead of N queries.
- Gateway liveness is *derived* from `last_seen_at` age, so there is no background job
  needed to expire gateways and no stale "online" residue.
- Rate limiting is a Postgres row per `(bucket, key, window)`; pruning happens inline.

## Failure behaviour

| Failure | Behaviour |
| --- | --- |
| Supabase unreachable | `/api/v1/health` returns `503`; UI surfaces a network error, never a fake success |
| Rate-limit table unavailable | request rejected `503` (fail closed) |
| Gateway silent > 2 min | shown as `stale`, excluded from "online" counts |
| Connection request against revoked gateway | `409` with a clear message |
| Token replay | enrolment token hash is single-use and expiry-bound |
