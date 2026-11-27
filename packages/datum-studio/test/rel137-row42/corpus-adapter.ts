// Swarm 1.3.7 row 42 (F10a, spec F 12.1 and 15.1): corpus spec -> studio.diagram/v1 adapter (test helper).
//
// The diagram corpus (`Reference Skill/Panduan Diagram/Korpus AI Panduan Diagram/Gambar/*.json`, read-only) is written
// in the corpus writer's dialect: place fields at node level (`tier`, `lane`, `col`, `row`, `accent`), tier and lane ids
// as strings, `dir`, `boundaries`, sequence `actors`/`messages`, rack `units`. The adapter maps each spec onto the v1
// contract and lists every field it dropped or changed (`changes`), so nothing is altered silently.
import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import type { StudioDiagramV1 } from "@/lib/studio/contract"

type J = Record<string, any>

/** The corpus folder (outside the repository; tests that read it skip when it is absent). */
export const CORPUS_DIR = path.resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "..",
  "..",
  "Reference Skill",
  "Panduan Diagram",
  "Korpus AI Panduan Diagram",
  "Gambar",
)

/** Local copies of the three owner samples (spec F 15), so the sample tests run without the corpus. */
export const SAMPLE_DIR = path.join(import.meta.dir, "fixtures")
export const SAMPLES = ["Gambar 12.3 Riser Sistem Keamanan.json", "Gambar 18.2 Swimlane SOP Alarm.json", "Gambar 20.4 Plate B2 Dirancang Ulang.json"] as const

export interface Adapted {
  name: string
  spec: StudioDiagramV1
  /** What the adapter dropped or changed, one line per field. */
  changes: string[]
}

const DROPPED_ROOT = ["lang", "question", "reader", "diagram_type", "number", "units", "rack_width_mm", "u_height_mm"]

/** Corpus spec -> v1 spec at `widthMm` (corpus width is 166 for all 54 specs). */
export function adaptCorpusSpec(name: string, c: J, widthMm = Number(c.width_mm) || 166): Adapted {
  const changes: string[] = []
  const fam = String(c.family)
  const tierIds: string[] = Array.isArray(c.tiers) ? c.tiers.map((t: J) => String(t.id)) : []
  const tierOf = (v: unknown): number => {
    const i = tierIds.indexOf(String(v))
    if (i >= 0) return i
    const n = Number(v)
    return Number.isInteger(n) && n >= 0 ? n : 0
  }
  const laneLabel = new Map<string, string>((c.lanes ?? []).map((l: J) => [String(l.id), String(l.label)]))
  const rawNodes: J[] =
    fam === "sequence" ? (c.actors ?? []).map((a: J, i: number) => ({ ...a, col: i })) : Array.isArray(c.nodes) ? c.nodes : []
  if (fam === "sequence") changes.push("actors -> nodes (class.col = actor order), messages -> edges")
  // rack: the engine orders units by class.row (top first); the corpus gives the U position (`u`, highest on top).
  const rackRow = new Map<string, number>()
  if (fam === "rack") {
    ;[...rawNodes].sort((a, b) => Number(b.u ?? 0) - Number(a.u ?? 0)).forEach((n, i) => rackRow.set(String(n.id), i))
    changes.push("rack: class.row = order by u (top first); node size dropped")
  }
  // graph: the corpus writes columns on its own finer grid (0, 2, 4; 13.2: 0, 1, 3, 5, 6). An engine column is one node
  // pitch, so the columns are renumbered by order (0..k-1, gaps closed), as the engine's own refusal advises
  // ("rapatkan class.col"). Other families keep `col` as written (sequence: actor order; swimlane ignores it).
  const graphCols = fam === "graph" ? [...new Set(rawNodes.map((n) => Number(n.col ?? 0)))].sort((a, b) => a - b) : []
  if (graphCols.some((c, i) => c !== i)) changes.push(`graph class.col renumbered by order: ${graphCols.join(",")} -> 0..${graphCols.length - 1}`)
  let droppedDesig = 0
  const nodes = rawNodes.map((n) => {
    const cls: J = {}
    if (n.tier !== undefined) cls.tier = tierOf(n.tier)
    if (n.lane !== undefined) cls.lane = laneLabel.get(String(n.lane)) ?? String(n.lane)
    if (fam === "graph") cls.col = graphCols.indexOf(Number(n.col ?? 0))
    else if (n.col !== undefined) cls.col = Number(n.col)
    if (n.row !== undefined) cls.row = Number(n.row)
    if (fam === "rack") cls.row = rackRow.get(String(n.id)) ?? 0
    if (n.accent === true) cls.accent = true
    const out: J = { id: String(n.id), label: String(n.label), class: cls }
    if (n.sub !== undefined) out.sub = String(n.sub)
    if (n.shape !== undefined) out.shape = n.shape
    if (n.tag !== undefined) out.tag = String(n.tag)
    if (n.symbol !== undefined) out.symbol = String(n.symbol)
    // rack: engine `u` is the unit HEIGHT (rack.ts: u x 2 baselines); the corpus height is `size`, `u` its position.
    if (fam === "rack") out.u = Number(n.size ?? 1)
    else if (n.u !== undefined) out.u = Number(n.u)
    if (n.desig !== undefined) droppedDesig++
    return out
  })
  if (droppedDesig) changes.push(`nodes[].desig dropped (${droppedDesig}; no v1 field)`)
  const rawEdges: J[] = fam === "sequence" ? (c.messages ?? []) : (c.edges ?? [])
  const edges = rawEdges.map((e) => {
    const out: J = { from: String(e.from), to: String(e.to), kind: e.kind ?? "data", label: String(e.label ?? "") }
    return out
  })
  const spec: J = {
    $schema: "studio.diagram/v1",
    family: fam,
    id: String(c.id ?? name.replace(/^Gambar\s+/, "").split(" ")[0]),
    title: String(c.title),
    classification: String(c.classification ?? "BIASA"),
    width_mm: widthMm,
    apparatus: c.apparatus === "page" ? "page" : "figure",
    sources: Array.isArray(c.sources) && c.sources.length ? c.sources.map(String) : [String(c.source ?? name)],
    nodes,
    edges,
  }
  if (!Array.isArray(c.sources)) changes.push("sources = [source]")
  if (c.source !== undefined) spec.source = String(c.source)
  if (c.labels_verified !== undefined) spec.labels_verified = Boolean(c.labels_verified)
  if (Array.isArray(c.legend)) spec.legend = c.legend
  if (Array.isArray(c.notes)) spec.notes = c.notes.map(String)
  if (tierIds.length) spec.tiers = c.tiers.map((t: J, i: number) => ({ tier: i, label: String(t.label), ...(t.note ? { note: String(t.note) } : {}) }))
  if (tierIds.length) changes.push("tiers[].id -> tier index (node class.tier)")
  if (c.lanes) changes.push("lanes[] -> node class.lane = lane label (lane order = first appearance)")
  if (Array.isArray(c.boundaries) && c.boundaries.length) {
    spec.zones = c.boundaries.map((b: J, i: number) => ({ id: `z${i + 1}`, label: String(b.label), members: (b.nodes ?? b.members ?? []).map(String) }))
    changes.push("boundaries[] -> zones[]")
  }
  if (c.dir !== undefined && fam === "flow") spec.direction = c.dir === "LR" ? "LR" : "TB"
  if (c.dir !== undefined) changes.push(fam === "flow" ? `dir -> direction ${spec.direction}` : `dir dropped (family ${fam})`)
  // v1 refuses per_row beside direction (P1-direction: "pakai salah satu"); direction is kept (it lays out by connector).
  if (c.per_row !== undefined && spec.direction === undefined) spec.per_row = Number(c.per_row)
  else if (c.per_row !== undefined) changes.push("per_row dropped (direction kept; v1 takes one of the two)")
  if (c.provenance !== undefined) changes.push("provenance dropped (render option, not a spec field)")
  for (const k of DROPPED_ROOT) if (c[k] !== undefined) changes.push(`${k} dropped`)
  return { name, spec: spec as StudioDiagramV1, changes }
}

/** Every corpus figure spec (`Gambar *.json` with a `family`), adapted; empty when the corpus is absent. */
export function corpusSpecs(widthMm?: number): Adapted[] {
  if (!existsSync(CORPUS_DIR)) return []
  return readdirSync(CORPUS_DIR)
    .filter((n) => n.startsWith("Gambar ") && n.endsWith(".json"))
    .sort()
    .map((n) => ({ n, c: JSON.parse(readFileSync(path.join(CORPUS_DIR, n), "utf8")) as J }))
    .filter(({ c }) => typeof c.family === "string")
    .map(({ n, c }) => adaptCorpusSpec(n, c, widthMm))
}

/** One of the three owner samples from the local fixture copy. */
export function sampleSpec(file: (typeof SAMPLES)[number], widthMm?: number): Adapted {
  return adaptCorpusSpec(file, JSON.parse(readFileSync(path.join(SAMPLE_DIR, file), "utf8")) as J, widthMm)
}
