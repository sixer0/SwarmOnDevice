// Swarm 1.3.9 row 135 (CONSENT T3, A2.4): the status sentence for state "ask" says to ask in the reply, end the turn
// and record only typed words; the text equals the spec wording after the counts. Bun only (vendored MCP kit).
import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { dataHostExtension } from "../../src/mcp-host/data/extension.ts"
import { BACKFILL_TOOL } from "../../src/mcp-host/data/tool-schemas.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-t3-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))

const T3 =
  'tanyakan sekali kepada pengguna dalam balasan Anda, bukan dengan kotak pertanyaan, apakah semuanya dipindahkan, lalu akhiri giliran Anda; catat jawaban yang diketik pengguna dengan action "answer" dan quote berisi kata-katanya persis. Jangan menjawab atas nama pengguna.'

test("T3: ask sentence ends with the spec text, after the counts; old wording gone", async () => {
  const dir = path.join(BASE, "p")
  mkdirSync(path.join(dir, "docs"), { recursive: true })
  const rows = Array.from({ length: 20 }, (_, r) => `| ${r} | x${r} |`)
  writeFileSync(path.join(dir, "docs", "a.md"), ["| a | b |", "| --- | --- |", ...rows].join("\n") + "\n")
  const store = { missions: { get: () => null, recordFinding: () => undefined } }
  const exts = dataHostExtension(store as never, { host: {} as never, query: {} as never, log: () => undefined, release: "1.3.9-test" })
  const tool = exts.find((e) => e.name === BACKFILL_TOOL) as HostToolExtension
  const r = await tool.call({ action: "status" }, { sessionId: "s-1", agentId: "swarm", fileRoot: dir } as HostToolSession)
  const sc = r.structuredContent as Record<string, any>
  expect(sc.state).toBe("ask")
  expect(sc.sentence).toContain("belum ada di basis data proyek; " + T3)
  expect(sc.sentence).not.toContain("lalu catat jawabannya dengan")
})
