// Swarm 1.3.5 CS-7a: fixture harness for the ported prose rules (spec 03_comm_spec §4.7).
// A derived fixture is markdown whose first line is `<!-- expect: <Studio ids> | mode=doc|chat lang=ID|EN -->`.
// It becomes a minimal normalised snapshot with the text model of spec §4.5: blank lines separate paragraphs,
// `#` lines are headings (not prose), `-`, `*`, `1.` lines are list items, `>` lines are quotes (skipped), fenced
// code is skipped, pipe tables become one table block (its text is read only by number rules, C-33).
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { lintLanguage } from "../../vendor/src/lib/studio/engine/lint/language"

export const FIXTURE_ROOT = path.join(import.meta.dir, "fixtures")

export interface Fixture {
  file: string
  expect: string[]
  mode: "doc" | "chat"
  lang: "ID" | "EN"
  body: string
}

export function readFixture(file: string): Fixture {
  const raw = readFileSync(path.join(FIXTURE_ROOT, file), "utf8")
  const nl = raw.indexOf("\n")
  const head = raw.slice(0, nl)
  const m = /^<!-- expect:([^|]*)\| mode=(doc|chat) lang=(ID|EN) -->$/.exec(head)
  if (!m) throw new Error(`${file}: bad header ${head}`)
  return { file, expect: m[1].trim().split(/\s+/).filter(Boolean), mode: m[2] as "doc" | "chat", lang: m[3] as "ID" | "EN", body: raw.slice(nl + 1) }
}

export function listFixtures(): string[] {
  const out: string[] = []
  for (const lang of ["id", "en"]) {
    for (const side of ["good", "bad"]) {
      const dir = path.join(FIXTURE_ROOT, lang, side)
      let names: string[] = []
      try {
        names = readdirSync(dir)
      } catch {
        continue
      }
      for (const n of names.filter((x) => x.endsWith(".md")).sort()) out.push(`${lang}/${side}/${n}`)
    }
  }
  return out
}

type Block = { blockId: string; address: string; type: string; content: unknown; textPlain: string }

const LIST_RE = /^\s*(?:[-*•]|\d{1,3}[.)])\s+(.*)$/
const TABLE_RE = /^\s*\|.*\|\s*$/

export function markdownSnapshot(body: string, lang: "ID" | "EN"): unknown {
  const text = body.replace(/<!--[\s\S]*?-->/g, "")
  const blocks: Block[] = []
  let para: string[] = []
  let list: string[] = []
  let table: string[] = []
  let fenced = false
  const push = (type: string, content: unknown, textPlain: string) => {
    const n = blocks.length + 1
    blocks.push({ blockId: `b${n}`, address: `1.0.${n}`, type, content, textPlain })
  }
  const flush = () => {
    if (para.length) {
      const t = para.join(" ").trim()
      if (t) push("paragraph", { text: t }, t)
    }
    if (list.length) push("list", { style: "bullet", items: list.map((t) => ({ text: t })) }, list.join("\n"))
    if (table.length) {
      const rows = table.filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).join("\t"))
      push("table", { rows: [] }, rows.join("\n"))
    }
    para = []
    list = []
    table = []
  }
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      flush()
      fenced = !fenced
      continue
    }
    if (fenced) continue
    if (line.trim() === "") {
      flush()
      continue
    }
    if (/^\s*#{1,6}\s/.test(line)) {
      flush()
      push("heading", { text: line.replace(/^\s*#+\s*/, "") }, line)
      continue
    }
    if (/^\s*>/.test(line)) {
      flush()
      continue
    }
    if (TABLE_RE.test(line)) {
      if (para.length || list.length) flush()
      table.push(line)
      continue
    }
    const li = LIST_RE.exec(line)
    if (li) {
      if (para.length || table.length) flush()
      list.push(li[1])
      continue
    }
    if (list.length || table.length) flush()
    para.push(line.trim())
  }
  flush()
  return { doc: { meta: { language: lang } }, blocks }
}

/** Lint a fixture with the document lint (lintLanguage) and the template defaults. */
export function lintFixture(f: Fixture) {
  return lintLanguage(markdownSnapshot(f.body, f.lang) as never, {})
}
