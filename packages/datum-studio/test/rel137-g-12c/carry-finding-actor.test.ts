/**
 * Swarm 1.3.7 group G row G-12c: ISSUE G-P1-2 (delta placement A-1, HYPOTHESIS) — which actor Studio records for the
 * register-carry finding the OC rehome route writes (P-8).
 *
 * The OC route's `finding` port (`handlers/project.ts` `studioFinding`) talks to the built-in DATUM Studio only: its MCP
 * entry is `DatumStudioMcp.entry(launcher)` with `environment: { STUDIO_AGENT_ID: "swarm" }`
 * (`OC/src/mcp/datum-studio.ts:31,152`); the launcher exports it and the bridge sends it as `X-Studio-Agent`
 * (`DT/scripts/datum-studio-launcher.sh:80-82`, `DT/scripts/datum-studio-bridge.ts:168,431`); the host session's
 * `agentId` is that header (`DS/src/mcp-host/http-server.ts:255`). The port sends no `_meta` and no `session`, and the
 * bridge sends no caller-session header, so the call carries no session link and is not attested.
 *
 * This test replays exactly the two calls of the port (`studio_mission_get {include: ["rows"]}`, then
 * `studio_mission_record_finding` with the P-8 fields) through the host tool table with that session, and reads the
 * mission event back. A second session with another agent id shows the actor follows the session's agent id and is not
 * merely the store default (which is also "swarm", `mission-store.ts:225`).
 *
 * bun only. Fixtures live in the OS temp folder only.
 * Run: bun test test/rel137-g-12c/carry-finding-actor.test.ts
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"

const BASE = realpathSync(mkdtempSync(path.join(tmpdir(), "rel137-g12c-actor-")))
const ROOT = path.join(BASE, "root")
const PROJ = path.join(ROOT, "Lumen")
mkdirSync(PROJ, { recursive: true })
const M = "2026-11-24_g12c-actor"
const GROUP = "Lumen"
const JOURNAL = "rh_0123456789abcdef"

const store = new SqliteStudioStore()
await store.open(path.join(BASE, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
  rmSync(BASE, { recursive: true, force: true })
})
const table = new Map<string, HostToolExtension>(missionTools(store as never, { log: () => {} } as never).map((e) => [e.name, e]))

/** The OC server's own client as the host sees it: agent id from X-Studio-Agent, no caller session, not attested. */
const ocRoute: HostToolSession = { sessionId: "mcp-oc-route", agentId: "swarm", fileRoot: ROOT }

type S = Record<string, any>
async function call(name: string, args: Record<string, unknown>, session: HostToolSession): Promise<S & { _isError: boolean }> {
  const r: CallToolResult = await table.get(name)!.call(args, session)
  return { ...(r.structuredContent as S), _isError: r.isError === true }
}

const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
await store.transaction(async (t) => {
  store.missions.create(t, { id: M, title: "G-12c actor", type: "feature-release", owner: "master-controller", project: { dir: PROJ }, rows: [row("2"), row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-24", text: "approve the plan" }] } as never, { attested: true })
  store.missions.approve(t, M, "U1")
})

/** The port's two calls (handlers/project.ts studioFinding + firstRow), verbatim in shape. */
async function portFinding(session: HostToolSession, id: string, reason: string, words: string) {
  const got = await call("studio_mission_get", { mission: M, include: ["rows"] }, session)
  expect(got._isError).toBe(false)
  const first = got.mission.rows[0].id as string
  return call(
    "studio_mission_record_finding",
    {
      mission: M,
      finding: {
        id,
        severity: "medium",
        title: `Register proyek tidak ikut dipindah ke grup ${GROUP}: ${words}. Misi ini kini memakai docs/00_register milik grup; register asal tetap di folder asal.`,
        sourceRow: first,
        ownerRow: first,
        status: "open",
        evidence: `rehome journal ${JOURNAL}, reason ${reason}`,
      },
    },
    session,
  )
}

async function eventOf(finding: string): Promise<S> {
  const got = await call("studio_mission_get", { mission: M, include: ["events"] }, ocRoute)
  const events = (got.events ?? got.mission?.events ?? []) as S[]
  if (events.length === 0) console.log(JSON.stringify(got).slice(0, 600))
  const hit = events.filter((e) => e.verb === "finding" && JSON.stringify(e.detail ?? {}).includes(finding))
  expect(hit.length).toBe(1)
  return hit[0]!
}

describe("G-12c ISSUE G-P1-2: the actor of the carry finding", () => {
  test("the route's finding is recorded with actor swarm, no session link, on the mission's first row in plan order", async () => {
    const id = `rehome-register-${JOURNAL}`
    const r = await portFinding(ocRoute, id, "target_exists", "grup sudah punya register sendiri")
    expect(r._isError).toBe(false)
    const finding = store.missions.get(M)!.mission.findings!.find((f: { id: string }) => f.id === id) as S
    expect(finding).toMatchObject({ id, severity: "medium", status: "open", sourceRow: "2", ownerRow: "2" })
    const ev = await eventOf(id)
    console.log(`G-12c actor event: ${JSON.stringify({ actor: ev.actor, verb: ev.verb, row: ev.row ?? ev.row_id, to: ev.to ?? ev.to_status })}`)
    expect(ev.actor).toBe("swarm")
    expect(store.missions.get(M)!.mission.sessions ?? []).toEqual([])
  })

  test("the actor follows the session's agent id (not only the store default): another agent id is recorded as such", async () => {
    const id = "rehome-register-contrast"
    const r = await portFinding({ ...ocRoute, sessionId: "mcp-other", agentId: "claude" }, id, "link", "register asal berisi tautan")
    expect(r._isError).toBe(false)
    expect((await eventOf(id)).actor).toBe("claude")
  })
})
