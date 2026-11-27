// Row PU-1 (1.3.5, spec 04 §2.8 AC-PUS-2, AC-PUS-3): the stored-fixture corpus whose lint verdicts and template
// hashes must not move when PUSTAKA is added. `lintCorpus()` composes each stored fixture with the path its own suite
// uses (v1 normalise, v2 composeV2) and records the release verdict per tier plus the DATUM-11, DATUM-22 and C-31
// statuses; `builtinParamsSha()` folds every shipped built-in template and lists its paramsSha256. The base values
// were saved by the row before any vendor edit (fixtures/pu1-base-*.json, written by running this module at base).
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import type { NormDocSnapshot, ResolvedTemplate, StudioDocV1 } from "../../vendor/src/lib/studio/contract"

const PKG = path.resolve(import.meta.dir, "..", "..")
const LOG = { info() {}, warn() {}, error() {} } as never

/** Fixture paths relative to the package (spec 04 AC-PUS-3 corpus). */
export const CORPUS = [
  { name: "terbit_rev_a (docx)", rel: "test/engine-rev-a/docx/fixtures/terbit_rev_a.json", kind: "v1" },
  { name: "terbit_rev_a_html", rel: "test/engine-rev-a/html/fixtures/terbit_rev_a_html.json", kind: "v1" },
  { name: "case01", rel: "test/engine-rev-a/row143a/fixtures/case01.json", kind: "v2" },
  { name: "case05", rel: "test/engine-rev-a/row143a/fixtures/case05.json", kind: "v2" },
  { name: "doc_serah_handover v1", rel: "test/ported/_fixtures/tests/parity/fixtures/doc/doc_serah_handover.json", kind: "v1-serah" },
  { name: "doc_serah_handover v2", rel: "test/ported/_fixtures/tests/parity/fixtures/doc/v2/doc_serah_handover.json", kind: "v2" },
  { name: "benchmark manual000", rel: "test/ported/_fixtures/benchmark/manual000/doc.json", kind: "v1-bench" },
] as const

export interface CorpusVerdict {
  name: string
  tier: string
  release: Record<"NOTA" | "TERBIT", string>
  /** status and detail of each DATUM-11, DATUM-22 and C-31 entry at TERBIT */
  checks: Record<"DATUM-11" | "DATUM-22" | "C-31", string[]>
  /** every check id with its status, per tier, sorted (the whole verdict, not only the three rules) */
  all: Record<"NOTA" | "TERBIT", string[]>
}

const TRACKED = ["DATUM-11", "DATUM-22", "C-31"] as const

export async function lintCorpus(): Promise<CorpusVerdict[]> {
  const K = await import("../ported/renderers/_kit")
  const R = await import("../engine-rev-a/row143a/_kit")
  const { lintAfterRender } = await import("../../vendor/src/lib/studio/services/render/lint")
  const out: CorpusVerdict[] = []
  for (const c of CORPUS) {
    const raw = JSON.parse(readFileSync(path.join(PKG, c.rel), "utf8")) as Record<string, any>
    let snap: NormDocSnapshot
    let tpl: ResolvedTemplate
    if (c.kind === "v2") {
      // Inline assets (dataBase64) are stored by the host before compose; here they become their sha256 assetRef.
      for (const [k, a] of Object.entries((raw.assets ?? {}) as Record<string, any>)) {
        if (typeof a?.dataBase64 === "string") raw.assets[k] = { assetRef: `sha256:${createHash("sha256").update(Buffer.from(a.dataBase64, "base64")).digest("hex")}` }
      }
      snap = R.compose(raw)
      tpl = await R.template()
    } else {
      snap = K.snapshotOf(raw as StudioDocV1)
      tpl = c.kind === "v1-serah" ? await K.fixtureTemplate("doc_serah_handover") : c.kind === "v1-bench" ? await K.benchmarkTemplate() : await K.canonicalTemplate()
    }
    const release = {} as CorpusVerdict["release"]
    let checks = {} as CorpusVerdict["checks"]
    const all = {} as CorpusVerdict["all"]
    for (const tier of ["NOTA", "TERBIT"] as const) {
      const r = lintAfterRender({ snapshot: snap, tpl, tier, svgs: [], log: LOG } as never)
      release[tier] = r.releaseStatus
      all[tier] = r.checks.map((x) => `${x.checkId}:${x.status}`).sort()
      if (tier === "TERBIT") {
        checks = Object.fromEntries(
          TRACKED.map((id) => {
            const hit = r.checks.filter((x) => x.checkId === id)
            return [id, hit.map((x) => `${x.status} ${x.address ?? ""} ${x.detail ?? ""}`.trim())]
          }),
        ) as CorpusVerdict["checks"]
      }
    }
    out.push({ name: c.name, tier: String((snap as any).doc?.meta?.tier ?? ""), release, checks, all })
  }
  return out
}

/** paramsSha256 of every shipped built-in template, folded as the store pins them (row 213 seam). */
export async function builtinParamsSha(): Promise<Record<string, string>> {
  const vendor = path.join(PKG, "vendor")
  process.env.STUDIO_ASSETS_ROOT ??= path.join(vendor, "src", "lib", "studio", "assets")
  const t = await import("../../vendor/src/lib/studio/services/templates")
  const templatesDir = path.join(PKG, "templates")
  t.configureTemplateSource({ templatesDir, assetRepoRoot: vendor, release: "pu1-check" })
  try {
    const cat = JSON.parse(readFileSync(path.join(templatesDir, "catalog.json"), "utf8")) as { templates: Array<{ slug: string }> }
    return Object.fromEntries(
      cat.templates.map((e) => {
        const b = t.builtinTemplate(e.slug)
        if (!b) throw new Error(`builtin ${e.slug} did not fold`)
        return [e.slug, b.payload.paramsSha256]
      }),
    )
  } finally {
    t.configureTemplateSource(null)
  }
}
