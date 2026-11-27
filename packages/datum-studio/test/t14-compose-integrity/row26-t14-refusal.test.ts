// @ts-nocheck row 26 (T-14): submissions and error bodies are free-form JSON.
// Swarm 1.3.5 row 26 (T-14, AC-T14-4): an integrity refusal names its cause.
// A recomposer that perturbs one front block (the guard's composeRecomposer, wrapped with mock.module; the wrapper is
// a pass-through unless PERTURB is set, so other files in the same bun process are unaffected) makes the D-258 guard
// refuse a chapter submit. The refusal must be HTTP 500 with body { code: STRUCTURE_INTEGRITY_REFUSED, error, details }
// through R12's error mapper (route-kit failFrom -> http/errors failure), details.differingBlocks naming
// F:controlSheet first (at most 20 entries), the message naming that block, and the error-level log line carrying
// shas and pids but no content. MCP: the code is a genuine failure with the register §10.7 hint.
// At base the error has no code and the body is { error: "Internal error", correlationId }.
import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test"
import { mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const PKG = path.resolve(import.meta.dir, "..", "..")
const VENDOR = path.join(PKG, "vendor")
const V = path.join(VENDOR, "src", "lib", "studio")
const TEMPLATES = path.join(PKG, "templates")
const WORK = realpathSync(mkdtempSync(path.join(tmpdir(), "row26-t14r-")))
const ROOT = path.join(WORK, "datum-studio")
const ENV_KEYS = ["STUDIO_WORKSPACE_ROOT", "STUDIO_ASSETS_ROOT"] as const
const ENV_BEFORE = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
process.env.STUDIO_WORKSPACE_ROOT = ROOT
process.env.STUDIO_ASSETS_ROOT = path.join(V, "assets")

const SECRET = "ISI-RAHASIA-T14-JANGAN-DICATAT"
/** "front" = alter only F:controlSheet; "all" = alter every block (cap test); null = pass-through. */
let PERTURB: "front" | "all" | null = null
const registerPath = path.join(V, "services", "compose", "register.ts")
const real = await import(registerPath)
const realCompose = real.composeRecomposer
mock.module(registerPath, () => ({
  registerComposeRecomposer: real.registerComposeRecomposer,
  composeRecomposer: (opts?: unknown) => {
    const inner = realCompose(opts)
    return async (input: unknown) => {
      const rebuilt = await inner(input)
      if (PERTURB === null) return rebuilt
      for (const b of rebuilt.blocks) {
        if (PERTURB === "all" || b.address === "F:controlSheet") {
          b.textPlain = `${b.textPlain ?? ""} ${SECRET}`
          b.contentSha256 = "0".repeat(64)
        }
      }
      return rebuilt
    }
  },
}))

const caller = { kind: "INTERNAL_AGENT", requester: "agent:row26-t14r", agentId: "row26-t14r", canWriteClassK: false } as const
const CHANGE = { what: "Menambah paragraf.", why: "Uji T-14.", impact: "Tidak ada." }
const t = (text: string) => ({ text })
const FRONT = {
  cover: { type: "cover" },
  controlSheet: { type: "controlSheet", revisionHistory: [{ rev: "A", date: "2026-11-18", what: "Terbit pertama", by: "Uji" }], verificationChain: [{ layer: "1", role: "Penyusun", name: "Uji" }] },
  signature: { type: "signatureBlock", roles: [{ role: t("Disusun"), holder: t("Uji"), date: t("2026-11-18") }] },
}
const paragraphs = (n: number) => Array.from({ length: n }, (_, i) => ({ type: "paragraph", text: `Paragraf uji ${i + 1}.` }))

let submit: Record<string, (...a: unknown[]) => Promise<any>>
let failFrom: (err: unknown, ctx: unknown, context?: Record<string, unknown>) => Response
let store: unknown
let closeHostStore: (s: unknown) => Promise<void>
let outcome: { hintFor(c: string): string; isGenuineFailure(c: string, s?: number): boolean }

beforeAll(async () => {
  ;(await import(path.join(V, "contract", "env.ts"))).resetStudioEnvCache()
  const bridge = await import(path.join(PKG, "src", "store-bridge", "index.ts"))
  closeHostStore = bridge.closeHostStore
  store = await bridge.openHostStore(ROOT, { release: "1.3.5", logFile: path.join(WORK, "logs", "store.jsonl") })
  ;(await import(path.join(V, "services", "templates", "index.ts"))).configureTemplateSource({ templatesDir: TEMPLATES, assetRepoRoot: VENDOR, release: "1.3.5" })
  submit = await import(path.join(V, "services", "submit", "index.ts"))
  failFrom = (await import(path.join(PKG, "src", "mcp-host", "local-api", "route-kit.ts"))).failFrom
  outcome = await import(path.join(VENDOR, "scripts", "studio", "mcp", "outcome.ts"))
}, 60_000)

afterAll(async () => {
  PERTURB = null
  if (store) await closeHostStore(store)
  for (const k of ENV_KEYS) {
    if (ENV_BEFORE[k] === undefined) delete process.env[k]
    else process.env[k] = ENV_BEFORE[k]
  }
  ;(await import(path.join(V, "contract", "env.ts"))).resetStudioEnvCache()
})

async function refusedChapter(folder: string, blocks: unknown[], mode: "front" | "all"): Promise<any> {
  const created = await submit.submitDocumentV2(caller, {
    $schema: "studio.doc/v2",
    template: { slug: "datum-gsp" },
    meta: { title: "Uji penolakan T-14", author: "Uji T14", source: "Data uji fiktif.", tier: "TERBIT" },
    mission: { folder },
    sections: { ...structuredClone(FRONT), content: { type: "chapter", chapters: [{ key: "1", title: t("Pendahuluan"), sections: [{ title: t("Ringkasan"), blocks: paragraphs(1) }] }] } },
  })
  PERTURB = mode
  try {
    await submit.submitChapter(caller, {
      $schema: "studio.chapter/v2",
      target: { documentId: created.document.id },
      baseRevisionNo: 1,
      chapter: { key: "1", title: t("Pendahuluan"), sections: [{ title: t("Ringkasan"), blocks }] },
      change: CHANGE,
    })
  } catch (e) {
    return e
  } finally {
    PERTURB = null
  }
  throw new Error("the perturbed recompose did not refuse the write")
}

const REGISTER_HINT = "tidak ada yang disimpan; isi bukan penyebabnya: jangan ubah atau buang isi untuk menghindarinya; laporkan correlationId dan rincian.differingBlocks"

describe("T-14 refusal names its cause (AC-T14-4)", () => {
  test("guard error: code, HTTP 500, F:controlSheet first in differingBlocks, named in the message", async () => {
    const err = await refusedChapter("2026-11-18_row26-refuse-front", paragraphs(2), "front")
    expect(err.name).toBe("StructureIntegrityError")
    expect(err.code).toBe("STRUCTURE_INTEGRITY_REFUSED")
    expect(err.httpStatus).toBe(500)
    const d = err.details
    expect(d.differingBlocks.length).toBe(1)
    expect(d.differingBlocks[0]).toEqual({ pid: expect.any(String), address: "F:controlSheet", type: "controlSheet", slotKey: "controlSheet" })
    expect(err.message).toContain("block F:controlSheet (controlSheet) differs")
    expect(d.expectedSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(d.actualSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(d)).not.toContain(SECRET)
  }, 60_000)

  test("differingBlocks holds at most 20 entries", async () => {
    const err = await refusedChapter("2026-11-18_row26-refuse-all", paragraphs(30), "all")
    expect(err.code).toBe("STRUCTURE_INTEGRITY_REFUSED")
    expect(err.details.differingBlocks.length).toBe(20)
    expect(err.details.differingBlocks[0].address.startsWith("F:")).toBe(true)
  }, 60_000)

  test("R12 error mapper: HTTP 500 { code, error, details }; error-level log line carries shas and pids, not content", async () => {
    const err = await refusedChapter("2026-11-18_row26-refuse-http", paragraphs(2), "front")
    const lines: string[] = []
    const spy = spyOn(console, "error").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")))
    let res: Response
    try {
      res = failFrom(err, { correlationId: "cid-row26-t14", route: "/api/studio/chapters", method: "POST", source: "studio.api" }, { kind: "chapter" })
    } finally {
      spy.mockRestore()
    }
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(["code", "details", "error"])
    expect(body.code).toBe("STRUCTURE_INTEGRITY_REFUSED")
    expect(body.error).toContain("block F:controlSheet (controlSheet) differs")
    expect(body.details.differingBlocks[0].address).toBe("F:controlSheet")
    const log = lines.map((l) => JSON.parse(l)).find((e) => e.code === "STRUCTURE_INTEGRITY_REFUSED")
    expect(log.level).toBe("error")
    expect(log.status).toBe(500)
    expect(log.context.details.expectedSha256).toBe(err.details.expectedSha256)
    expect(log.context.details.actualSha256).toBe(err.details.actualSha256)
    expect(log.context.details.differingBlocks[0].pid).toBe(err.details.differingBlocks[0].pid)
    expect(lines.join("\n")).not.toContain(SECRET)
  }, 60_000)

  test("MCP layer: genuine failure with the register §10.7 hint", () => {
    expect(outcome.isGenuineFailure("STRUCTURE_INTEGRITY_REFUSED")).toBe(true)
    expect(outcome.hintFor("STRUCTURE_INTEGRITY_REFUSED")).toBe(REGISTER_HINT)
  })
})
