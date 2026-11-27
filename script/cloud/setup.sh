#!/usr/bin/env bash
# Setup script for the Claude Code cloud environment of this repo.
#
# Paste this file into the environment's "Setup script" field on claude.ai/code
# (environment selector -> New environment, or Edit cloud environment).
# It runs as root on Ubuntu 24.04 x86_64 before Claude Code starts, and its
# result is cached for about seven days when it finishes within about five
# minutes. It only provisions the machine; project dependencies are installed
# by the SessionStart hook in .claude/settings.json (script/cloud/session-start.sh).
set -euo pipefail

BUN_VERSION="1.3.14" # must match "packageManager" in package.json

# Bun at the repo's pinned version. The image ships some Bun, but the version is
# not documented, and bun.sh is not on the default allowlist, so install from npm.
current="$(bun --version 2>/dev/null || true)"
if [ "$current" != "$BUN_VERSION" ]; then
  npm install -g "bun@${BUN_VERSION}"
fi
bun --version

# Native module builds (node-pty, tree-sitter) need a compiler and python3;
# both are in the image. Fail early and clearly if that ever changes.
command -v gcc >/dev/null
command -v python3 >/dev/null

echo "cloud setup done: bun $(bun --version), node $(node --version), python $(python3 --version 2>&1)"
