// The opencode sidecar's environment (moved here from server.ts by row 33, so it is testable without Electron).
//
// Row 33 adds the render bridge pair (file_requests row24 line: "add bridge.env DATUM_RENDER_SOCKET/DATUM_RENDER_TOKEN in
// createSidecarEnv"). The DATUM skill's datum-python runs in the agent's shell, a child of the sidecar, and reaches the
// bridge only through these two variables (names register R11: "DATUM_RENDER_* reach datum-python only through the
// sidecar"). The DATUM Studio endpoint needs nothing here: the built-in `datum-studio` MCP entry runs the launcher,
// which finds `<XDG_STATE_HOME>/swarm/datum-studio.env` through the XDG_STATE_HOME the sidecar already gets
// (sidecar.ts prepareSidecarEnv), and the Studio token stays in that 0600 file, never in this environment.

import { lstatSync } from "node:fs"
import { dirname, isAbsolute } from "node:path"
import { defaultProjectDir } from "./onboarding-test-root"

export const RENDER_SOCKET_KEY = "DATUM_RENDER_SOCKET"
/**
 * N8-443 (AC-PROJa, 1.2.8 row 25): the absolute Default Project root, read by the server's re-home route on every call.
 * Not a secret. Row 68f: set also before the folder exists (first launch), see launchDefaultProjectDir.
 */
const DEFAULT_PROJECT_DIR_KEY = "SWARM_DEFAULT_PROJECT_DIR"
export const RENDER_TOKEN_KEY = "DATUM_RENDER_TOKEN"

/**
 * 1.2.8 row 68f (C175): this launch's Default Project path for the sidecar, also while the folder does not exist yet.
 * On a first launch the sidecar starts before onboarding creates the folder; the server's re-home route looks at the
 * folder when the person acts (missing -> REHOME_FOLDER_MISSING), so a folder made later works without a restart.
 * Only a non-folder at that path (a file, a link to a file) is not passed on.
 * Row 68h (S-21, C184): looked at with lstat, so a symlink there (to a folder elsewhere, or dangling so that a later
 * folder fills it) is not passed on either; the server would otherwise take a root outside Documents.
 * 1.2.9 row 59 (AC-C10b, C7(d), C13 OP-15-3): the Documents folder itself (one level up, never further) is looked at
 * with lstat too. A linked Documents, also a dangling one, is not passed on: the person then sees "Default Project not
 * set up" rather than a root that lives somewhere else.
 * @internal test seam
 */
export function launchDefaultProjectDir() {
  const dir = defaultProjectDir()
  if (!dir || !isAbsolute(dir)) return undefined
  try {
    if (lstatSync(dirname(dir)).isSymbolicLink()) return undefined
  } catch {
    // A missing Documents keeps the 1.2.8 answer below (the leaf is ENOENT too, so the path is passed on).
  }
  try {
    return lstatSync(dir).isDirectory() ? dir : undefined
  } catch (error) {
    return (error as { code?: unknown }).code === "ENOENT" ? dir : undefined
  }
}

export type RenderEnv = { DATUM_RENDER_SOCKET: string; DATUM_RENDER_TOKEN: string }

/** startRenderBridge's pair: an absolute socket path and the 32-byte hex token (datum-render/index.ts:61-65). */
export function isRenderEnv(value: unknown): value is RenderEnv {
  if (!value || typeof value !== "object") return false
  const socket = (value as Record<string, unknown>)[RENDER_SOCKET_KEY]
  const token = (value as Record<string, unknown>)[RENDER_TOKEN_KEY]
  return (
    typeof socket === "string" && socket.startsWith("/") && !/[\0\r\n]/.test(socket) && typeof token === "string" && /^[0-9a-f]{64}$/.test(token)
  )
}

// 1.3.9 row 109d (01b ISSUE-1): the server's swarm-defaults mirror copies every SWARM_* over its OPENCODE_* twin when the
// server module loads, which is after the sidecar set its own OPENCODE_SERVER_* pair. An inherited SWARM_SERVER_* (login
// shell via preferAppEnv, or the launching process) would so replace the sidecar's password: "" turns auth off, another
// value locks the app out. Dropped, not set equal: a second copy of the secret under another name would only widen
// where it can leak, and with no input the mirror has nothing to copy. Matched upper-cased, as Windows env names are.
const INHERITED_SERVER_CREDENTIALS = new Set(["SWARM_SERVER_PASSWORD", "SWARM_SERVER_USERNAME"])

/** Removes an inherited SWARM_SERVER_PASSWORD/USERNAME (any spelling) from `env` in place; sidecar.ts and createSidecarEnv. */
export function dropInheritedServerCredentials(env: Record<string, string | undefined>) {
  for (const key of Object.keys(env)) if (INHERITED_SERVER_CREDENTIALS.has(key.toUpperCase())) delete env[key]
}

export function createSidecarEnv(
  base: NodeJS.ProcessEnv,
  render?: RenderEnv,
  platform: NodeJS.Platform = process.platform,
  // undefined: this launch's Default Project, existing or still to be created by onboarding (the test root's under
  // test onboarding, R-7; row 68f); null: none. An explicit path is passed through.
  defaultProject: string | null | undefined = launchDefaultProjectDir(),
): Record<string, string> {
  const env = Object.fromEntries(
    Object.entries(base).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]])),
  )
  delete env.DEBUG
  if (platform === "linux") delete env.LD_PRELOAD
  // Only this launch's bridge may be named: a pair inherited from the login shell (preferAppEnv) points at a socket of
  // some other process, so it is dropped even when this launch has no bridge.
  delete env[RENDER_SOCKET_KEY]
  delete env[RENDER_TOKEN_KEY]
  if (isRenderEnv(render)) {
    env[RENDER_SOCKET_KEY] = render.DATUM_RENDER_SOCKET
    env[RENDER_TOKEN_KEY] = render.DATUM_RENDER_TOKEN
  }
  // Only this launch's Default Project may be named: an inherited value (login shell, a parent test) is dropped first.
  delete env[DEFAULT_PROJECT_DIR_KEY]
  if (defaultProject && isAbsolute(defaultProject) && !/[\0\r\n]/.test(defaultProject)) env[DEFAULT_PROJECT_DIR_KEY] = defaultProject
  // 1.3.8 row 130c (security L-2, C20/C41): the workspaces feature opens the sync/replay path, so it is never inherited from
  // the login shell (preferAppEnv); Swarm turns it off for the sidecar whatever the parent env says.
  env.OPENCODE_EXPERIMENTAL_WORKSPACES = "false"
  // Row 109d: only the sidecar's own server password may reach the server (the sidecar sets it, sidecar.ts).
  dropInheritedServerCredentials(env)
  return env
}

/**
 * Hands the bridge's pair from the DATUM Studio start (which owns the bridge, datum-studio-host/start.ts) to the sidecar
 * spawn. `track` wraps the bridge start; `wait` gives the pair, or undefined when the bridge failed or did not start
 * within `timeoutMs`, so the sidecar never waits longer than that (renders then fail BROWSER_UNAVAILABLE, as without
 * a bridge).
 */
export function createRenderEnvGate() {
  let settle!: (env: RenderEnv | undefined) => void
  const settled = new Promise<RenderEnv | undefined>((resolve) => {
    settle = resolve
  })
  const publish = (env: unknown) => settle(isRenderEnv(env) ? env : undefined)
  return {
    publish,
    track<T extends { env: unknown }>(start: Promise<T>): Promise<T> {
      return start.then(
        (bridge) => {
          publish(bridge.env)
          return bridge
        },
        (error) => {
          publish(undefined)
          throw error
        },
      )
    },
    wait(timeoutMs: number): Promise<RenderEnv | undefined> {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs)
      })
      return Promise.race([settled, timeout]).finally(() => clearTimeout(timer))
    },
  }
}

export type RenderEnvGate = ReturnType<typeof createRenderEnvGate>
