# Deployment runbook — AgentPlus Gate

Two things happen on release: **push to GitHub**, then **Vercel builds from it**.

Everything on the platform side is already configured, so this is a push-and-link job —
no code changes are needed.

---

## 0. What is already done

| Item | Value |
| --- | --- |
| GitHub repository | `skiblackk/AgentPlusGate` (public, default branch `main`, currently empty) |
| Vercel team | `team_ubM4GCEkGpu0VPDqadzjghjq` (Joshua's projects) |
| Vercel project | `agentplus-gate` — `prj_7jAdqxHV43l47p6wopLhEX1ar5Ob` |
| Framework preset | `nextjs`, build `next build`, install `npm ci` |
| `NEXT_PUBLIC_SUPABASE_URL` | set (production/preview/development) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | set (production/preview/development) |
| `SUPABASE_SERVICE_ROLE_KEY` | set, stored as **encrypted** (production/preview only) |
| `NEXT_PUBLIC_APP_URL` | set to `https://agentplus-gate.vercel.app` |
| Supabase auth redirects | `https://agentplus-gate.vercel.app/**`, `https://agentplus-gate-*.vercel.app/**`, `http://localhost:3000/**` |
| Supabase schema + RLS | applied (migrations `0001`–`0005`) |

The only missing step is that the repository has no commits on GitHub yet.

---

## 1. Push the repository

The working copy is at `/home/user/agentplus-gate` with 3 commits on `main` and `origin`
already pointing at the GitHub URL. No GitHub credentials exist inside this sandbox, so the
push must run somewhere you control.

### Option A — one command (recommended)

In the workspace shell:

```bash
cd /home/user/agentplus-gate
GITHUB_TOKEN=ghp_xxxxxxxx ./push-to-github.sh
```

The token needs **Contents: read and write** on `skiblackk/AgentPlusGate`. The script uses it
for a single push and immediately resets the remote to the plain HTTPS URL, so the token is
never stored in `.git/config`.

### Option B — from your own machine

```bash
git clone https://github.com/skiblackk/AgentPlusGate.git
# copy the contents of /home/user/agentplus-gate into it (excluding node_modules, .next, .env.local)
git add -A && git commit -m "Phase 1: web foundation" && git push origin main
```

### What gets pushed

80 tracked files, ~2 MB of source. **Deliberately excluded:**

- `.env.local` — ignored by `.gitignore`; it holds local keys
- `node_modules/`, `.next/`, `*.tsbuildinfo`
- No secrets are tracked: verified with `git ls-files | grep` for JWTs and service keys — clean.

---

## 2. Point Vercel at the repository

From the workspace I can do this in one call once the push exists (I cannot link Vercel to a
repository that has no commits). Either:

**I do it** — say the word after pushing and I will link the repo, trigger a production
deployment and verify the result.

**Or you do it** — Vercel dashboard → `agentplus-gate` → Settings → Git → Connect
`skiblackk/AgentPlusGate`, production branch `main`. Then Deployments → Redeploy.

A push to `main` will then deploy automatically on every future commit.

---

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
