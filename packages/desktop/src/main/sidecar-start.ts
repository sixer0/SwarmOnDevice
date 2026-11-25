// The sidecar start protocol (1.2.6 row 38b, SEC-06). server.ts builds the `start` message, sidecar.ts parses it and
// starts the server through listenWithNonce. Kept free of electron and of the virtual server module so bun tests it.
//
// The desktop nonce travels only in this message (postMessage, in memory). It is set on the server with
// DesktopNonce.set before Server.listen, so no request is ever served without it. It never goes into process.env.
//
// 1.3.8 row 88 (H138-11 R-16, N-19): the per-launch caller key follows the same path. index.ts makes it once per launch
// (createCallerKey); it travels only in this message and the datum-studio-host start message, and the sidecar hands it
// to the server module (CallerKey.set, OC row 89) before Server.listen. It is never put in process.env (not passed to
// prepareSidecarEnv), a file, a log line, argv, an IPC reply or the Keychain. This file imports no keychain module.

import { randomBytes } from "node:crypto"

export type StartCommand = {
  type: "start"
  hostname: string
  port: number
  password: string
  userDataPath: string
  /** This launch's desktop nonce (row 38b); absent = the server holds none and refuses the person-only routes. */
  desktopNonce?: string
  /** 1.3.8 row 88 (N-19): this launch's caller key, 32 random bytes as 64 lowercase hex; absent = every Studio call unproven. */
  callerKey?: string
}

// The accepted caller key form (as DS CALLER_KEY_RE, N-20, and the Mission Control key).
const CALLER_KEY_FORMAT = /^[0-9a-f]{64}$/

/** 32 random bytes as lowercase hex. Call once per launch; throws if the result is not a key (the app then runs without one). */
export function createCallerKey(random: (size: number) => Buffer = randomBytes) {
  const value = random(32).toString("hex")
  if (!CALLER_KEY_FORMAT.test(value)) throw new Error("caller key generation failed")
  return value
}

/** 1.3.4 (T-12): `resume` asks the sidecar to hand its running work to the next launch instead of stopping it. */
export type StopCommand = { type: "stop"; resume?: true }
export type SidecarCommand = StartCommand | StopCommand

export function buildStartMessage(input: Omit<StartCommand, "type">): StartCommand {
  return {
    type: "start",
    hostname: input.hostname,
    port: input.port,
    password: input.password,
    userDataPath: input.userDataPath,
    ...(input.desktopNonce === undefined ? {} : { desktopNonce: input.desktopNonce }),
    ...(input.callerKey === undefined ? {} : { callerKey: input.callerKey }),
  }
}

export function parseSidecarCommand(value: unknown): SidecarCommand | undefined {
  if (!value || typeof value !== "object") return
  const command = value as Partial<StartCommand | StopCommand>
  if (command.type === "stop") return (command as Partial<StopCommand>).resume === true ? { type: "stop", resume: true } : { type: "stop" }
  if (command.type !== "start") return
  if (typeof command.hostname !== "string") return
  if (typeof command.port !== "number") return
  if (typeof command.password !== "string") return
  if (typeof command.userDataPath !== "string") return
  if (command.desktopNonce !== undefined && typeof command.desktopNonce !== "string") return
  if (command.callerKey !== undefined && !(typeof command.callerKey === "string" && CALLER_KEY_FORMAT.test(command.callerKey))) return
  return {
    type: "start",
    hostname: command.hostname,
    port: command.port,
    password: command.password,
    userDataPath: command.userDataPath,
    desktopNonce: command.desktopNonce,
    ...(command.callerKey === undefined ? {} : { callerKey: command.callerKey }),
  }
}

type ListenOptions = {
  port: number
  hostname: string
  username: string
  password: string
  cors: string[]
}

/** The parts of `virtual:opencode-server` the start uses. */
export type ServerModule<L> = {
  DesktopNonce: { set: (nonce: string | undefined) => void }
  /** 1.3.8 row 88: OC server/caller-key.ts (row 89). Optional so a server module without it starts with no key (unproven). */
  CallerKey?: { set: (key: string | undefined) => void }
  RunLease: { host: () => void; handOver: () => number }
  Server: { listen: (options: ListenOptions) => Promise<L> }
}

export async function listenWithNonce<L>(command: StartCommand, mod: ServerModule<L>): Promise<L> {
  // Throws on a value that is not a nonce, which fails the start before anything listens.
  mod.DesktopNonce.set(command.desktopNonce)
  // Row 88 (R-16): the caller key is held in server memory before anything listens; never copied into process.env.
  mod.CallerKey?.set(command.callerKey)
  mod.RunLease.host()
  return mod.Server.listen({
    port: command.port,
    hostname: command.hostname,
    username: "opencode",
    password: command.password,
    cors: ["oc://renderer"],
  })
}
