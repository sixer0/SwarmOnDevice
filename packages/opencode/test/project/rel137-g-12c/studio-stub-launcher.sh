#!/bin/sh
# 1.3.7 row G-12c test fixture: stands in for datum-studio-launcher as Swarm's built-in MCP entry
# (DatumStudioMcp.entry(launcher) -> command [launcher], environment { STUDIO_AGENT_ID: "swarm" }).
# Runs studio-stub.ts with the test's own Bun (G12C_BUN). Never installed, never on PATH.
exec "$G12C_BUN" "$(dirname "$0")/studio-stub.ts"
