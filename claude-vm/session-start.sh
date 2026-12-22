#!/usr/bin/env bash
# SessionStart hook (.claude/settings.json) of Claude Code cloud sessions (README.md in this
# folder): puts Node 24 first on PATH for the session and runs `npm ci`, which also points git
# at .githooks. Does nothing outside a cloud session, and skips `npm ci` when node_modules
# already matches package-lock.json.
#
# What a SessionStart hook prints goes into the model's context, so npm's output goes to a log
# file; a failure prints the log's end on stderr and exits non-zero.
set -euo pipefail

[[ "${CLAUDE_CODE_REMOTE:-}" == "true" ]] || exit 0

# Written by setup.sh. CLAUDE_ENV_FILE carries it into every shell command of the session.
env_file=/etc/claude-vm/env
if [[ ! -f $env_file ]]; then
  echo "session-start: $env_file is missing; paste claude-vm/setup.sh into the environment" >&2
  exit 1
fi
source "$env_file"
if [[ -n "${CLAUDE_ENV_FILE:-}" ]]; then cat "$env_file" >>"$CLAUDE_ENV_FILE"; fi

cd "$CLAUDE_PROJECT_DIR"
stamp=node_modules/.package-lock.sha256
wanted="$(sha256sum package-lock.json | cut -d' ' -f1)"
if [[ -f $stamp && "$(cat "$stamp")" == "$wanted" ]]; then exit 0; fi

log="$(mktemp /tmp/npm-ci.XXXXXX.log)"
start=$SECONDS
if ! npm ci --no-audit --no-fund >"$log" 2>&1; then
  echo "session-start: npm ci failed (log: $log)" >&2
  tail -n 30 "$log" >&2
  exit 1
fi
echo "$wanted" >"$stamp"
echo "npm ci done in $((SECONDS - start)) s."
