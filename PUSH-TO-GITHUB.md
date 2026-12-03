# Push AgentPlus Gate to GitHub — 60 seconds

The GitHub repository `skiblackk/AgentPlusGate` is empty because **this sandbox has no GitHub
credential of any kind**: no token, no SSH key, no credential helper, no `gh` CLI. Anonymous
pushes are refused by GitHub. Creating files on GitHub requires authentication, and there is
none available here — that is the only reason the repo is empty.

The repository is ready locally: 4 commits, 81 files, `origin` already set to
`https://github.com/skiblackk/AgentPlusGate.git`, branch `main`, no secrets tracked.

---

## Option 1 — one command, from the workspace

Get a token at **GitHub → Settings → Developer settings → Personal access tokens →
Fine-grained tokens → Generate new token**:

- Repository access: **Only select repositories → AgentPlusGate**
- Permissions: **Contents → Read and write**

Then run:

```bash
cd /home/user/agentplus-gate
GITHUB_TOKEN=ghp_your_token_here ./push-to-github.sh
```

Expected output ends with `Done. Remote reset to the plain HTTPS URL.` The script uses the
token for that single push and never writes it to `.git/config`.

## Option 2 — classic token inline

```bash
cd /home/user/agentplus-gate
git push https://<YOUR_GITHUB_USERNAME>:<YOUR_TOKEN>@github.com/skiblackk/AgentPlusGate.git main
```

(That one-liner does leave the token in your shell history — prefer Option 1.)

## Option 3 — push from your own computer

```bash
git clone https://github.com/skiblackk/AgentPlusGate.git
cd AgentPlusGate
# copy everything from the workspace folder /home/user/agentplus-gate into here,
# except: node_modules, .next, .env.local
git add -A
git commit -m "Phase 1: web foundation for AgentPlus Gate"
git push origin main
```

`.env.local` holds local keys and is git-ignored — do **not** copy or commit it. The Vercel
project already has its own copies of every environment variable.

---

## Verify it worked

```bash
curl -s https://api.github.com/repos/skiblackk/AgentPlusGate | grep -E '"size"|"default_branch"'
```

`"size"` should be non-zero (roughly 500–900 KB).

## What happens next

Tell me it is pushed and I will immediately:

1. Link the Vercel project `agentplus-gate` to `skiblackk/AgentPlusGate` (production branch `main`).
2. Trigger a production deployment.
3. Watch the build, then verify `/api/v1/health`, the landing page, the login redirect and a
   `401` on a protected API route.
4. Run the 37-check authenticated API suite against the live URL.

Every future push to `main` then deploys automatically, and the CI workflow at
`.github/workflows/ci.yml` runs typecheck, build, `npm audit` and the security suites on each
push.

---

## Why I did not push the files through another route

I explored the options so you do not have to:

| Route | Result |
| --- | --- |
| `git push` from this sandbox | refused — no credentials, prompts disabled |
| Vercel file-upload deployment | connector rejects multi-file text payloads; a single-file placeholder deploy succeeded as a test and was **deleted** so no broken build sits in production |
| Creating files via the Supabase/Vercel connectors | they have no GitHub file API — wrong surface entirely |
| GitHub anonymous write | not permitted by GitHub |

There is no fourth path that both respects GitHub's authentication model and puts your real
code in your repository. One push from you unlocks the rest, and I will finish the deployment
end to end.
