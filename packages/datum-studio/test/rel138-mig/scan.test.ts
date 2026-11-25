// Swarm 1.3.8 row 79a (H138-09 "backfill"; spec MIG 4.1-4.3, 13 scan.test.ts; security RC-11 and Rec-2 / U28 q10).
//
// The project-wide raw-data scan (data-store/backfill-scan.ts): what counts per file kind, where the walk goes and
// never goes, links and FIFOs, caps, the root guard (home, its parent and `/` are not scanned), paths outside the
// project refused, and data files with credential-like names flagged and never offered.
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { BACKFILL_LIST_MAX, BACKFILL_QUICK_SCAN_MS, BACKFILL_SECRET_NAME_RE, IMPORT_FILE_MAX_BYTES, RAW_TABLE_READ_MAX_BYTES } from "../../src/data-store/constants.ts"
import { checkBackfillRoots, classifyBackfillFiles, isSecretLikeName, scanBackfill } from "../../src/data-store/backfill-scan.ts"
import { readTable } from "../../src/data-store/import-readers.ts"
import { StoreError } from "../../src/store/errors.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-mig-scan-"))
afterAll(() => {
  // undo chmod 000 so the cleanup can remove everything
  try {
    chmodSync(path.join(BASE, "p-secret", "docs", "tokens.csv"), 0o644)
  } catch {}
  rmSync(BASE, { recursive: true, force: true })
})

let seq = 0
/** A fresh project folder under a fake home, so the RC-11 guard never sees the real home. */
function project(files: Record<string, string | Buffer> = {}, name = `p${++seq}`): string {
  const dir = path.join(BASE, name)
  mkdirSync(dir, { recursive: true })
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), body)
  }
  return dir
}
const HOME = path.join(BASE, "home")
mkdirSync(HOME, { recursive: true })
const scan = (dir: string, o: Parameters<typeof scanBackfill>[1] = {}) => scanBackfill(dir, { homeDir: HOME, ...o })

const table = (rows: number, cols = 2) =>
  [`| ${Array.from({ length: cols }, (_, i) => `c${i}`).join(" | ")} |`, `|${" --- |".repeat(cols)}`, ...Array.from({ length: rows }, (_, r) => `| ${Array.from({ length: cols }, (_, i) => `v${r}_${i}`).join(" | ")} |`)].join("\n")
const objs = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: i, name: `n${i}` })))

describe("79a per file kind (MIG 4.2)", () => {
  test("a Markdown table with 20 body rows counts, one with 19 does not; three tables of 10 rows do not", async () => {
    const dir = project({
      "docs/a20.md": `# A\n\n${table(20)}\n`,
      "docs/b19.md": `${table(19)}\n`,
      "docs/c3x10.md": `${table(10)}\n\ntext\n\n${table(10)}\n\nmore\n\n${table(10)}\n`,
    })
    const r = await scan(dir)
    expect(r.candidates.map((c) => c.path)).toEqual(["docs/a20.md"])
    expect(r.candidates[0]).toMatchObject({ kind: "md", parts: [{ tableIndex: 1, rows: 20 }], rows: 20 })
    expect(r).toMatchObject({ files: 1, tables: 1, rows: 20, truncated: false })
  })

  test("a table inside a code fence is not a table; tableIndex equals the importer's numbering", async () => {
    const text = `${table(3)}\n\n\`\`\`\n${table(25)}\n\`\`\`\n\n${table(2)}\n\n${table(22, 3)}\n`
    const dir = project({ "docs/mixed.md": text })
    const r = await scan(dir)
    expect(r.candidates).toHaveLength(1)
    expect(r.candidates[0]!.parts).toEqual([{ tableIndex: 3, rows: 22 }])
    const imported = readTable(new TextEncoder().encode(text), { format: "md", encoding: "utf-8", headerRow: 1, tableIndex: 3, jsonPointer: "" })
    expect(imported.rows.length).toBe(22)
    expect(imported.header).toEqual(["c0", "c1", "c2"])
  })

  test("CSV with a header only does not count, one data line does; TSV counts as csv", async () => {
    const dir = project({ "data/h.csv": "a,b\n", "data/one.csv": "a,b\n1,2\n", "data/t.tsv": "a\tb\n1\t2\n3\t4\n" })
    const r = await scan(dir)
    expect(r.candidates.map((c) => [c.path, c.kind, c.rows])).toEqual([
      ["data/one.csv", "csv", 1],
      ["data/t.tsv", "csv", 2],
    ])
  })

  test("JSON: an array of 20 objects counts, 19 does not, a config object does not, a property array carries its pointer", async () => {
    const dir = project({
      "j/a20.json": objs(20),
      "j/a19.json": objs(19),
      "j/config.json": JSON.stringify({ name: "x", version: 1, list: [1, 2, 3] }),
      "j/prop.json": JSON.stringify({ meta: { n: 1 }, "ven/dors~": JSON.parse(objs(21)) }),
      "j/mixed.json": JSON.stringify([...JSON.parse(objs(20)), 5]),
      "j/bad.json": "{ not json",
    })
    const r = await scan(dir)
    expect(r.candidates.map((c) => [c.path, c.parts])).toEqual([
      ["j/a20.json", [{ jsonPointer: "", rows: 20 }]],
      ["j/prop.json", [{ jsonPointer: "/ven~1dors~0", rows: 21 }]],
    ])
    expect(r.skipped["json-invalid"]).toBe(1)
  })

  test("a JSON file over 1 MiB is skipped as json-unread, never offered", async () => {
    const big = JSON.stringify(Array.from({ length: 20 }, () => ({ pad: "x".repeat(60_000) })))
    expect(big.length).toBeGreaterThan(RAW_TABLE_READ_MAX_BYTES)
    const r = await scan(project({ "big.json": big }))
    expect(r.candidates).toEqual([])
    expect(r.skipped["json-unread"]).toBe(1)
  })

  test("XLSX always counts, hashed only; .txt does not count", async () => {
    const body = Buffer.from("PK\u0003\u0004 not parsed at scan time")
    const r = await scan(project({ "data/boq.xlsx": body, "notes/raw.txt": "a,b\n1,2\n3,4\n" }))
    expect(r.candidates).toEqual([{ path: "data/boq.xlsx", kind: "xlsx", bytes: body.length, sha256: createHash("sha256").update(body).digest("hex"), parts: [] }])
  })

  test("a file over 50 MiB is tooLarge and not hashed; a Markdown file over 1 MiB is partialRead", async () => {
    const dir = project({ "data/huge.xlsx": "", "docs/long.md": `${table(25)}\n\n${"filler line\n".repeat(100_000)}` })
    truncateSync(path.join(dir, "data/huge.xlsx"), IMPORT_FILE_MAX_BYTES + 1) // sparse: no 50 MiB written
    const r = await scan(dir)
    const huge = r.candidates.find((c) => c.path === "data/huge.xlsx")!
    expect(huge).toMatchObject({ tooLarge: true, bytes: IMPORT_FILE_MAX_BYTES + 1 })
    expect(huge.sha256).toBeUndefined()
    expect(r.candidates.find((c) => c.path === "docs/long.md")).toMatchObject({ partialRead: true, parts: [{ tableIndex: 1, rows: 25 }] })
  })
})

describe("79a where the walk goes (MIG 4.1)", () => {
  test("docs/ first, then the rest; dot folders, node_modules and docs/00_register are never entered", async () => {
    const dir = project({
      "a-first/x.csv": "a\n1\n",
      "docs/z.csv": "a\n1\n",
      ".obsidian/x.csv": "a\n1\n",
      "sub/.git/x.csv": "a\n1\n",
      "node_modules/pkg/x.csv": "a\n1\n",
      "docs/00_register/sources.csv": "a\n1\n",
      "docs/00_register/data/x.json": objs(30),
      ".hidden.csv": "a\n1\n",
    })
    const r = await scan(dir)
    expect(r.candidates.map((c) => c.path)).toEqual(["docs/z.csv", "a-first/x.csv"])
  })

  test("a link is counted and never followed (folder link, file link, link at docs/)", async () => {
    const outside = project({ "secret-data/big.csv": "a\n1\n2\n", "o.csv": "a\n1\n" })
    const dir = project({ "real.csv": "a\n1\n" })
    symlinkSync(path.join(outside, "secret-data"), path.join(dir, "linked-dir"))
    symlinkSync(path.join(outside, "o.csv"), path.join(dir, "linked.csv"))
    symlinkSync(outside, path.join(dir, "docs"))
    const r = await scan(dir)
    expect(r.candidates.map((c) => c.path)).toEqual(["real.csv"])
    expect(r.links).toBe(3)
  })

  test("a FIFO named like data is never opened", async () => {
    const dir = project({ "ok.csv": "a\n1\n" })
    const made = Bun.spawnSync(["mkfifo", path.join(dir, "pipe.csv")])
    expect(made.exitCode).toBe(0)
    const r = await scan(dir) // would hang on a blocking open of a FIFO with no writer
    expect(r.candidates.map((c) => c.path)).toEqual(["ok.csv"])
    expect(r.skipped["not-regular"]).toBe(1)
  })

  test("caps end the walk with truncated: true and refuse nothing (files, bytes, time)", async () => {
    const dir = project({ "a.csv": "a\n1\n", "b.csv": "a\n1\n", "c.csv": "a\n1\n" })
    const files = await scan(dir, { limits: { maxFiles: 2 } })
    expect(files).toMatchObject({ truncated: true, files: 2 })
    const bytes = await scan(dir, { limits: { maxBytes: 5 } })
    expect(bytes).toMatchObject({ truncated: true, files: 1 })
    let t = 0
    const time = await scan(dir, { now: () => (t += 1_000), limits: { maxMs: 2_500 } })
    expect(time.truncated).toBe(true)
    expect(time.files).toBeLessThan(3)
    expect(await scan(dir, { limits: { maxFiles: 3 } })).toMatchObject({ truncated: false, files: 3 })
  })

  test("quick uses BACKFILL_QUICK_SCAN_MS instead of the inventory 10 s", async () => {
    const dir = project({ "a.csv": "a\n1\n" })
    let t = 0
    const r = await scan(dir, { quick: true, now: () => (t += BACKFILL_QUICK_SCAN_MS + 1) })
    expect(r.truncated).toBe(true)
    let u = 0
    expect((await scan(dir, { now: () => (u += BACKFILL_QUICK_SCAN_MS + 1) })).truncated).toBe(false)
  })
})

describe("79a RC-11 root guard and paths outside the project", () => {
  test("status_home_root_not_scanned: the home folder (and a link to it, and its parent) is not scanned", async () => {
    writeFileSync(path.join(HOME, "a.csv"), "a\n1\n")
    expect(await scan(HOME)).toMatchObject({ rootSkipped: "root-too-broad", candidates: [], files: 0 })
    const link = path.join(BASE, "home-link")
    symlinkSync(HOME, link)
    expect((await scan(link)).rootSkipped).toBe("root-too-broad")
    expect((await scan(path.dirname(HOME))).rootSkipped).toBe("root-too-broad")
    // a project inside home is scanned
    const inside = path.join(HOME, "proj")
    mkdirSync(inside)
    writeFileSync(path.join(inside, "b.csv"), "a\n1\n")
    expect((await scan(inside)).files).toBe(1)
  })

  test("status_slash_root_not_scanned: / is not scanned (the walk never starts)", async () => {
    const r = await scanBackfill("/", { homeDir: HOME, limits: { maxMs: 50, maxFiles: 1 } })
    expect(r).toMatchObject({ rootSkipped: "root-too-broad", candidates: [], truncated: false, links: 0, skipped: {} })
  })

  test("a relative or missing project folder is root-unreadable", async () => {
    expect((await scan("relative/dir")).rootSkipped).toBe("root-unreadable")
    expect((await scan(path.join(BASE, "nope"))).rootSkipped).toBe("root-unreadable")
  })

  test("roots outside the project are refused with PATH_OUTSIDE_ROOT", async () => {
    const dir = project({ "docs/x.csv": "a\n1\n" })
    for (const bad of ["../x", "/etc", "docs/../..", "a\\b", "", "./docs"]) {
      let err: unknown
      try {
        await scan(dir, { roots: [bad] })
      } catch (e) {
        err = e
      }
      expect(err instanceof StoreError && err.code === "PATH_OUTSIDE_ROOT").toBe(true)
    }
    expect(checkBackfillRoots(["docs/", "docs"])).toEqual(["docs"])
    expect((await scan(dir, { roots: ["docs"] })).files).toBe(1)
  })

  test("classifyBackfillFiles refuses outside paths and links, and trusts a given sha", async () => {
    const outside = project({ "o.csv": "a\n1\n" })
    const dir = project({ "docs/in.csv": "a\n1\n", "docs/t.md": table(20) })
    symlinkSync(path.join(outside, "o.csv"), path.join(dir, "docs/l.csv"))
    const r = await classifyBackfillFiles(
      dir,
      [{ path: "../o.csv" }, { path: "/etc/passwd.csv" }, { path: "docs/l.csv" }, { path: "docs/in.csv", sha256: "a".repeat(64) }, { path: "docs/t.md" }, { path: "docs/00_register/x.csv" }],
      { homeDir: HOME },
    )
    expect(r.skipped.outside).toBe(2)
    expect(r.links).toBe(1)
    expect(r.candidates.map((c) => [c.path, c.sha256 === "a".repeat(64)])).toEqual([
      ["docs/in.csv", true],
      ["docs/t.md", false],
    ])
  })
})

describe("79a Rec-2: credential-like names are flagged, never read, never offered", () => {
  test("names flagged and not flagged", () => {
    for (const n of ["credentials.json", "docs/api_key.csv", "apiKey.json", "service-account.json", "serviceAccount.json", "tokens.csv", "my-secrets.md", "passwords.xlsx", "PRIVATE_KEY.json", "id_rsa.json", "keys.csv"])
      expect([n, isSecretLikeName(n)]).toEqual([n, true])
    for (const n of ["keyboard.csv", "passengers.csv", "monkeys.csv", "vendors.json", "turnkey.md", "author.csv", "secretary_list.csv"]) expect([n, isSecretLikeName(n)]).toEqual([n, false])
    expect(BACKFILL_SECRET_NAME_RE.global).toBe(false) // .test() must not keep state between calls
  })

  test("a secret-named data file is flagged and excluded even when it holds raw data; its content is never opened", async () => {
    const dir = project({ "docs/credentials.json": objs(25), "docs/tokens.csv": "a\n1\n", "docs/vendors.csv": "a\n1\n" }, "p-secret")
    chmodSync(path.join(dir, "docs/tokens.csv"), 0o000) // opening it would count "unreadable"
    const r = await scan(dir)
    expect(r.candidates.map((c) => c.path)).toEqual(["docs/vendors.csv"])
    expect(r.flagged).toEqual([
      { path: "docs/credentials.json", reason: "secret-name" },
      { path: "docs/tokens.csv", reason: "secret-name" },
    ])
    expect(r.skipped.unreadable).toBeUndefined()
  })

  test("listing cap constant is the spec's 200", () => {
    expect(BACKFILL_LIST_MAX).toBe(200)
  })
})
