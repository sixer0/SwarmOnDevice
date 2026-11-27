#!/usr/bin/env bash
# SessionStart hook: installs the monorepo's dependencies in a Claude Code cloud
# session. Wired in .claude/settings.json. Does nothing on a local machine.
set -uo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}" || exit 0

# No Electron app is packaged in the cloud (Linux x86_64 VM, no signing), so skip
# the ~100 MB Electron binary. Husky hooks are not needed in a cloud session.
export ELECTRON_SKIP_BINARY_DOWNLOAD=1
export HUSKY=0

log="${TMPDIR:-/tmp}/swarm-cloud-install.log"
if bun install --frozen-lockfile >"$log" 2>&1; then
  echo "Dependencies installed (bun install --frozen-lockfile)."
elif bun install >>"$log" 2>&1; then
  echo "Dependencies installed (bun install without --frozen-lockfile; the lockfile may need a refresh)."
else
  echo "bun install failed; see $log. Last lines:"
  tail -n 20 "$log"
  # Do not block the session: Claude can still read code and run what works.
fi
exit 0
