// Swarm 1.3.5 CS-8a (spec 03_comm_spec §1.8 AC-COM-6): every rewrite ("Tulisan ulang") of the gsp-document-prose skill,
// section 6, gives 0 findings from the studio_text_check handler: doc mode for the document examples (ID 6.1-6.6, EN 6.8),
// chat mode for the chat pair (6.7). The blocks are read from the shipped skill file, so an edit to an example is
// checked again. The old texts ("Naskah lama") are run too and must report something, except where the spec leaves the
// fault to a rule that is not ported (listed in UNPORTED_OLD with the reason). The tool is called in process; no port,
// no store.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { textCheckExtension } from "../../src/mcp-host/text-check"

const SESSION = { sessionId: "s1", agentId: "claude", fileRoot: os.tmpdir() } as never
const SKILL = path.join(import.meta.dir, "../../../opencode/src/skill/gsp-document-prose.md")

interface Block {
  section: string
  kind: "old" | "rewrite"
  language: "ID" | "EN"
  mode: "doc" | "chat"
  text: string
}

// Old texts whose faults are left to rules deferred to 1.3.6 (spec 4.9) or to the reader's judgement.
const UNPORTED_OLD: Record<string, string> = {
  "6.4#2": "internal codes like CALC-UAS-BAT-01 and rev2/M2+M3 are outside C-30 (no extension, no snake_case) and C-37",
}

function blocks(): Block[] {
  const md = readFileSync(SKILL, "utf8")
  const sec6 = md.slice(md.indexOf("\n## 6."), md.indexOf("\n## 7."))
  const out: Block[] = []
  for (const sub of sec6.split(/^### /m).slice(1)) {
    const section = sub.slice(0, 3)
    const language = section === "6.8" ? "EN" : "ID"
    const mode = section === "6.7" ? "chat" : "doc"
    let kind: Block["kind"] | undefined
    let quote: string[] = []
    let row = 0
    const flush = () => {
      if (quote.length && kind) out.push({ section, kind, language, mode, text: quote.join(" ") })
      quote = []
    }
    for (const line of sub.split("\n")) {
      if (line.startsWith("Naskah lama:")) kind = "old"
      if (line.startsWith("Tulisan ulang:")) kind = "rewrite"
      if (line.startsWith("> ")) {
        quote.push(line.slice(2))
        continue
      }
      flush()
      // Two-column tables "| Naskah lama | Tulisan ulang |": each body row is one old and one rewrite.
      const m = /^\| (.+?) \| (.+?) \|$/.exec(line)
      if (m && m[1] !== "Naskah lama" && !/^-+$/.test(m[1].replace(/\|/g, "").trim())) {
        row++
        out.push({ section: `${section}#${row}`, kind: "old", language, mode, text: m[1] })
        out.push({ section: `${section}#${row}`, kind: "rewrite", language, mode, text: m[2] })
      }
    }
    flush()
  }
  return out
}

const call = async (b: Block) => {
  const logs: unknown[] = []
  const r = await textCheckExtension({ log: (...a: unknown[]) => void logs.push(a) }).call({ text: b.text, language: b.language, mode: b.mode }, SESSION)
  const sc = r.structuredContent as { ok: boolean; findings: Array<{ rule: string; start: number; end: number; message: string }>; findingsTotal: number }
  expect(sc.ok).toBe(true)
  expect(logs.length).toBe(1)
  return sc
}

describe("AC-COM-6 the skill's own examples through studio_text_check", () => {
  const all = blocks()
  test("the section 6 examples are found: 6.1-6.8, 8 quoted rewrites and 4 table rows", () => {
    const rewrites = all.filter((b) => b.kind === "rewrite")
    expect(rewrites.map((b) => b.section)).toEqual(["6.1", "6.2", "6.3", "6.4#1", "6.4#2", "6.5", "6.6#1", "6.6#2", "6.7", "6.8"])
    expect(rewrites.find((b) => b.section === "6.7")!.mode).toBe("chat")
    expect(rewrites.find((b) => b.section === "6.8")!.language).toBe("EN")
  })

  test("every rewrite gives 0 findings (doc mode for documents, chat mode for 6.7)", async () => {
    const hits: string[] = []
    for (const b of all.filter((x) => x.kind === "rewrite")) {
      const sc = await call(b)
      for (const f of sc.findings) hits.push(`${b.section} ${b.language}/${b.mode} ${f.rule} "${b.text.slice(f.start, f.end)}"`)
      // The headings of 6.4 are document headings: also clean when given as a `#` line.
      if (b.section.startsWith("6.4")) {
        const h = await call({ ...b, text: `# ${b.text}` })
        for (const f of h.findings) hits.push(`${b.section} heading ${f.rule}`)
      }
    }
    expect(hits).toEqual([])
  })

  test("every old text reports at least one finding, except the listed unported cases", async () => {
    const silent: string[] = []
    const counts: string[] = []
    for (const b of all.filter((x) => x.kind === "old")) {
      const sc = await call(b)
      counts.push(`${b.section}:${sc.findingsTotal}`)
      if (sc.findingsTotal === 0 && !UNPORTED_OLD[b.section]) silent.push(b.section)
    }
    console.log(`cs8a AC-COM-6 old-text findings per example: ${counts.join(" ")}`)
    expect(silent).toEqual([])
  })

  test("a brief report in the section 3 form (result sentence, Diubah:/Changed:, Tidak dilakukan:/Not done:) is clean in both modes", async () => {
    const reports: Array<[string, "ID" | "EN"]> = [
      ["Bab 2 sudah memuat angka kapasitas yang baru.\n\nDiubah:\n- Tabel 2.1 memakai kapasitas 62 TB.\n- Paragraf kedua menyebut masa simpan 30 hari.\n\nTidak dilakukan:\n- Lampiran B belum diperbarui karena datanya belum ada.", "ID"],
      ["Chapter 2 now carries the new storage figures.\n\nChanged:\n- Table 2.1 uses 62 TB.\n- The second paragraph states 30 days of retention.\n\nNot done:\n- Appendix B is not updated because its data is missing.", "EN"],
    ]
    for (const [text, language] of reports) {
      for (const mode of ["doc", "chat"] as const) {
        const sc = await call({ section: "3", kind: "rewrite", language, mode, text })
        expect([language, mode, sc.findings]).toEqual([language, mode, []])
      }
    }
  })
})
