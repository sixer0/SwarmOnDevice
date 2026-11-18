// Swarm 1.3.5 CS-7c (spec 03_comm_spec §4.3, §4.5, §4.8; register §13.1): the host tool studio_text_check.
// AC-TXT-1 (extension shape; the 44-tool list is pinned in the 8 host-count test files), AC-TXT-2 (rule sets per mode
// and language, offsets), AC-TXT-3 (refusals, cap), AC-TXT-4 (no content in logs), AC-TXT-5 (chat recall and
// precision on the derived fixtures). No port is bound: the extension is called in process.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { checkText, TEXT_CHECK_FINDINGS_MAX, TEXT_CHECK_MAX_BYTES, TEXT_CHECK_TOOL, textCheckExtension } from "../../src/mcp-host/text-check"
import { listFixtures, readFixture } from "./fixture-doc"

type Lines = Array<{ level: string; source: string; message: string; context?: Record<string, unknown> }>
const SESSION = { sessionId: "s1", agentId: "claude", fileRoot: os.tmpdir() } as never
const sc = (r: { structuredContent?: unknown }) => r.structuredContent as Record<string, any>
const DESCRIPTION =
  "Check a free text, such as a chat reply, a brief report or a paragraph, against Studio's prose rules for Indonesian or English. Read only; nothing is stored. Give text, language ID or EN, and mode doc or chat. Returns findings with the rule id, the place in the text and a message. A finding is advice, never a gate."

describe("AC-TXT-1 the tool", () => {
  test("name, toolset documents, read-only hints, the shipped description (<= 450 characters), bare closed schema", () => {
    const ext = textCheckExtension()
    expect([ext.name, ext.toolsets, ext.annotations?.readOnlyHint, ext.annotations?.openWorldHint, ext.wraps]).toEqual([TEXT_CHECK_TOOL, ["documents"], true, false, undefined])
    expect(TEXT_CHECK_TOOL).toBe("studio_text_check")
    expect(ext.description).toBe(DESCRIPTION)
    expect(ext.description.length).toBeLessThanOrEqual(450)
    expect(ext.inputSchema).toEqual({ type: "object", properties: { text: { type: "string" }, language: { type: "string" }, mode: { type: "string" } }, required: ["text", "language", "mode"], additionalProperties: false })
    expect([TEXT_CHECK_MAX_BYTES, TEXT_CHECK_FINDINGS_MAX]).toEqual([65_536, 200])
    const entry = { name: ext.name, title: ext.title, description: ext.description, inputSchema: ext.inputSchema, annotations: ext.annotations }
    console.log(`cs7c studio_text_check tools/list entry: ${Buffer.byteLength(JSON.stringify(entry))} B (+1 separator)`)
  })
})

describe("AC-TXT-2 modes, languages, offsets", () => {
  const DOC_ID = ["C-30", "C-A4", "C-16.6", "C-33", "C-38", "DATUM-03", "C-26b", "C-26c", "C-31", "C-35", "C-36", "C-37", "C-SG-L2-09", "C-SG-L2-04", "C-20", "C-34"]
  const CHAT = ["C-30", "C-A4", "C-16.6", "C-33", "C-CHAT-01", "C-CHAT-02", "C-CHAT-03", "C-CHAT-04", "C-CHAT-05", "C-CHAT-06", "C-35"]
  test("doc x ID/EN and chat x ID/EN run the rule sets of spec 4.5 and 4.3; C-20 and C-34 are NOT_RUN for EN", () => {
    expect(checkText("Laporan ini selesai.", "ID", "doc").rulesRun).toEqual(DOC_ID)
    const en = checkText("This report is done.", "EN", "doc")
    expect(en.rulesRun).toEqual(DOC_ID.filter((r) => r !== "C-20" && r !== "C-34"))
    expect(en.rulesNotRun.map((r) => r.rule)).toEqual(["C-20", "C-34"])
    for (const lang of ["ID", "EN"] as const) {
      const r = checkText("Ok.", lang, "chat")
      expect([lang, r.rulesRun, r.rulesNotRun]).toEqual([lang, CHAT, []])
      expect(r.rulesRun).not.toContain("C-38")
      expect(r.rulesRun).not.toContain("C-36")
    }
  })

  test("offsets point at the matched text, with lines counted from 1", () => {
    const text = "# Ringkasan\n\nHal ini terjadi karena analisa resiko yg belum selesai di calc_storage.py:12.\n\nAnggaran Rp 5.000 dan Rp6.000 sudah disetujui; kapasitasnya komprehensif."
    const r = checkText(text, "ID", "doc")
    const at = (rule: string) => r.findings.filter((f) => f.rule === rule).map((f) => text.slice(f.start, f.end))
    expect(at("C-30")).toEqual(["calc_storage.py:12"])
    expect(at("C-A4")).toEqual(expect.arrayContaining(["Hal ini", "analisa", "resiko", "yg"]))
    expect(at("C-16.6")).toContain("komprehensif")
    expect(at("C-33").length).toBeGreaterThanOrEqual(2)
    for (const f of r.findings) {
      expect(f.end).toBeGreaterThan(f.start)
      expect(f.line).toBe(text.slice(0, f.start).split("\n").length)
    }
    expect(r.findings.find((f) => f.rule === "C-30")!.line).toBe(3)
    expect(r.counts).toEqual({ words: 22, sentences: 2, paragraphs: 2 })
  })

  test("a scanner finding about a block points at that block; doc-only rules stay out of chat", () => {
    const list = "Langkah kerja:\n\n- satu\n- dua\n- tiga\n- empat\n- lima"
    const r = checkText(list, "ID", "doc")
    const l = r.findings.find((f) => f.rule === "C-SG-L2-04")!
    expect([l.line, list.slice(l.start, l.end).startsWith("- satu")]).toEqual([3, true])
    expect(checkText(list, "ID", "chat").findings.filter((f) => f.rule === "C-SG-L2-04")).toEqual([])
  })

  test("fenced code, quotes and headings are not prose; tables count for C-33 only", () => {
    const text = "Teks biasa.\n\n```\nlihat calc_storage.py dan analisa\n```\n\n> kutipan analisa\n\n| Nilai | Harga |\n|---|---|\n| a | Rp 5.000 |\n| b | Rp6.000 |"
    const r = checkText(text, "ID", "doc")
    expect(r.findings.filter((f) => f.rule === "C-30" || f.rule === "C-A4")).toEqual([])
    expect(r.findings.filter((f) => f.rule === "C-33").map((f) => text.slice(f.start, f.end))).toEqual(["Rp 5", "Rp6"].map((x) => expect.stringContaining(x)) as never)
  })
})

describe("AC-TXT-3 refusals and the findings cap", () => {
  const call = (args: Record<string, unknown>) => textCheckExtension({ log: () => undefined }).call(args, SESSION)
  test("missing or empty text, a bad language, a bad mode, an unknown argument: INVALID_ARGUMENT", async () => {
    for (const args of [{ language: "ID", mode: "doc" }, { text: "", language: "ID", mode: "doc" }, { text: "  \n", language: "ID", mode: "doc" }, { text: "x", language: "id", mode: "doc" }, { text: "x", mode: "doc" }, { text: "x", language: "EN", mode: "email" }, { text: "x", language: "EN", mode: "doc", extra: 1 }]) {
      const r = await call(args)
      expect([JSON.stringify(args), r.isError, sc(r).ok, sc(r).code, sc(r).error.code]).toEqual([JSON.stringify(args), true, false, "INVALID_ARGUMENT", "INVALID_ARGUMENT"])
      expect(typeof sc(r).error.correlationId).toBe("string")
    }
  })
  test("65 536 B passes, 65 537 B is PAYLOAD_TOO_LARGE with the size named (bytes, not characters)", async () => {
    const ok = await call({ text: "a ".repeat(32_768), language: "EN", mode: "doc" })
    expect(ok.isError).toBeUndefined()
    const big = await call({ text: "a ".repeat(32_768) + "b", language: "EN", mode: "doc" })
    expect([sc(big).code, sc(big).error.details.bytes, sc(big).error.details.maxBytes]).toEqual(["PAYLOAD_TOO_LARGE", 65_537, 65_536])
    const multi = await call({ text: "é".repeat(32_769), language: "ID", mode: "doc" })
    expect(sc(multi).code).toBe("PAYLOAD_TOO_LARGE")
  })
  test("over 200 findings: truncated true, findings 200, findingsTotal and perRule count them all", async () => {
    const r = await call({ text: "Siap ✅ ".repeat(300), language: "ID", mode: "chat" })
    const s = sc(r)
    expect([s.findings.length, s.truncated, s.findingsTotal > 200, s.perRule["C-CHAT-06"] >= 300]).toEqual([200, true, true, true])
    const small = sc(await call({ text: "Siap ✅.", language: "ID", mode: "chat" }))
    expect(small.truncated).toBe(false)
  })
  test("the reply carries the findings inside the untrusted-data block, the head line outside it", async () => {
    const r = await call({ text: "Certainly! The figure is 62 TB.", language: "EN", mode: "chat" })
    const t = (r.content as Array<{ text: string }>)[0].text
    expect(t.split("\n")[0]).toContain("studio_text_check: mode chat, language EN")
    expect(t).toContain("<data-tak-tepercaya")
    expect(t.indexOf("C-CHAT-01 line 1")).toBeGreaterThan(t.indexOf("<data-tak-tepercaya"))
    expect(sc(r).untrusted).toBe(true)
  })
})

describe("AC-TXT-4 no content in logs", () => {
  const MARK = "zqxmarker7731"
  const text = `Tentu! Lihat ${MARK}_file.py dan analisa ${MARK} yang komprehensif; selesai — ya — tidak.`
  test("injected sink: one line per call, only counts and closed tokens, never the marker or a message", async () => {
    const lines: Lines = []
    const ext = textCheckExtension({ log: (level, source, message, context) => lines.push({ level, source, message, ...(context ? { context } : {}) }) })
    const r = await ext.call({ text, language: "ID", mode: "chat" }, SESSION)
    expect(sc(r).findingsTotal).toBeGreaterThan(3)
    await ext.call({ text: text.repeat(3000), language: "ID", mode: "chat" }, SESSION)
    await ext.call({ text, language: "XX", mode: "chat" }, SESSION)
    expect(lines.length).toBe(3)
    const dump = JSON.stringify(lines)
    expect(dump).not.toContain(MARK)
    for (const f of sc(r).findings as Array<{ message: string }>) expect(dump).not.toContain(f.message)
    expect(Object.keys(lines[0].context!).sort()).toEqual(["bytes", "correlationId", "durationMs", "findingsTotal", "language", "mode", "outcome", "perRule", "tool"])
    expect([lines[1].context!.outcome, lines[2].context!.outcome, lines[2].context!.language]).toEqual(["PAYLOAD_TOO_LARGE", "INVALID_ARGUMENT", null])
  })

  const WORK = mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "cs7c-log-"))
  afterAll(() => rmSync(WORK, { recursive: true, force: true }))
  test("default sink: the daily JSONL datum-studio-text-check gets the line, without the marker", async () => {
    const prev = process.env.STUDIO_WORKSPACE_ROOT
    process.env.STUDIO_WORKSPACE_ROOT = WORK
    const env = await import("../../vendor/src/lib/studio/contract/env")
    env.resetStudioEnvCache()
    try {
      await textCheckExtension().call({ text, language: "ID", mode: "chat" }, SESSION)
      const files: string[] = []
      const walk = (d: string) => {
        for (const n of readdirSync(d)) {
          const p = path.join(d, n)
          if (statSync(p).isDirectory()) walk(p)
          else files.push(p)
        }
      }
      for (let i = 0; i < 50 && files.length === 0; i++) {
        await Bun.sleep(20)
        walk(WORK)
      }
      const mine = files.filter((f) => path.basename(f).startsWith("datum-studio-text-check-"))
      expect(mine.length).toBe(1)
      const body = files.map((f) => readFileSync(f, "utf8")).join("\n")
      expect(body).toContain('"tool":"studio_text_check"')
      expect(body).not.toContain(MARK)
      expect(body).not.toContain("analisa")
    } finally {
      if (prev === undefined) delete process.env.STUDIO_WORKSPACE_ROOT
      else process.env.STUDIO_WORKSPACE_ROOT = prev
      env.resetStudioEnvCache()
    }
  })
})

describe("AC-TXT-5 chat recall and precision on the derived fixtures", () => {
  const chat = listFixtures().map(readFixture).filter((f) => f.mode === "chat")
  test("every C-CHAT id of a bad fixture's expect line is reported (ID B15-B17, EN B57-B66)", () => {
    const bad = chat.filter((f) => f.file.includes("/bad/"))
    expect(bad.map((f) => f.file.split("/").pop()!.slice(0, 3)).sort()).toEqual(["B15", "B16", "B17", "B57", "B58", "B59", "B60", "B61", "B62", "B63", "B64", "B65", "B66"])
    for (const f of bad) {
      const r = checkText(f.body, f.lang, "chat")
      const got = new Set(r.findings.map((x) => x.rule))
      for (const id of f.expect.filter((x) => x.startsWith("C-CHAT-"))) expect([f.file, id, got.has(id)]).toEqual([f.file, id, true])
    }
  })
  test("chat good fixtures (ID G06-G08, G10; EN G31-G38, G40, G43) give 0 C-CHAT findings", () => {
    const good = chat.filter((f) => f.file.includes("/good/"))
    expect(good.length).toBe(14)
    const hits = good.flatMap((f) => checkText(f.body, f.lang, "chat").findings.filter((x) => x.rule.startsWith("C-CHAT-")).map((x) => `${f.file} ${x.rule}`))
    expect(hits).toEqual([])
  })
  test("plain replies stay clean; the openers need their punctuation (\"Baik buruknya\", \"Well water\")", () => {
    for (const [t, lang] of [["Baik buruknya hasil uji akan terlihat Senin.", "ID"], ["Well water is not used on site.", "EN"], ["The array holds 62 TB for 30 days.", "EN"]] as const) {
      expect([t, checkText(t, lang, "chat").findings]).toEqual([t, []])
    }
  })
})

describe("AC-LNT-7 for the tool", () => {
  const SIZE = 64 * 1024
  const fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE)
  // "a. " repeated (a. a. a. ...) is included: C-35 and C-36 were quadratic on it (about 1.4 s each) until CS-9a made
  // them linear (C45); per-rule timings for C-35/C-36 are pinned in c35-c36-perf.test.ts.
  const inputs = ["a_", "/", "1234567890", ".,;:!?…-", ". ", "a", "a. ", "A. B. ", "Kata satu.\n", "- butir; satu — dua!\n", "**x:** ", "# Judul — x\n", "✅ ", "| 1.000 | 2,5 |\n", "Analisa resiko yg komprehensif Rp 5.000 dan 18 % — calc_x.py. "].map(fill)
  test("doc and chat, ID and EN: each 64 KiB adversarial text in under 1 s for the whole tool", () => {
    checkText("Pemanasan.", "ID", "doc")
    const slow: string[] = []
    let max = 0
    for (const [i, text] of inputs.entries()) {
      for (const lang of ["ID", "EN"] as const) {
        for (const mode of ["doc", "chat"] as const) {
          const t0 = performance.now()
          checkText(text, lang, mode)
          const ms = performance.now() - t0
          max = Math.max(max, ms)
          if (ms >= 1000) slow.push(`${i}/${lang}/${mode} ${ms.toFixed(0)} ms`)
        }
      }
    }
    console.log(`cs7c text check max ${max.toFixed(0)} ms over ${inputs.length * 4} runs`)
    expect(slow).toEqual([])
  }, 30_000)
})
