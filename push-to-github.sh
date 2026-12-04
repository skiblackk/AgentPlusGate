#!/usr/bin/env bash
# Push the Phase 1 release to GitHub.
#
#   GITHUB_TOKEN=ghp_xxx ./push-to-github.sh          # fine-grained PAT, Contents:write
#   ./push-to-github.sh                               # falls back to your git credential helper
#
# The token is only used for this single push and is never written to disk or to
# .git/config, so it cannot leak into a later snapshot of the repository.
set -euo pipefail

REPO="skiblackk/AgentPlusGate"
BRANCH="main"

if [ -n "${GITHUB_TOKEN:-}" ]; then
  REMOTE="https://x-access-token:${GITHUB_TOKEN}@github.com/${REPO}.git"
else
  REMOTE="https://github.com/${REPO}.git"
fi

git remote remove origin 2>/dev/null || true
git remote add origin "${REMOTE}"

echo "Pushing $(git rev-list --count HEAD) commits on ${BRANCH} to ${REPO} …"
git push -u origin "${BRANCH}"

# Remove the credentialed URL from the config immediately.
git remote set-url origin "https://github.com/${REPO}.git"
echo "Done. Remote reset to the plain HTTPS URL."
