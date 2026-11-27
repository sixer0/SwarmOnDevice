// Swarm 1.3.5 CS-7a: fixture harness for the ported prose rules (spec 03_comm_spec §4.7).
// A derived fixture is markdown whose first line is `<!-- expect: <Studio ids> | mode=doc|chat lang=ID|EN -->`.
// It becomes a minimal normalised snapshot with the text model of spec §4.5, built by the parser studio_text_check
// ships (F-13, review N-5): blank lines separate paragraphs, `#` lines are headings (not prose), `-`, `*`, `1.` lines
// are list items, `>` lines are quotes (skipped), fenced code is skipped, pipe tables become one table block (its text
// is read only by number rules, C-33).
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { parse, snapshotOf } from "../../src/mcp-host/text-check"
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

/** The snapshot of the tool's own text model (`parse`, `snapshotOf` of studio_text_check), HTML comments removed first. */
export function markdownSnapshot(body: string, lang: "ID" | "EN"): unknown {
  const text = body.replace(/<!--[\s\S]*?-->/g, "")
  return snapshotOf(text, parse(text), lang)
}

/** Lint a fixture with the document lint (lintLanguage) and the template defaults. */
export function lintFixture(f: Fixture) {
  return lintLanguage(markdownSnapshot(f.body, f.lang) as never, {})
}
