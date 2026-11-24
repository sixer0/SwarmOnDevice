import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

// 1.3.7 G-V5E (review G4-10). The export guard counted a reader by bare identifier name, so a property name that only
// happens to share an export's name (an interface property, an object key, `x.name`, a class member) made the export
// look production-read. That forced lease.ts to quote its wire key `"lastSeen"` so that `tool/file-seen.ts lastSeen`
// kept its baseline entry. Since G-V5E an identifier in a property-name position is no reader, except a member read
// through a module binding (`ns.A` after `import * as ns`, after `export * as Ns` + `import { Ns }`, an alias of such a
// local) and the property accesses of a file that keeps name matching. A shorthand property `{ A }` reads the value
// A and stays a reader. A module local used whole (`Object.values(ns)`) reads every export of its file. Storybook
// story exports and the VS Code entry points are framework entries. Run from this folder:
// `bun test ./rel137-g4-10-property-readers.test.ts`.

const repo = path.resolve(import.meta.dir, "../..")
const guard = () => import("./check-exports")
type Result = ReturnType<Awaited<ReturnType<typeof guard>>["checkExports"]>

// The probe export goes into a temp copy of the guard script (a tracked production file); readers go into a temp copy
// of another production script, which imports the guard as `./check-exports`. The working tree is never edited.
const word = "g410Probe"
const host = "script/swarm/check-exports.ts"
const reader = "script/swarm/check-i18n.ts"
const read = (file: string) => readFileSync(path.join(repo, file), "utf8")

async function runWith(readers: readonly [string, string][], probe = `export const ${word} = 1`): Promise<Result> {
  const g = await guard()
  const dir = mkdtempSync(path.join(os.tmpdir(), "g410-"))
  const files = [host, ...readers.map(([f]) => f)]
  const before = files.map(read)
  try {
    const replace: Record<string, string> = { [host]: path.join(dir, "0.ts") }
    writeFileSync(replace[host]!, `${before[0]}\n${probe}\n`)
    readers.forEach(([file, suffix], i) => {
      replace[file] = path.join(dir, `${i + 1}${path.basename(file)}`)
      writeFileSync(replace[file], `${before[i + 1]}\n${suffix}\n`)
    })
    return g.checkExports({ repo, baseline: g.loadBaseline(repo), replace })
  } finally {
    rmSync(dir, { recursive: true, force: true })
    expect(files.map(read)).toEqual(before)
  }
}
const unexplained = (r: Result, file = host, name = word) => r.unexplained.some((u) => u.file === file && u.name === name)

describe("G4-10: a property name is not a reader", () => {
  // The word is unique to this test: without a reader the probe is unexplained.
  test("control: no reader at all -> unexplained", async () => {
    expect(read(reader)).not.toContain(word)
    expect(unexplained(await runWith([]))).toBe(true)
  }, 120_000)

  const notReaders: readonly [string, string][] = [
    ["interface property signature", `export interface G410Shape {\n  ${word}: string\n}`],
    ["type-literal method signature", `export type G410Fn = { ${word}(): void }`],
    ["object-literal key", `export const g410Obj = { ${word}: 1 }`],
    ["object-literal method", `export const g410Obj = { ${word}() {} }`],
    ["property access on a local", `const g410Local = { a: 1 } as Record<string, number>\nexport const g410Read = g410Local.${word}`],
    ["class member", `export class G410Class {\n  ${word} = 1\n  get g410Get() { return 0 }\n}`],
    ["class method", `export class G410Class {\n  ${word}() {}\n}`],
    ["qualified type name on a local value", `declare const g410Local: Record<string, number>\nexport type G410T = typeof g410Local.${word}`],
  ]
  for (const [label, suffix] of notReaders)
    test(`${label}: not a reader -> the probe stays unexplained`, async () => {
      expect(unexplained(await runWith([[reader, suffix]]))).toBe(true)
    }, 120_000)
})

describe("G4-10: what still reads", () => {
  const readers: readonly [string, string][] = [
    ["shorthand property { A } (a value read)", `export const g410Obj = { ${word} }`],
    ["plain identifier", `export const g410Read = ${word}`],
    ["ns.A after import * as ns", `import * as g410Ns from "./check-exports"\nexport const g410Read = g410Ns.${word}`],
    ["type ns.A after import * as ns", `import type * as g410Ns from "./check-exports"\nexport type G410Read = typeof g410Ns.${word}`],
    ["export * as Ns + import { Ns } + Ns.A", `export * as G410Self from "./check-exports"\nimport { G410Self } from "./check-i18n"\nexport const g410Read = G410Self.${word}`],
    ["alias const E = ns; E.A", `import * as g410Ns from "./check-exports"\nconst g410E = g410Ns\nexport const g410Read = g410E.${word}`],
    ["whole read Object.values(ns)", `import * as g410Ns from "./check-exports"\nexport const g410All = Object.values(g410Ns)`],
    ["whole read typeof ns", `import type * as g410Ns from "./check-exports"\nexport type G410All = keyof typeof g410Ns`],
    ["file keeping name matching: property access", `export const g410Lazy = () => import("./check-exports").then((m) => (m as Record<string, unknown>).${word})`],
  ]
  for (const [label, suffix] of readers)
    test(`${label}: a reader -> the probe is not unexplained`, async () => {
      expect(unexplained(await runWith([[reader, suffix]]))).toBe(false)
    }, 120_000)

  test("a property-name reader in a test file does not make the probe a test-only export either", async () => {
    const r = await runWith([["script/swarm/sign-checksums.test.ts", `export const g410Obj = { ${word}: 1 }`]])
    const row = r.unexplained.find((u) => u.file === host && u.name === word)
    expect(row?.testReaders ?? -1).toBe(0)
  }, 120_000)
})

describe("G4-10: framework entries and the tree", () => {
  test("a new export in a Storybook story file is a framework entry, not unexplained", async () => {
    const story = "packages/ui/src/v2/components/tooltip-v2.stories.tsx"
    const g = await guard()
    const dir = mkdtempSync(path.join(os.tmpdir(), "g410s-"))
    const before = read(story)
    try {
      const copy = path.join(dir, "s.tsx")
      writeFileSync(copy, `${before}\nexport const G410Story = {}\n`)
      const r = g.checkExports({ repo, baseline: g.loadBaseline(repo), replace: { [story]: copy } })
      expect(unexplained(r, story, "G410Story")).toBe(false)
      expect(r.explainedByFramework).toBeGreaterThan(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
      expect(read(story)).toBe(before)
    }
  }, 120_000)

  test("lease.ts keeps a plain `lastSeen` key and file-seen.ts lastSeen stays held by the baseline", async () => {
    const lease = read("packages/datum-studio/src/store/mission/lease.ts")
    expect(lease).toMatch(/^\s*lastSeen: string$/m)
    expect(lease).not.toContain('"lastSeen"')
    const g = await guard()
    const baseline = g.loadBaseline(repo)
    expect(baseline.some((b) => b.file === "packages/opencode/src/tool/file-seen.ts" && b.name === "lastSeen")).toBe(true)
    const r = g.checkExports({ repo, baseline })
    expect(r.unexplained).toEqual([])
    expect(r.stale).toEqual([])
    expect(r.explainedByBaseline).toBe(baseline.length)
  }, 120_000)
})
