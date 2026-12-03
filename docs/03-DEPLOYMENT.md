# Deployment runbook — AgentPlus Gate

Two things happen on release: **push to GitHub**, then **Vercel builds from it**.

Everything on the platform side is already configured, so this is a push-and-link job —
no code changes are needed.

---

## 0. What is already done

| Item | Value |
| --- | --- |
| GitHub repository | `skiblackk/AgentPlusGate` — **5 commits on `main`, deployed** |
| Vercel team | `team_ubM4GCEkGpu0VPDqadzjghjq` (Joshua's projects) |
| Vercel project | `agentplus-gate` — `prj_7jAdqxHV43l47p6wopLhEX1ar5Ob`, linked to the GitHub repo (production branch `main`) |
| Production URL | **https://agentplus-gate.vercel.app** — live, deployment `dpl_2vmzYUxMzMHQQxSrNGnYnANYmLh4` |
| Framework preset | `nextjs`, build `next build`, install `npm ci` |
| `NEXT_PUBLIC_SUPABASE_URL` | set (production/preview/development) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | set (production/preview/development) |
| `SUPABASE_SERVICE_ROLE_KEY` | set, stored as **encrypted** (production/preview only) |
| `NEXT_PUBLIC_APP_URL` | set to `https://agentplus-gate.vercel.app` |
| Supabase auth redirects | `https://agentplus-gate.vercel.app/**`, `https://agentplus-gate-*.vercel.app/**`, `http://localhost:3000/**` |
| Supabase schema + RLS | applied (migrations `0001`–`0005`) |

The only missing step is that the repository has no commits on GitHub yet.

---

## 1. Push the repository — DONE

The repository has 5 commits on `main` and is live. Future pushes to `main` deploy
automatically through the existing GitHub → Vercel link (repo id `1482711325`).

To push further changes from this workspace the token must hold **Contents: Read and write**
(and **Workflows: Read and write** when `.github/workflows/` changes). Tokens missing the
`Contents` permission authenticate fine but are rejected with `403` on every write — that is a
permission scoping issue, not a git problem.

## 2. Vercel link — DONE

The project is already connected to `skiblackk/AgentPlusGate`, production branch `main`.
Every push to `main` creates a production deployment automatically.

## 3. Verify the deployment

```bash
BASE=https://agentplus-gate.vercel.app

curl -s $BASE/api/v1/health          # expect 200 + database.ok = true
curl -s -o /dev/null -w "%{http_code}\n" $BASE/            # 200
curl -s -o /dev/null -w "%{http_code}\n" $BASE/login       # 200
curl -s -o /dev/null -w "%{http_code}\n" $BASE/dashboard   # 307 → /login?next=/dashboard
curl -s -o /dev/null -w "%{http_code}\n" $BASE/api/v1/networks  # 401
```

Then the end-to-end check against production:

```bash
APP_URL=$BASE \
SUPABASE_URL=https://evjmldyntpadgcqxxlzp.supabase.co \
SUPABASE_ANON_KEY=<anon> \
SUPABASE_SERVICE_ROLE_KEY=<service> \
npm run test:api
```

Expected: **37/37**.

### Manual smoke test (5 minutes)

1. Open `https://agentplus-gate.vercel.app` → landing page renders.
2. **Get started** → register → confirm the email → sign in.
3. Onboarding: profile → create "Nairobi Home" → land on My Gateways.
4. Reserve a gateway → **Enrolment token** → confirm it is shown once and marked hash-only.
5. My Devices → register a device → it appears as **Pending approval**.
6. Approve it → toggle **Private Network** on → go to Connections → request a connection.
7. Confirm the state is **requested** and the page says the tunnel is not up yet. That is correct.
8. Security Centre → posture reflects the pending/approved counts. Activity History → every
   action above is listed.

---

## 4. Optional: enable the live test suites in GitHub Actions

`.github/workflows/ci.yml` runs typecheck, build and `npm audit` on every push. The two live
security suites run **only** when these repository secrets are present:

| Secret | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://evjmldyntpadgcqxxlzp.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | the service-role key |

Note: the suites create and delete throwaway `*.@agentplus.test` accounts on every run. If you
would rather not have CI touching the production database, leave the secrets unset — CI then
runs as build-only and the suites stay a local/manual check.

---

## 5. Rollback

- Vercel keeps the last 10 production deployments: Deployments → pick the previous `READY`
  build → **Promote to Production**.
- Database rollback is not automatic. Migrations are additive and idempotent; to undo, apply
  the inverse by hand (`drop table public.gate_*` etc.) after exporting data.

---

## Database migration to `olggwudubbybeuchjfhk` (Phase 1 close-out)

The Gate database was moved to a dedicated project, `olggwudubbybeuchjfhk`
(PostgreSQL 17.12), replacing the shared `evjmldyntpadgcqxxlzp`.

**What was done**

1. Verified the target was empty of data before destroying anything: all 19
   `public` tables had 0 rows, as did `auth.users`, `auth.identities` and
   `storage.objects`. Pre-wipe table/policy inventory saved to
   `ops/pre-wipe-inventory.txt` (outside the repo).
2. `DROP SCHEMA public CASCADE` + recreate, restoring Supabase's grants
   (`anon`, `authenticated`, `service_role`) and default privileges.
3. Replayed `0001`–`0005` in order. Result: 13 `gate_*` tables, RLS enabled on
   all 13, 28 policies, 13 functions.
4. Restored `ALTER DATABASE postgres SET search_path TO public, extensions`,
   which Supabase relies on for extension resolution.
5. Vercel env vars updated: `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (renamed, was
   `SUPABASE_SERVICE_ROLE_KEY`), plus new `SUPABASE_JWKS_URL`.
6. Redeployed to production and re-ran both suites against the live URL.

**Verified after migration:** `health.ok = true`, database reachable, version
`3b70789`; `/dashboard` still redirects unauthenticated; every `/api/v1`
resource returns 401; security headers intact; `rls.test.mjs` 30/30 and
`api.test.mjs` 37/37 (production).

**Access note:** `db.olggwudubbybeuchjfhk.supabase.co` has only an IPv6 record
and is unreachable from this sandbox. Direct Postgres access works through the
Supavisor pooler:

```
postgresql://postgres.olggwudubbybeuchjfhk:<db-password>@aws-1-eu-west-1.pooler.supabase.com:5432/postgres
```

The project is not visible to the Supabase management connector (different
organization), so schema changes must go through the pooler. The database
password is not stored in the repository.

---

## Account creation and email (important)

Sign-up does **not** rely on outbound email. `POST /api/v1/auth/signup` creates the account
with the service client and marks it confirmed, so users can register even though this
project has no custom SMTP.

Consequences to be aware of:

- `mailer_autoconfirm` is still `false` and the mailer is Supabase's shared SMTP
  (`rate_limit_email_sent ≈ 2/hour`), so **Supabase-issued confirmation and
  password-reset mail will fail under any real load**.
- Addresses are therefore **not verified**; `user_metadata.email_verified` is `false`.

To switch to the verified flow: configure a custom SMTP provider in the project's Auth
settings, then set `AUTH_USE_SUPABASE_CONFIRMATION=true` in Vercel. The signup route will
then refuse and the browser falls back to Supabase's native confirmation flow automatically.

## Function region

`vercel.json` pins `regions: ["lhr1"]`. The database and Supabase Auth live in
`eu-west-1` (Ireland), so running functions in London costs ~10–20 ms per round trip
instead of ~75–90 ms across the Atlantic from `iad1`. Sign-up makes three sequential
Supabase calls, which is why the difference is visible to users rather than academic.

This overrides the project's dashboard default (`functionDefaultRegions: ["iad1"]`). If
you change the region, change it in **one** place: the dashboard setting applies to
functions that do not use the config file, so leaving them disagreeing makes latency
depend on which function served the request.

Verify at any time:

```bash
curl -sD - -o /dev/null https://agentplus-gate.vercel.app/api/v1/health | grep -i x-vercel-id
# x-vercel-id: ...::lhr1::...   <- the region that executed the function
```
