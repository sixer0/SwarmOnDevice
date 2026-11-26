export * as ServerAuth from "./auth"

import { ConfigService } from "@/effect/config-service"
import { Config as EffectConfig, Context, Option, Redacted } from "effect"

export type Credentials = {
  password?: string
  username?: string
}

export type DecodedCredentials = {
  readonly username: string
  readonly password: Redacted.Redacted
}

export class Config extends ConfigService.Service<Config>()("@opencode/ServerAuthConfig", {
  password: EffectConfig.string("OPENCODE_SERVER_PASSWORD").pipe(EffectConfig.option),
  username: EffectConfig.string("OPENCODE_SERVER_USERNAME").pipe(EffectConfig.withDefault("opencode")),
}) {}

export type Info = Context.Service.Shape<typeof Config>

export function required(config: Info) {
  return Option.isSome(config.password) && config.password.value !== ""
}

// Password guard shared by the start commands (`serve`, `web`, `acp`, the tui worker) and Server.listen's
// agreement check (research/03e C7-4; moved here from cli/network.ts by 1.3.9 row 109n, 107R R3, so the server
// layer does not import from the CLI layer; cli/network.ts re-exports it). Resolved from process.env at call time
// (ServerAuth reads OPENCODE_SERVER_* from process.env, row 78; the Flag fields were removed by row 142): in the
// Bun-compiled binary the defaults shim evaluates AFTER flag.ts captures its module-load snapshot (row 42 fix
// round 5 measured the shipped binary mirroring SWARM_SERVER_PASSWORD into the environment while `serve` still
// refused), whereas the auth layer reads process.env at layer-build time (packages/server/src/auth.ts:31,53),
// i.e. after the mirror either way. Reading env here makes the guard agree with the auth layer in both the dev
// entry and the compiled artifact. SWARM_* wins over the OPENCODE_* twin (FR-CLI-04); an empty value counts as
// unset, matching required() which treats "" as unsecured.
export function serverPasswordSet() {
  const password = process.env.SWARM_SERVER_PASSWORD ?? process.env.OPENCODE_SERVER_PASSWORD
  return password !== undefined && password !== ""
}

export function authorized(credentials: DecodedCredentials, config: Info) {
  return (
    Option.isSome(config.password) &&
    credentials.username === config.username &&
    Redacted.value(credentials.password) === config.password.value
  )
}

// Read the env at call time, not from the Flag snapshot: in the compiled binary the
// SWARM_* -> OPENCODE_* mirror runs after Flag loads (1.3.9 row 78). Same reading as
// packages/server/src/auth.ts.
export function header(credentials?: Credentials) {
  const password = credentials?.password ?? process.env["OPENCODE_SERVER_PASSWORD"]
  if (!password) return undefined

  const username = credentials?.username ?? process.env["OPENCODE_SERVER_USERNAME"] ?? "opencode"
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`
}

export function headers(credentials?: Credentials) {
  const authorization = header(credentials)
  if (!authorization) return undefined
  return { Authorization: authorization }
}
