#!/usr/bin/env bash
# AgentPlus Gate — gateway agent installer
#
# Installs the agent binary, its systemd unit, and the state directory with
# correct permissions. It deliberately does NOT enrol: enrolment needs the
# operator's single-use token, which must never be baked into a script or a
# repository.
#
# Usage:
#   sudo ./install.sh --binary ./agentplus-gate-agent
#   sudo ./install.sh                       # installs ./agentplus-gate-agent if present
#
# After this finishes:
#   sudo agentplus-gate-agent enroll --token <TOKEN> --server https://agentplus-gate.vercel.app
#   sudo systemctl enable --now agentplus-gate-agent
set -euo pipefail

BIN_SRC=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --binary) BIN_SRC="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "error: run as root (sudo $0)" >&2
  exit 1
fi

if [[ -z "$BIN_SRC" ]]; then
  BIN_SRC="./agentplus-gate-agent"
fi
if [[ ! -x "$BIN_SRC" ]]; then
  echo "error: binary not found or not executable: $BIN_SRC" >&2
  echo "       build it with: make build   (or download a release binary)" >&2
  exit 1
fi

BIN_DST="/usr/local/bin/agentplus-gate-agent"
STATE_DIR="/etc/agentplus-gate"
UNIT_DST="/etc/systemd/system/agentplus-gate-agent.service"

echo "==> verifying the binary runs"
"$BIN_SRC" version

echo "==> installing binary to $BIN_DST"
install -m 0755 -o root -g root "$BIN_SRC" "$BIN_DST"

echo "==> creating $STATE_DIR (0700, root only)"
install -d -m 0700 -o root -g root "$STATE_DIR"

if [[ -f "./deploy/agentplus-gate-agent.service" ]]; then
  UNIT_SRC="./deploy/agentplus-gate-agent.service"
elif [[ -f "/usr/local/share/agentplus-gate-agent/agentplus-gate-agent.service" ]]; then
  UNIT_SRC="/usr/local/share/agentplus-gate-agent/agentplus-gate-agent.service"
else
  echo "error: systemd unit not found (expected ./deploy/agentplus-gate-agent.service)" >&2
  exit 1
fi

echo "==> installing systemd unit"
install -m 0644 -o root -g root "$UNIT_SRC" "$UNIT_DST"
systemctl daemon-reload

cat <<'EOF'

Installed. Next steps:

  1. Enrol this host (the token comes from Dashboard → Gateways → Enrol):

       sudo agentplus-gate-agent enroll --token <TOKEN> \
         --server https://agentplus-gate.vercel.app

  2. Approve the gateway in the dashboard.

  3. Start the agent:

       sudo systemctl enable --now agentplus-gate-agent
       sudo journalctl -u agentplus-gate-agent -f

  Check health at any time:

       sudo agentplus-gate-agent status
       sudo agentplus-gate-agent doctor

  Note: no WireGuard interface is created by this build. Tunnel programming
  arrives in Phase 3; the agent reports wg_interface_up=false until then.
EOF
