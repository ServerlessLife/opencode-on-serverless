#!/usr/bin/env bash
# Setup script of the claude.ai cloud environment (README.md in this folder). This file is the
# source: paste it into the environment's "Setup script" after every change.
#
# Prepares the VM only; `npm ci` runs in every session (session-start.sh), because each session
# starts from a fresh clone. Runs as root on Ubuntu 24.04 before Claude starts, without the
# environment's variables; the result is cached for about two days. No secrets, no AWS calls.
set -euo pipefail

log() { echo "[setup] $*"; }

# The project needs Node 24 or newer; the cloud image has it here, but puts Node 22 first on PATH.
node_dir=/opt/node24
if ! "$node_dir/bin/node" --version | grep -q '^v24\.'; then
  echo "[setup] Node 24 is missing from $node_dir" >&2
  exit 1
fi

# AWS CLI v2 is not in the cloud image.
if ! aws --version 2>/dev/null | grep -q '^aws-cli/2'; then
  log "AWS CLI v2"
  if ! command -v unzip >/dev/null; then
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq unzip >/dev/null
  fi
  tmp="$(mktemp -d)"
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m).zip" -o "$tmp/aws.zip"
  unzip -q "$tmp/aws.zip" -d "$tmp"
  "$tmp/aws/install" --update >/dev/null
  rm -rf "$tmp"
fi

# Default AWS profile: credentials from the broker. The claude.ai proxy adds the bearer
# token on the way, so the VM never holds it.
log "AWS default profile"
cat >/usr/local/bin/claude-vm-aws-credentials <<'HELPER'
#!/usr/bin/env bash
set -euo pipefail
: "${CLAUDE_VM_BROKER_URL:?CLAUDE_VM_BROKER_URL is not set in the claude.ai environment}"
exec curl --silent --show-error --fail --proto '=https' --max-redirs 0 --max-time 15 \
  -X POST "${CLAUDE_VM_BROKER_URL%/}/session"
HELPER
chmod 755 /usr/local/bin/claude-vm-aws-credentials

mkdir -p /etc/claude-vm
cat >/etc/claude-vm/aws-config <<'CONFIG'
[default]
credential_process = /usr/local/bin/claude-vm-aws-credentials
CONFIG
# Read by session-start.sh for the session's shell commands.
echo "export PATH=\"$node_dir/bin:\$PATH\"" >/etc/claude-vm/env
chmod 644 /etc/claude-vm/aws-config /etc/claude-vm/env

log "done"
