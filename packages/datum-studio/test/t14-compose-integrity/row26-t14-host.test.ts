// @ts-nocheck row 26 (T-14): MCP tool results are free-form JSON.
// Swarm 1.3.5 row 26 (T-14, AC-T14-2): scenario E3 of research/02d_t14_repro.md, promoted from research/t14/
// t14_host_e2e.test.ts. The REAL host (startStudioHostServer on 127.0.0.1 port 0, MCP SDK client) over a temp store,
// via the shared harness test/diagram-persist/hna-host.ts (it needs the command sandbox off: it binds an ephemeral port).
// studio_write creates a datum-gsp document at its default tier TERBIT (cover, control sheet and signature filled by
// the client) with a paragraph and a chart; then the saved studio_edit input of the live finding
// (fixtures/input_studio_edit_1303.json, documentId in place of docKey and mission) appends a swimlane diagram whose
// labels no person has checked. At base the edit answers HTTP 500 (D-258); fixed, it is stored as a new revision.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { startHost, type Host } from "../diagram-persist/hna-host"

const INPUT = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "input_studio_edit_1303.json"), "utf8"))
const CHART = { type: "bar", categories: ["A", "B", "C"], series: [{ name: "Nilai", values: [3, 5, 2] }], caption: "Nilai per lokasi.", source: "Sumber sintetis.", unit: "MW", width: "full" }

let h: Host
beforeAll(async () => {
  h = await startHost("row26-t14")
}, 120_000)
afterAll(async () => {
  await h?.close()
})

test("E3: datum-gsp TERBIT with control sheet, the saved studio_edit adding an unchecked swimlane succeeds with a new revision", async () => {
  const w = await h.call("studio_write", {
    mission: "2026-11-18_row26-t14-e3",
    docKey: "row26-t14-e3",
    template: "datum-gsp",
    meta: { title: "Dokumen uji T14 gsp", author: "Uji", source: "Data uji fiktif." },
    sections: [
      { heading: "Pendahuluan", blocks: ["Pembuka."] },
      { heading: "Ringkasan hasil uji", blocks: ["Paragraf uji pertama tersimpan.", { chart: CHART }] },
    ],
  })
  expect(w.ok, w._text).not.toBe(false)
  const documentId = String(w.documentId)
  const before = await h.call("studio_document_get", { documentId })
  expect(before.ok, before._text).not.toBe(false)
  const edit = { ...INPUT, documentId }
  delete edit.docKey
  delete edit.mission
  const e = await h.call("studio_edit", edit)
  expect(e._isError, e._text).toBe(false)
  expect(e.ok, e._text).not.toBe(false)
  expect(String(e._text)).not.toContain("HTTP 500")
  const m = /rev (\d+) diperbarui/.exec(String(e._text))
  expect(m, e._text).not.toBeNull()
  const revNo = Number(m![1])
  const content = await h.content(documentId)
  const diagrams: unknown[] = []
  const walk = (x: unknown) => {
    if (Array.isArray(x)) x.forEach(walk)
    else if (x !== null && typeof x === "object") {
      if ((x as { type?: string }).type === "diagram") diagrams.push(x)
      else Object.values(x as object).forEach(walk)
    }
  }
  walk(content)
  expect(diagrams).toHaveLength(1)
  expect((diagrams[0] as { spec: { family: string } }).spec.family).toBe("swimlane")
  expect(revNo).toBeGreaterThan(1)
}, 180_000)
