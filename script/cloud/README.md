# Claude Code cloud environment for SwarmOnDevice

Cloud sessions (claude.ai/code, or `claude --cloud`) run on an Ubuntu 24.04 x86_64
VM with 4 vCPUs, 16 GB RAM and 30 GB disk. This folder holds what the repo needs
for them. The environment itself is created in the web UI; it cannot be created
from the CLI or an API.

## What lives where

| Piece | Where | Runs |
|---|---|---|
| `setup.sh` | pasted into the environment's Setup script field | once per environment, cached about 7 days |
| `session-start.sh` | wired by `.claude/settings.json` (SessionStart hook) | at every cloud session start; exits at once on a local machine |

`setup.sh` puts Bun 1.3.14 (the `packageManager` pin) on the VM. `session-start.sh`
runs `bun install` in the cloned repo with the Electron binary download and Husky
skipped.

## Creating the environment (once, in the browser)

1. Open https://claude.ai/code. Under the message box, click the environment
   selector, then **New environment**.
2. Name: `swarm-ondevice`.
3. Network access: **Limited**, keep **Allow package managers** checked, and add
   under Allowed domains:

   ```
   pkg.pr.new
   ```

   (`bun.lock` fetches two packages from it. npm, GitHub and PyPI are already on
   the default list.)
4. Environment variables: none are needed. Do not put API keys or the patch key
   here.
5. Setup script: paste the whole of `script/cloud/setup.sh`.
6. Save with **Add environment**.

Repository access: the repo must be reachable by the Claude GitHub App (install
it on `sixer0/SwarmOnDevice`), or run `/web-setup` once in the CLI to use your
local `gh` login. A cloud session starts from the repo's default branch unless
you pick another branch in the session screen; the branch must be pushed.

## Checking it in the first session

Ask the first cloud session to run:

```
bun --version
bun run --cwd packages/opencode typecheck
```

The cloud docs mention "known proxy compatibility issues" for Bun package fetching.
If `bun install` fails, the hook prints the last lines of its log and the session
still starts; the log is `$TMPDIR/swarm-cloud-install.log`.

## What does not work in the cloud

- Packaging, signing or notarising the macOS app (the VM is Linux x86_64).
- Studio, Mission Control and other Swarm MCP servers on this Mac, the live harness,
  and anything that needs the owner's machine, keys or tailnet.
- Tests that read the real home folder (the outward suite) behave as on a clean
  machine.
