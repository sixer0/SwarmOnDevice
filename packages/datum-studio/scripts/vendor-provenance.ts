/**
 * Swarm 1.3.7 row 123-A (SR-1 prevention): the in-repo generator and checker of `vendor/provenance.json`.
 *
 * Why: until 1.3.7 the repo had no generator. Row 116 regenerated provenance.json with a scratch script and later
 * vendor edits in the same commit (FX-1, FX-3, WS-1, WS-2) left it stale, so G3-04
 * (test/security/rel128-g3-04-provenance-counts.test.ts) failed on the committed tree (senior finding SR-1). The rule
 * that holds now: regenerate once, after the last vendor edit of a release, and run `--check` before committing.
 *
 * What G3-04 checks, and therefore what this script owns:
 * - every files[] entry: `bytes` and `sha256` equal the file on disk under vendor/;
 * - `counts` = {files, copied, patched, replaced, added, bytes} recomputed from files[] and the bytes on disk.
 * `--check` also reports vendor files that no entry lists and entries whose file is gone (row 116 verified both).
 *
 * `--write --row <key>` edits the file in place, as text, so the mixed formatting (one-line patch notes beside
 * indented keys) and every existing note stay byte-identical; only these change:
 * - a changed entry gets its new `bytes` and `sha256`; status `copied` becomes `patched` when the file no longer
 *   equals `source_sha256`; a note `patch_<key>` {row, diff_base, before_sha256, after_sha256} is added after the
 *   `sha256` line (a second run under the same key moves only its after_sha256, the first before_sha256 is kept);
 * - an unlisted vendor file is appended as status `added` with `source_sha256: null` and a `note`;
 * - `counts` is recomputed from files[] and `<key>` is appended to `patch_rows` once.
 * A listed file that is missing on disk is never removed by the script: `--write` refuses (exit 1); removing an
 * entry is a decision for a person. The result is parsed and verified against the disk before it is written.
 *
 * Usage (from packages/datum-studio):
 *   bun scripts/vendor-provenance.ts --check                 exit 0 fresh, 1 stale (lists what differs)
 *   bun scripts/vendor-provenance.ts --write --row <key>     regenerate, e.g. --row 123F-137 (key: [A-Za-z0-9-]+)
 *        [--note "<text>"]                                  summary written into each new patch note and added entry
 */
import { createHash } from "node:crypto"
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"

export const VENDOR = path.resolve(import.meta.dir, "..", "vendor")
export const PROVENANCE = path.join(VENDOR, "provenance.json")
const STATUSES = ["copied", "patched", "replaced", "added"] as const

type Entry = { path: string; status: string; bytes: number; sha256: string; source_sha256?: string | null }
type Provenance = { counts: Record<string, number>; files: Entry[]; patch_rows?: unknown[] }
type Disk = { bytes: number; sha256: string }

export interface ProvenanceReport {
  changed: { path: string; listed: Disk; disk: Disk }[]
  missing: string[]
  unlisted: string[]
  counts: { listed: Record<string, number>; expected: Record<string, number> }
  stale: boolean
}

/** Compares provenance.json with the files on disk. Pure read. */
export function checkProvenance(text = readFileSync(PROVENANCE, "utf8"), vendor = VENDOR): ProvenanceReport {
  const prov = JSON.parse(text) as Provenance
  const disk = new Map(vendorFiles(vendor).map((p) => [p, measure(path.join(vendor, p))]))
  const listed = new Set(prov.files.map((e) => e.path))
  const missing = prov.files.filter((e) => !disk.has(e.path)).map((e) => e.path)
  const changed = prov.files
    .filter((e) => disk.has(e.path))
    .map((e) => ({ path: e.path, listed: { bytes: e.bytes, sha256: e.sha256 }, disk: disk.get(e.path)! }))
    .filter((c) => c.listed.bytes !== c.disk.bytes || c.listed.sha256 !== c.disk.sha256)
  const unlisted = [...disk.keys()].filter((p) => !listed.has(p)).sort()
  const expected = countsOf(prov.files, (p) => disk.get(p)?.bytes ?? 0)
  const sameCounts = JSON.stringify(sortKeys(prov.counts)) === JSON.stringify(sortKeys(expected))
  return {
    changed,
    missing,
    unlisted,
    counts: { listed: prov.counts, expected },
    stale: changed.length > 0 || missing.length > 0 || unlisted.length > 0 || !sameCounts,
  }
}

/** Returns the regenerated provenance.json text (not written). Throws when a listed file is missing on disk. */
export function regenerateProvenance(text: string, opts: { row: string; note?: string; vendor?: string }): string {
  const vendor = opts.vendor ?? VENDOR
  if (!/^[A-Za-z0-9-]+$/.test(opts.row)) throw new Error(`--row must match [A-Za-z0-9-]+, got "${opts.row}"`)
  const report = checkProvenance(text, vendor)
  if (report.missing.length) throw new Error(`listed files missing on disk (remove their entries by hand first): ${report.missing.join(", ")}`)
  const key = `patch_${opts.row.replace(/-/g, "_")}`
  const summary = opts.note ?? `Swarm vendor change since the previous provenance run; see the row notes of ${opts.row}`
  const prov = JSON.parse(text) as Provenance

  const changedText = report.changed.reduce((out, c) => {
    const entry = prov.files.find((e) => e.path === c.path)!
    return rewriteEntry(out, c.path, (body) => {
      const status = entry.status === "copied" && entry.source_sha256 !== c.disk.sha256 ? "patched" : entry.status
      const next = body
        .replace(/^ {3}"status": "[a-z]+"/m, `   "status": "${status}"`)
        .replace(/^ {3}"bytes": \d+/m, `   "bytes": ${c.disk.bytes}`)
        .replace(/^ {3}"sha256": "[0-9a-f]{64}"/m, `   "sha256": "${c.disk.sha256}"`)
      return withPatchNote(next, key, { row: opts.row, summary, before: c.listed.sha256, after: c.disk.sha256 })
    })
  }, text)

  const addedText = report.unlisted.length ? appendEntries(changedText, report.unlisted.map((p) => addedEntry(p, vendor, opts.row, summary))) : changedText
  const files = (JSON.parse(addedText) as Provenance).files
  const counted = replaceCounts(addedText, countsOf(files, (p) => statSync(path.join(vendor, p)).size))
  const out = withPatchRow(counted, opts.row)

  const verify = checkProvenance(out, vendor)
  if (verify.stale) throw new Error(`regenerated text does not verify: ${JSON.stringify({ changed: verify.changed.length, missing: verify.missing, unlisted: verify.unlisted, counts: verify.counts })}`)
  return out
}

function vendorFiles(vendor: string): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = path.join(dir, n)
      if (statSync(p).isDirectory()) return walk(p)
      return n === ".DS_Store" ? [] : [path.relative(vendor, p).split(path.sep).join("/")]
    })
  return walk(vendor).filter((p) => p !== "provenance.json")
}

function measure(file: string): Disk {
  const data = readFileSync(file)
  return { bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") }
}

function countsOf(files: readonly Entry[], bytesOf: (p: string) => number): Record<string, number> {
  const by = (s: string) => files.filter((e) => e.status === s).length
  return {
    files: files.length,
    ...Object.fromEntries(STATUSES.map((s) => [s, by(s)])),
    bytes: files.reduce((n, e) => n + bytesOf(e.path), 0),
  }
}

function sortKeys(o: Record<string, number>) {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))
}

/** The entry body runs from its 3-space `"path"` line to the 2-space closing brace; one-line notes never start a line with `"path"`. */
function rewriteEntry(text: string, file: string, fn: (body: string) => string): string {
  const marker = `\n   "path": ${JSON.stringify(file)},\n`
  const start = text.indexOf(marker)
  if (start < 0 || text.indexOf(marker, start + 1) >= 0) throw new Error(`entry for ${file} not found exactly once`)
  const end = text.indexOf("\n  }", start)
  return text.slice(0, start) + fn(text.slice(start, end)) + text.slice(end)
}

function withPatchNote(body: string, key: string, n: { row: string; summary: string; before: string; after: string }): string {
  const existing = new RegExp(`^ {3}"${key}": .*$`, "m").exec(body)
  // only this run's own note line moves; older notes of the entry keep their after_sha256
  if (existing) return body.replace(existing[0], existing[0].replace(/("after_sha256": ?")[0-9a-f]{64}"/, `$1${n.after}"`))
  const note = JSON.stringify({ row: n.row, summary: n.summary, diff_base: "sha256 pinned by the previous provenance run", before_sha256: n.before, after_sha256: n.after })
  return body.replace(/^( {3}"sha256": "[0-9a-f]{64}")(,?)$/m, (_m, line: string, comma: string) => `${line},\n   "${key}": ${note}${comma}`)
}

function addedEntry(file: string, vendor: string, row: string, summary: string): string {
  const d = measure(path.join(vendor, file))
  const lines = [
    `   "path": ${JSON.stringify(file)}`,
    `   "status": "added"`,
    `   "bytes": ${d.bytes}`,
    `   "source_sha256": null`,
    `   "sha256": "${d.sha256}"`,
    `   "note": ${JSON.stringify(`NEW Swarm file (no clone original); registered by ${row}: ${summary}`)}`,
  ]
  return `  {\n${lines.join(",\n")}\n  }`
}

/** Appends entries before the closing bracket of the top-level files array (a 1-space `]` line after `"files": [`). */
function appendEntries(text: string, entries: string[]): string {
  const open = text.indexOf('\n "files": [\n')
  const close = text.indexOf("\n ]", open)
  if (open < 0 || close < 0) throw new Error("files array not found")
  return `${text.slice(0, close)},\n${entries.join(",\n")}${text.slice(close)}`
}

function replaceCounts(text: string, counts: Record<string, number>): string {
  const block = /\n "counts": \{[^}]*\}/
  if (!block.test(text)) throw new Error("counts block not found")
  const body = Object.entries(counts).map(([k, v]) => `  ${JSON.stringify(k)}: ${v}`).join(",\n")
  return text.replace(block, `\n "counts": {\n${body}\n }`)
}

function withPatchRow(text: string, row: string): string {
  const tag = `row${row}`
  const prov = JSON.parse(text) as Provenance
  if (!Array.isArray(prov.patch_rows) || prov.patch_rows.includes(tag)) return text
  const close = text.indexOf("\n ]", text.indexOf('\n "patch_rows": ['))
  if (close < 0) throw new Error("patch_rows array not found")
  return `${text.slice(0, close)},\n  ${JSON.stringify(tag)}${text.slice(close)}`
}

function printReport(r: ProvenanceReport) {
  console.log(`provenance: ${r.stale ? "STALE" : "fresh"} (${PROVENANCE})`)
  for (const c of r.changed) console.log(`  changed  ${c.path}: listed ${c.listed.bytes} B ${c.listed.sha256.slice(0, 12)}, disk ${c.disk.bytes} B ${c.disk.sha256.slice(0, 12)}`)
  for (const p of r.missing) console.log(`  missing  ${p}`)
  for (const p of r.unlisted) console.log(`  unlisted ${p}`)
  console.log(`  counts listed   ${JSON.stringify(r.counts.listed)}`)
  console.log(`  counts expected ${JSON.stringify(r.counts.expected)}`)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  if (args.includes("--check")) {
    const r = checkProvenance()
    printReport(r)
    process.exit(r.stale ? 1 : 0)
  }
  if (args.includes("--write")) {
    const row = arg("--row")
    if (!row) {
      console.error("--write needs --row <key> (the row that owns this provenance run)")
      process.exit(2)
    }
    const before = readFileSync(PROVENANCE, "utf8")
    const out = regenerateProvenance(before, { row, note: arg("--note") })
    if (out === before) console.log("provenance: already fresh, nothing written")
    if (out !== before) writeFileSync(PROVENANCE, out)
    printReport(checkProvenance())
    process.exit(0)
  }
  console.error("usage: bun scripts/vendor-provenance.ts --check | --write --row <key> [--note <text>]")
  process.exit(2)
}
