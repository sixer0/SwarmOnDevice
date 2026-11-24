// 1.3.7 row G-12c test fixture: a stdio MCP server in place of the datum-studio bridge + host, backed by the REAL
// DATUM Studio mission tools (`DS/src/mcp-host/mission/mission-tools.ts`) on a scratch store (G12C_STORE).
//
// What is real: the mission tools, their schemas, `writeOptions`/`actorOf` and the mission store, so the finding and the
// actor Studio records are the ones a live host records. What stands in: the transport. A live host builds the session
// from the bridge's headers (`DS/src/mcp-host/http-server.ts:255`: agentId = X-Studio-Agent, which the bridge takes from
// STUDIO_AGENT_ID, `DT/scripts/datum-studio-bridge.ts:168,431`); here the session's agentId is STUDIO_AGENT_ID directly,
// with no caller session and no attestation (the bridge sends neither for the OC server's own client).
//
// Seeds G12C_MISSION (rows "2" then "1", so the first row in plan order is "2") on start. After every
// `studio_mission_record_finding` it appends one JSON line to G12C_OUT: the call's arguments, the session agent id, the
// result, and the mission's `finding` events read back through `studio_mission_get {include: ["events"]}`.
import fs from "node:fs"
import path from "node:path"
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js"

// The DATUM Studio sources are loaded at run time from a computed path, so the opencode typecheck does not follow them
// into the datum-studio package (its vendored kit resolves `@/` aliases only under its own tsconfig).
const DS = path.resolve(import.meta.dir, "../../../../datum-studio/src")
type Tool = {
  name: string
  description: string
  inputSchema: unknown
  call(args: Record<string, unknown>, session: unknown): Promise<{ structuredContent?: unknown; isError?: boolean }>
}
type Store = {
  open(dir: string, options: Record<string, unknown>): Promise<void>
  close(): Promise<void>
  transaction<T>(fn: (t: unknown) => Promise<T>): Promise<T>
  missions: {
    get(id: string): unknown
    create(t: unknown, input: unknown, options: unknown): void
    approve(t: unknown, id: string, decision: string): void
  }
}
const { missionTools } = (await import(path.join(DS, "mcp-host/mission/mission-tools.ts"))) as {
  missionTools(store: unknown, options: unknown): Tool[]
}
const { SqliteStudioStore } = (await import(path.join(DS, "store/index.ts"))) as { SqliteStudioStore: new () => Store }

const need = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required`)
  return value
}
const storeDir = need("G12C_STORE")
const mission = need("G12C_MISSION")
const project = need("G12C_PROJECT")
const out = need("G12C_OUT")
const agentId = need("STUDIO_AGENT_ID")

const store = new SqliteStudioStore()
await store.open(storeDir, { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
const row = (id: string) => ({
  id,
  phase: "implementation",
  kind: "implementation",
  title: `Row ${id}`,
  agent: "coder-execution",
  model: { tier: "thinker" },
  deps: [],
  size: "S",
  status: "pending",
  output: `implementation/${id}.md`,
  verification: "tests pass",
})
if (!store.missions.get(mission)) {
  await store.transaction(async (t) => {
    store.missions.create(
      t,
      {
        id: mission,
        title: "G-12c carry",
        type: "feature-release",
        owner: "master-controller",
        project: { dir: project },
        rows: [row("2"), row("1")],
        decisions: [{ id: "U1", by: "user", date: "2026-11-24", text: "approve the plan" }],
      } as never,
      { attested: true },
    )
    store.missions.approve(t, mission, "U1")
  })
}

const tools = missionTools(store as never, { log: () => {} } as never)
const table = new Map(tools.map((tool) => [tool.name, tool]))
const session = { sessionId: "mcp-g12c-stub", agentId, fileRoot: path.dirname(project) }

const server = new Server({ name: "g12c-studio-stub", version: "1.0.0" }, { capabilities: { tools: {} } })
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema as never })),
}))
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const tool = table.get(request.params.name)
  if (!tool) return { content: [{ type: "text", text: "unknown tool" }], isError: true }
  const args = (request.params.arguments ?? {}) as Record<string, unknown>
  const result = await tool.call(args, session)
  if (request.params.name === "studio_mission_record_finding") {
    const got = await table.get("studio_mission_get")!.call({ mission, include: ["events"] }, session)
    const content = (got.structuredContent ?? {}) as { events?: Array<Record<string, unknown>> }
    const events = (content.events ?? []).filter((event) => event.verb === "finding")
    fs.appendFileSync(out, JSON.stringify({ args, agentId, result: result.structuredContent, isError: result.isError === true, events }) + "\n")
  }
  return result as never
})

const quit = () => {
  void store.close().finally(() => process.exit(0))
}
process.stdin.on("end", quit)
process.stdin.on("close", quit)
await server.connect(new StdioServerTransport())
