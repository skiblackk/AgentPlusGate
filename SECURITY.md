# Security policy

AgentPlus Gate is a remote-access product, so security reports are taken seriously.

## Reporting a vulnerability

Email **security@agentplus.app** with:
- affected component and version (`v1.0.0-phase1`)
- a description and, where possible, reproduction steps
- impact assessment and whether the issue is already public

Please do **not** open a public GitHub issue for security problems, and do not test against
accounts or networks you do not own.

We aim to acknowledge within 48 hours and to ship a fix or mitigation within 30 days for
confirmed issues.

## Scope worth testing

- Cross-tenant access to `gate_*` tables or `/api/v1` resources
- Bypassing device approval, permissions, or Home Internet consent
- Forging gateway liveness (`status`, `last_seen_at`, `health`)
- Enrolment token replay or leakage
- Privilege escalation via the service-role surface

## Explicitly out of scope (not yet implemented)

Gateway agent, WireGuard transport, desktop and mobile clients, and user data-plane traffic
are Phases 2–6. Please do not report the absence of these as vulnerabilities.

## Design invariants

These must never regress, and each has an automated test in `tests/`:

1. A browser session cannot mark a gateway online or forge a heartbeat.
2. A connection cannot be created for an unapproved device.
3. A connection requires an explicit `allowed` permission for its exact mode.
4. `home_internet` connections require a recorded consent timestamp.
5. No private key material is stored — only public keys and hashes.
6. Audit rows cannot be written, edited or deleted by a signed-in user.
