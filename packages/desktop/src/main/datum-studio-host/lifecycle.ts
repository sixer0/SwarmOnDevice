// Main-side lifecycle of the datum-studio-host utility process (row 111; Studio spec §3.1, §9.1, §10.1).
//   fork(entry, cwd = layout.root, env = minimal + DATUM_RENDER_* + STUDIO_*) -> {type:"start", token, missionControlKey, ...}
//   <- {type:"ready", url, pid, cwd}  (cwd must equal layout.root: M4)  -> write <stateHome>/swarm/datum-studio.env 0600
//   stop(): remove the descriptor (sync), {type:"stop"}, wait for "stopped"/exit, kill after the timeout.
// No Electron import: `fork` is injected (start.ts passes utilityProcess.fork; tests pass a double).

import { randomBytes } from "node:crypto"
import { realpathSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { removeStudioDescriptor, writeStudioDescriptor } from "./descriptor"
import { createMissionControlClient, type MissionControlClient } from "./mission-client"
import { assertLayoutUsable, assertStoreRootAllowed, studioStoreLogFile, type StudioLayout } from "./layout"
import { isHostMessage, STUDIO_HOST_SERVICE_NAME, STUDIO_RELEASE, type HostCommand, type HostErrorPayload, type HostMessage } from "./protocol"
import { createQueryBroker, type ForkQuery } from "./query-broker"

/** The part of Electron's UtilityProcess this module uses. */
export type HostChild = {
  readonly pid: number | undefined
  postMessage(message: HostCommand): void
  on(event: "message", listener: (message: unknown) => void): unknown
  on(event: "exit", listener: (code: number) => void): unknown
  off(event: "message", listener: (message: unknown) => void): unknown
  off(event: "exit", listener: (code: number) => void): unknown
  kill(): boolean
  stdout?: NodeJS.ReadableStream | null
  stderr?: NodeJS.ReadableStream | null
}

export type ForkHost = (
  modulePath: string,
  args: string[],
  options: { cwd: string; env: Record<string, string>; serviceName: string; stdio: "pipe" },
) => HostChild

export type HostLog = (level: "info" | "warn" | "error", source: string, message: string, context?: Record<string, unknown>) => void

export type StudioHostStartOptions = {
  fork: ForkHost
  /** Absolute path of the built entry (`out/main/datum-studio-host.js`). */
  entryPath: string
  layout: StudioLayout
  storeRoot: string
  /** `<stateHome>/swarm/datum-studio.env` */
  descriptorPath: string
  /** Swarm main PID written to the descriptor (launcher check, spec §9.3). */
  mainPid: number
  home: string
  resourcesPath?: string
  /** The process env the minimal host env is picked from. */
  baseEnv: NodeJS.ProcessEnv
  /** DATUM_RENDER_SOCKET / DATUM_RENDER_TOKEN of the render bridge (row 24); absent when the bridge did not start. */
  renderEnv?: { DATUM_RENDER_SOCKET: string; DATUM_RENDER_TOKEN: string }
  log: HostLog
  readyTimeoutMs?: number
  stopTimeoutMs?: number
  /** Called once when the host exits on its own after ready (descriptor already removed). */
  onUnexpectedExit?: (code: number) => void
  /** Aborting during start (a quit) stops the child at once instead of waiting for the ready timeout. */
  signal?: AbortSignal
  /**
   * 1.3.8 row 88 (H138-11 R-16, N-19): this launch's caller key (made once in index.ts, the same value the sidecar gets).
   * Sent only in the start message; never in createHostEnv, the descriptor or a log line. Every host start of this
   * launch passes the same value (RC-5). A malformed key, or one equal to the token or Mission Control key, is dropped.
   */
  callerKey?: string
  /** Row 127: X-Studio-Caller-Cwd of mission control (default `<stateHome>/swarm/datum-studio-mission-control`). */
  missionCallerCwd?: string
  /** 1.3.3 row 100: the bundled technical library, passed as STUDIO_LIBRARY_ROOT (start.ts `studioLibraryRoot`). */
  libraryRoot?: string
  /** 1.3.3 row 100 / C33: built-in skill name -> on-disk root, passed as STUDIO_SKILL_ROOTS (JSON). */
  skillRoots?: Record<string, string>
  /**
   * G-6b2 (C85): the `datum-query` utility process entry. Default: `datum-query.js` beside `entryPath`
   * (`out/main/datum-query.js`); null disables the broker (every query-run answers DATA_QUERY_UNAVAILABLE `stopped`).
   */
  queryEntryPath?: string | null
  /** G-6b2 test seam: forks the query process (default: `fork`, the same utilityProcess.fork). */
  forkQuery?: ForkQuery
}

export type StudioHostHandle = {
  url: string
  hostPid: number
  stop(): Promise<void>
  readonly running: boolean
  /** Row 127: mission control client; holds the token in its closure (no token field on this handle). */
  missions: MissionControlClient
}

export class StudioHostError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = "StudioHostError"
  }
}

export const HOST_READY_TIMEOUT_MS = 60_000
export const HOST_STOP_TIMEOUT_MS = 6_000

/** Env keys the host may inherit. The user's shell env (API keys etc., preferAppEnv) is not passed on. */
export const HOST_ENV_ALLOW = [
  "HOME",
  "USER",
  "LOGNAME",
  "PATH",
  "SHELL",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "NO_PROXY",
  "no_proxy",
] as const

export function createHostEnv(opts: Pick<StudioHostStartOptions, "baseEnv" | "renderEnv" | "layout" | "storeRoot" | "libraryRoot" | "skillRoots">) {
  const env: Record<string, string> = {}
  for (const key of HOST_ENV_ALLOW) {
    const value = opts.baseEnv[key]
    if (typeof value === "string") env[key] = value
  }
  if (opts.renderEnv) {
    env.DATUM_RENDER_SOCKET = opts.renderEnv.DATUM_RENDER_SOCKET
    env.DATUM_RENDER_TOKEN = opts.renderEnv.DATUM_RENDER_TOKEN
  }
  env.STUDIO_ASSETS_ROOT = opts.layout.assetsRoot
  env.STUDIO_WORKSPACE_ROOT = opts.storeRoot
  env.STUDIO_VENDOR_ROOT = opts.layout.vendorRoot
  // 1.3.3 row 100: only from main's own resolution, never inherited from the shell env.
  if (opts.libraryRoot) env.STUDIO_LIBRARY_ROOT = opts.libraryRoot
  if (opts.skillRoots && Object.keys(opts.skillRoots).length > 0) env.STUDIO_SKILL_ROOTS = JSON.stringify(opts.skillRoots)
  return env
}

function real(path: string) {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function delay(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms))
}

export async function startStudioHost(opts: StudioHostStartOptions): Promise<StudioHostHandle> {
  assertStoreRootAllowed(opts.storeRoot, { home: opts.home, resourcesPath: opts.resourcesPath })
  assertLayoutUsable(opts.layout, opts.storeRoot)
  // The descriptor is not touched before ready: a refused second host (STORE_LOCKED) must leave the live host's file
  // alone. A file left by a crash is replaced by the rename at ready; until then the launcher's PID check rejects it.
  const token = randomBytes(32).toString("hex")
  // 1.2.8 SR8-05 (row 45c): per-launch Mission Control key. Lives only in the start message and the mission client's
  // closure: never in createHostEnv, the descriptor (datum-studio.env) or a log line.
  const missionControlKey = randomBytes(32).toString("hex")
  // Row 88 (R-16): the host refuses a start whose callerKey is malformed or reused (protocol.ts isHostCommand), so a bad
  // value is dropped here and the host starts without one (every call unproven). The log line names no value.
  const callerKey =
    opts.callerKey !== undefined && /^[0-9a-f]{64}$/.test(opts.callerKey) && opts.callerKey !== token && opts.callerKey !== missionControlKey
      ? opts.callerKey
      : undefined
  if (opts.callerKey !== undefined && callerKey === undefined) opts.log("error", "datum-studio-host", "caller key malformed; host starts without it")
  const child = opts.fork(opts.entryPath, [], {
    cwd: opts.layout.root,
    env: createHostEnv(opts),
    serviceName: STUDIO_HOST_SERVICE_NAME,
    stdio: "pipe",
  })

  let exited = false
  let stopping = false
  let resolveExit!: (code: number) => void
  const exit = new Promise<number>((r) => (resolveExit = r))
  const onAnyExit = (code: number) => {
    exited = true
    resolveExit(code)
  }
  child.on("exit", onAnyExit)

  // G-6b2 (C85, delta Q 3.3): main owns the query process and its 5 s timer. Its env is the allow-list only (no render
  // socket, no token); cwd is the read-only studio root like the host's (M4).
  const queryEnv: Record<string, string> = {}
  for (const key of HOST_ENV_ALLOW) {
    const value = opts.baseEnv[key]
    if (typeof value === "string") queryEnv[key] = value
  }
  const queryEntryPath = opts.queryEntryPath === undefined ? join(dirname(opts.entryPath), "datum-query.js") : opts.queryEntryPath
  const queryBroker = createQueryBroker({
    fork: opts.forkQuery ?? (opts.fork as unknown as ForkQuery),
    entryPath: queryEntryPath ?? "",
    cwd: opts.layout.root,
    env: queryEnv,
    log: opts.log,
    ...(queryEntryPath === null ? { exists: () => false } : {}),
  })

  const forward = (message: unknown) => {
    if (!isHostMessage(message)) {
      // A malformed query-run is dropped (the host client's own deadline answers it); only the fact is logged.
      if (message && typeof message === "object" && (message as { type?: unknown }).type === "query-run")
        opts.log("warn", "datum-query", "malformed query-run dropped")
      return
    }
    if (message.type === "query-run") {
      const { type: _type, ...request } = message
      void queryBroker.run(request).then((result) => {
        if (exited) return
        try {
          child.postMessage({ type: "query-result", ...result })
        } catch {}
      })
      return
    }
    if (message.type === "log") opts.log(message.level, message.source, message.message, message.context)
    if (message.type === "error") opts.log("error", "datum-studio-host", message.error.message, { code: message.error.code, stack: message.error.stack })
  }
  child.on("message", forward)
  child.stdout?.on("data", (chunk: Buffer) => opts.log("info", "datum-studio-host.stdout", chunk.toString("utf8").trimEnd()))
  child.stderr?.on("data", (chunk: Buffer) => opts.log("warn", "datum-studio-host.stderr", chunk.toString("utf8").trimEnd()))

  const ready = await new Promise<Extract<HostMessage, { type: "ready" }>>((resolveReady, rejectReady) => {
    const timer = setTimeout(
      () => fail(new StudioHostError("HOST_START_TIMEOUT", `datum-studio-host not ready within ${opts.readyTimeoutMs ?? HOST_READY_TIMEOUT_MS}ms`)),
      opts.readyTimeoutMs ?? HOST_READY_TIMEOUT_MS,
    )
    const onAbort = () => fail(new StudioHostError("HOST_START_ABORTED", "datum-studio-host start aborted"))
    const cleanup = () => {
      clearTimeout(timer)
      child.off("message", onMessage)
      child.off("exit", onExit)
      opts.signal?.removeEventListener("abort", onAbort)
    }
    const fail = (error: Error) => {
      cleanup()
      rejectReady(error)
    }
    const onMessage = (message: unknown) => {
      if (!isHostMessage(message)) return
      if (message.type === "ready") {
        cleanup()
        resolveReady(message)
      } else if (message.type === "error") {
        fail(hostError(message.error))
      }
    }
    const onExit = (code: number) => fail(new StudioHostError("HOST_EXITED", `datum-studio-host exited before ready with code ${code}`, { code }))
    child.on("message", onMessage)
    child.on("exit", onExit)
    if (opts.signal?.aborted) return onAbort()
    opts.signal?.addEventListener("abort", onAbort, { once: true })
    child.postMessage({
      type: "start",
      token,
      hostname: "127.0.0.1",
      storeRoot: opts.storeRoot,
      storeLogFile: studioStoreLogFile(opts.storeRoot),
      templatesDir: opts.layout.templatesDir,
      assetRepoRoot: opts.layout.assetRepoRoot,
      release: STUDIO_RELEASE,
      missionControlKey,
      ...(callerKey === undefined ? {} : { callerKey }),
    })
  }).catch(async (error) => {
    await stopChild()
    throw error
  })

  // M4: the host must run in the read-only Res/datum-studio/ (no bunfig/.env pickup, no relative write into $HOME).
  if (real(ready.cwd) !== real(opts.layout.root)) {
    await stopChild()
    throw new StudioHostError("HOST_CWD_MISMATCH", "datum-studio-host cwd is not the studio root", { cwd: ready.cwd, root: opts.layout.root })
  }

  try {
    await writeStudioDescriptor(opts.descriptorPath, { url: ready.url, token, pid: opts.mainPid })
  } catch (error) {
    await stopChild()
    throw new StudioHostError("DESCRIPTOR_WRITE_FAILED", error instanceof Error ? error.message : String(error))
  }

  // After ready: an exit we did not ask for removes the descriptor at once, so the launcher reports "start Swarm".
  // G-6b2: the query process is forked once the host is up and kept warm (about 55 ms to ready, g_0b E2b).
  queryBroker.start()

  child.on("exit", (code) => {
    queryBroker.stop()
    if (stopping) return
    removeStudioDescriptor(opts.descriptorPath)
    opts.log("error", "datum-studio-host", "datum-studio-host exited unexpectedly", { code })
    opts.onUnexpectedExit?.(code)
  })

  let stopPromise: Promise<void> | undefined
  async function stopChild() {
    stopping = true
    // G-6b2 (delta Q 3.3 "Host stop"): the query process goes with the host.
    queryBroker.stop()
    if (exited) return
    try {
      child.postMessage({ type: "stop" })
    } catch {}
    // The host posts "stopped" after closing the server and the store (lock released), then exits.
    await Promise.race([exit, delay(opts.stopTimeoutMs ?? HOST_STOP_TIMEOUT_MS)])
    if (!exited) {
      opts.log("warn", "datum-studio-host", "datum-studio-host did not exit in time; killed", { timeoutMs: opts.stopTimeoutMs ?? HOST_STOP_TIMEOUT_MS })
      child.kill()
    }
  }

  const missions = createMissionControlClient({
    url: ready.url,
    token,
    missionControlKey,
    callerCwd: opts.missionCallerCwd ?? join(dirname(opts.descriptorPath), "datum-studio-mission-control"),
    running: () => !exited && !stopping,
    log: opts.log,
  })

  return {
    url: ready.url,
    hostPid: ready.pid,
    missions,
    get running() {
      return !exited && !stopping
    },
    stop() {
      if (stopPromise) return stopPromise
      // The descriptor goes first and synchronously: it is gone even if the process dies during the wait.
      removeStudioDescriptor(opts.descriptorPath)
      stopPromise = stopChild()
      return stopPromise
    },
  }

  function hostError(error: HostErrorPayload) {
    return new StudioHostError(error.code, error.message, error.details)
  }
}
