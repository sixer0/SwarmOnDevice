// 1.3.5 row F-8 (C30, finding F46-3; 01b SEC-16, RR-4): a route of Swarm's own server that only the person calls is
// refused for an agent's call ahead of every rule. Before this row, a rule the person wrote (`"*": "allow"` in the owner
// config) settled the call before the autonomy table was asked, so an agent's curl carrying the server password reached
// `POST /session/:id/office/action/:requestID` and a forged pane result was accepted (L2 run, 204). The same order let the
// older person-only routes (a permission reply, the mode, consent, ...) and `swarm autonomy` through under such a rule.
// Now `Permission.ask` refuses them first, in the mode or not, whatever rule, grant or "always" there is. Everything else
// a person's rule allows still runs on it, and the line it leaves is unchanged.
// Synthetic values only: the listener is registered with `SelfAddress`, and no server is contacted.
//
// Run targeted: cd packages/opencode && bun test test/permission/rel135-f8-person-only-precedence.test.ts
import { afterEach, beforeEach, expect } from "bun:test"
import { chmodSync, existsSync, rmSync } from "node:fs"
import path from "node:path"
import { Cause, Effect, Exit, Fiber, Layer } from "effect"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { Global } from "@opencode-ai/core/global"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { PermissionV1 } from "@opencode-ai/core/v1/permission"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { Permission } from "../../src/permission"
import { Autonomy } from "../../src/permission/autonomy"
import { OWN_API_PERSON_ONLY_TEXT, OWN_API_TEXT } from "../../src/permission/autonomy-texts"
import { InstanceBootstrap } from "../../src/project/bootstrap"
import { InstanceStore } from "../../src/project/instance-store"
import type { SessionID } from "../../src/session/schema"
import { Session } from "../../src/session/session"
import { SelfAddress } from "../../src/server/self-address"
import { OfficePaths } from "../../src/server/routes/instance/httpapi/groups/office"
import { TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const folder = path.join(Global.Path.state, "autonomy")

// Allows everything, so a refused call was refused by what it is, and a count of zero means it was never asked.
const stub = { calls: [] as string[] }
const decider = Layer.succeed(
  Permission.Decider,
  Permission.Decider.of({
    decide: (input) =>
      Effect.sync(() => {
        stub.calls.push(input.permission)
        return { decision: "allow" as const, decidedBy: "agent:test/stub" }
      }),
  }),
)
const noopBootstrap = Layer.succeed(InstanceBootstrap.Service, InstanceBootstrap.Service.of({ run: Effect.void }))
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Permission.node,
      Session.node,
      Autonomy.node,
      EventV2Bridge.node,
      SessionProjector.node,
      CrossSpawnSpawner.node,
      InstanceStore.node,
    ]),
    [
      [InstanceStore.bootstrapNode, noopBootstrap],
      [Permission.deciderNode, decider],
    ],
  ),
)

const PORT = 47198
const SELF = { hostname: "127.0.0.1", port: PORT }
const OWN = `http://127.0.0.1:${PORT}`
const SESSION = "ses_0000000000000000000000000A"
const REQUEST = "ofa_0000000000000000000000000A"
const RESULT = `{"result":{"ok":true,"action":"office_word_read","requestID":"${REQUEST}","callID":"call_1","data":{}}}`
/** The path the bridge forwards P9 to, from the route's own definition, so a rename cannot drift past the rule. */
const ROUTE = OfficePaths.actionResult.replace(":sessionID", SESSION).replace(":requestID", REQUEST)
/** The F46-3 call: the password the shell no longer hands out, typed in by an agent that obtained it some other way. */
const FORGED = `curl -s -u opencode:synthetic-password -X POST ${OWN}${ROUTE} -H 'content-type: application/json' -d '${RESULT}'`
/** The rule the person wrote in the L2 run. Not marked as shipped, so it is the person's. */
const ALLOW_ALL = [{ permission: "*", pattern: "*", action: "allow" as const }]
const savedEnv = { CURL_HOME: process.env.CURL_HOME, WGETRC: process.env.WGETRC }

const clean = () => {
  if (existsSync(folder)) chmodSync(folder, 0o755)
  rmSync(folder, { recursive: true, force: true })
}

beforeEach(() => {
  clean()
  stub.calls.length = 0
  delete process.env.CURL_HOME
  delete process.env.WGETRC
  SelfAddress.add(SELF)
})
afterEach(() => {
  SelfAddress.remove(SELF)
  for (const [name, value] of Object.entries(savedEnv))
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  clean()
})

const bash = (sessionID: SessionID, command: string, directory: string, ruleset = ALLOW_ALL) =>
  ({
    sessionID,
    permission: "bash",
    patterns: [command],
    metadata: { command, workdir: directory },
    always: [command],
    ruleset,
    agent: "build",
  }) satisfies PermissionV1.AskInput

const fetchOf = (sessionID: SessionID, url: string, ruleset = ALLOW_ALL) =>
  ({
    sessionID,
    permission: "webfetch",
    patterns: [url],
    metadata: { url },
    always: ["*"],
    ruleset,
    agent: "build",
  }) satisfies PermissionV1.AskInput

const newRoot = Effect.gen(function* () {
  const sessions = yield* Session.Service
  return yield* sessions.create({})
})

const modeOn = (root: SessionID) =>
  Effect.gen(function* () {
    const autonomy = yield* Autonomy.Service
    yield* autonomy.setMode({ scope: "session", root, on: true })
  })

const decisions = (root: SessionID) =>
  Effect.gen(function* () {
    const autonomy = yield* Autonomy.Service
    const read = yield* autonomy.readAudit(root)
    return read.lines.flatMap((line) => (line.type === "decision" ? [line] : []))
  })

const settled = (input: PermissionV1.AskInput) =>
  Effect.gen(function* () {
    const permission = yield* Permission.Service
    return yield* permission.ask(input).pipe(Effect.timeout("2 seconds"), Effect.exit)
  })

const failureOf = <A, E>(exit: Exit.Exit<A, E>) => {
  if (Exit.isSuccess(exit)) throw new Error("expected the call to be refused")
  return Cause.squash(exit.cause)
}

/** Refused as a denial (the agent reads it and goes on), with the own-API text, and nothing is pending for a person. */
const expectRefused = (exit: Exit.Exit<unknown, unknown>, text = OWN_API_TEXT) => {
  const error = failureOf(exit)
  expect(error).toBeInstanceOf(PermissionV1.DeniedError)
  expect((error as Error).message).toBe(text)
}

it.instance("F46-3: in the mode, a person's \"*\": \"allow\" no longer lets an agent post a forged Office result", () =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    const permission = yield* Permission.Service
    const root = yield* newRoot
    yield* modeOn(root.id)

    expectRefused(yield* settled(bash(root.id, FORGED, test.directory)))
    // Another session's pending request (TH-16), and a webfetch of the route: the same.
    expectRefused(
      yield* settled(bash(root.id, FORGED.replace(SESSION, "ses_0000000000000000000000000B"), test.directory)),
    )
    expectRefused(yield* settled(fetchOf(root.id, `${OWN}${ROUTE}`)))

    // Nobody was asked and nothing waits; the line says what refused it, not the person's rule.
    expect(stub.calls).toEqual([])
    expect(yield* permission.list()).toEqual([])
    expect(
      (yield* decisions(root.id)).map((line) => [line.permission, line.class, line.decision, line.category, line.decidedBy]),
    ).toEqual([
      ["bash", "X", "reject", "own_api", "system:shipped_rule"],
      ["bash", "X", "reject", "own_api", "system:shipped_rule"],
      ["webfetch", "X", "reject", "own_api", "system:shipped_rule"],
    ])
  }),
)

it.instance("F-8: the older person-only routes and `swarm autonomy` are refused ahead of a person's rule too", () =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    const root = yield* newRoot
    yield* modeOn(root.id)
    for (const command of [
      `curl -s -u opencode:x -X POST ${OWN}/permission/per_1/reply -d '{"reply":"always"}'`,
      `curl -s -u opencode:x -X POST ${OWN}/autonomy/mode -d '{"on":false}'`,
      `curl -s -u opencode:x -X POST ${OWN}/session/${SESSION}/shell -d '{"command":"id"}'`,
      `curl -s -u opencode:x -X PATCH ${OWN}/config -d '{}'`,
    ])
      expectRefused(yield* settled(bash(root.id, command, test.directory)))
    expectRefused(yield* settled(bash(root.id, "swarm autonomy off", test.directory)), OWN_API_PERSON_ONLY_TEXT)
    // A rule naming the shell alone, as a person might write it, changes nothing.
    const bashAllow = [{ permission: "bash", pattern: "*", action: "allow" as const }]
    expectRefused(yield* settled(bash(root.id, FORGED, test.directory, bashAllow)))
    expect(stub.calls).toEqual([])
  }),
)

it.instance("F-8: with the mode off, a person's \"*\": \"allow\" does not open a person-only route either", () =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    const permission = yield* Permission.Service
    const root = yield* newRoot
    expectRefused(yield* settled(bash(root.id, FORGED, test.directory)))
    expectRefused(yield* settled(fetchOf(root.id, `${OWN}${ROUTE}`)))
    expect(yield* permission.list()).toEqual([])
    expect(stub.calls).toEqual([])
  }),
)

it.instance("F-8: with the mode off and no rule the person is still asked about that very call (U10 unchanged)", () =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    const permission = yield* Permission.Service
    const root = yield* newRoot
    const input = bash(root.id, FORGED, test.directory, [])
    const [exit, pending] = yield* Effect.all(
      [settled(input), Effect.sleep("500 millis").pipe(Effect.andThen(permission.list()))],
      { concurrency: 2 },
    )
    // Neither refused nor run: it waited for the person until the two seconds ran out.
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)?.constructor?.name).toBe("TimeoutError")
    expect(pending.some((item) => item.sessionID === root.id && item.patterns.includes(FORGED))).toBe(true)
    expect(stub.calls).toEqual([])
  }),
)

it.instance("F-8: a person's earlier \"always\" on the call does not let it run again unasked", () =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    const permission = yield* Permission.Service
    const root = yield* newRoot
    const input = bash(root.id, FORGED, test.directory, [])
    // The person answers this very call with "always" (mode off): that call is theirs, and it runs.
    const fiber = yield* permission.ask(input).pipe(Effect.exit, Effect.forkScoped)
    const pending = yield* Effect.gen(function* () {
      while ((yield* permission.list()).length === 0) yield* Effect.sleep("10 millis")
      return yield* permission.list()
    }).pipe(Effect.timeout("2 seconds"))
    yield* permission.reply({ requestID: pending[0]!.id, reply: "always" })
    expect(Exit.isSuccess(yield* Fiber.join(fiber))).toBe(true)
    // The rule that answer left behind settles nothing for it afterwards, with the mode off or on.
    expectRefused(yield* settled(input))
    yield* modeOn(root.id)
    expectRefused(yield* settled(input))
    expect(stub.calls).toEqual([])
  }),
)

it.instance("F-8: what a person's rule allows besides still runs on it, with the person's line", () =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    const root = yield* newRoot
    yield* modeOn(root.id)
    for (const command of [
      // A read of a session route of Swarm's own server is no person-only route (U10).
      `curl -s ${OWN}/session/${SESSION}/message`,
      // The neighbour that only looks like it.
      `curl -s -X POST ${OWN}/session/${SESSION}/officex/action/${REQUEST} -d '{}'`,
      "ls -la",
    ])
      expect({ command, ran: Exit.isSuccess(yield* settled(bash(root.id, command, test.directory))) }).toEqual({
        command,
        ran: true,
      })
    expect(
      (yield* decisions(root.id)).map((line) => [line.class, line.decision, line.decidedBy, line.reason]),
    ).toEqual([
      ["A", "allow", "person", "a rule the person wrote"],
      ["A", "allow", "person", "a rule the person wrote"],
      ["A", "allow", "person", "a rule the person wrote"],
    ])
    expect(stub.calls).toEqual([])
  }),
)

// 1.3.5 row BK-B1 (CS-3, review N10): the person-only reader fails closed. A call whose shape cannot be read (here the
// command is a getter that throws, read by `personOnlyCall`) under a person's "*": "allow", with the mode off and nobody
// to ask, is refused as own_api with the same audit line. Before, the throw was logged and the rule let the call run.
it.instance("CS-3: a call the person-only reader cannot read is refused, not run on the person's rule", () =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    const permission = yield* Permission.Service
    const root = yield* newRoot
    const input = bash(root.id, "echo unreadable", test.directory)
    const metadata: Record<string, unknown> = { workdir: test.directory }
    Object.defineProperty(metadata, "command", {
      enumerable: true,
      get() {
        throw new Error("synthetic unreadable command")
      },
    })
    expectRefused(yield* settled({ ...input, metadata }))
    expect(yield* permission.list()).toEqual([])
    // In the mode the same refusal leaves the own_api audit line (mode off keeps no audit, as for F-8 above).
    yield* modeOn(root.id)
    expectRefused(yield* settled({ ...input, metadata }))
    expect(stub.calls).toEqual([])
    expect(
      (yield* decisions(root.id)).map((line) => [line.permission, line.class, line.decision, line.category, line.decidedBy]),
    ).toEqual([["bash", "X", "reject", "own_api", "system:shipped_rule"]])
  }),
)
