// Swarm 1.3.7 row 102: the U5 zero-overlap matrix (owner decision U5, acceptance criterion 3; spec F 14).
// Title, key and notes each have their own reserved band; nothing is ever drawn over the drawing.
//
// Matrix: widths 128 and 166 mm x key {normal, long (packs / columns / wraps / grows), cannot fit (refused, or a
// fallback with its notice; never truncated)} x outputs {SVG, PNG, HTML figure frame, DOCX figure apparatus}, on the
// owner samples 12.3, 18.2 and 20.4 (test/rel137-row42/fixtures) plus synthetic K-N / K-L / K-R specs (spec F 14.1).
//
// - SVG: geometry of every `data-band` group against the `data-band="drawing"` group (band-geometry.ts): zero
//   intersection area, draw order title < drawing < notes < key < source, every band inside the sheet; the key prints
//   every entry (word multiset), the notes and the title every word. Checked on the direct build AND on the exported
//   figure file (buildFigures `figureFiles`, row 71).
// - PNG: pixel masks through the render bridge (spec F 14.2). Runs only when the bridge is reachable from the test
//   process (DATUM_RENDER_SOCKET + DATUM_RENDER_TOKEN); otherwise the cells are skipped and reported NOT COVERED.
// - HTML: the figure frame from the real page figure (FigureStore of buildFigures): caption, graphic, key, source in
//   flow order with no absolute positioning; the key paragraph is outside the graphic and holds one sample per entry
//   with a sample and every label; the inline page SVG carries no key/title/source band and its bands do not meet its
//   drawing. The Chromium getBoundingClientRect cell needs the render bridge: NOT COVERED without it.
// - DOCX: renderDiagramFigure fragment and the assembled word/document.xml: caption, inline picture (never anchored),
//   key, SUMBER; one decorative keySample per line/box entry; the picture is the page SVG, which has no key band.
//
// Not lost: every entry is printed, except the automatic DEFAULT key rows that C53 (W3F-3) leaves out under height
// pressure, which must come with the REPORT notice KEY_DEFAULT_ROWS_DROPPED naming them (owner question OQ-26 open).
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { afterAll, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { inflateSync } from "node:zlib"
import type { NormBlock, NormDocSnapshot, RenderContext, StudioDiagramV1 } from "@/lib/studio/contract"
import { DIAGRAM_LAYOUTS } from "@/lib/studio/contract/dispatch"
import { assembleDocxDetailed } from "@/lib/studio/engine/docx/assemble"
import { decorativeName } from "@/lib/studio/engine/docx/blocks/media"
import { KEY_SAMPLE_TEXT_ONLY as DOCX_KEY_SAMPLE_TEXT_ONLY, keySamplePng, renderDiagramFigure } from "@/lib/studio/engine/docx/figures/figure"
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build"
import {
  BAND_OVERFLOW_CHECK,
  KEY_DEFAULT_ROWS_DROPPED,
  KEY_MAX_LINES,
  KEY_SAMPLE_TEXT_ONLY,
  sampledKeyEntries,
} from "@/lib/studio/engine/diagram/core/bands"
import { estimate } from "@/lib/studio/engine/diagram/core/estimate"
import type { KeyEntry } from "@/lib/studio/engine/diagram/core/key"
import { LATTICE_Y } from "@/lib/studio/engine/diagram/core/tokens"
import { DiagramOverCapacity } from "@/lib/studio/engine/figure-capacity"
import { renderFigureBlock } from "@/lib/studio/engine/html/tables/figure"
import { glyphSet, mapBlock } from "@/lib/studio/services/compose"
import { buildFigures, diagramApparatusOptions } from "@/lib/studio/services/render/figures"
import { createDetachedJob, InlineSpecReader } from "@/lib/studio/services/render/pure/job"
import { SAMPLES, sampleSpec } from "../rel137-row42/corpus-adapter"
import { canonicalTemplate, loadFixtureDoc, makeCtx, makePng, partText, snapshotOf, stubFigures, unzip } from "../ported/renderers/_kit"
import { area, BANDS, containsWords, geometry, groupsOf, overlapVerdicts, words, type Geometry } from "./band-geometry"

type J = Record<string, any>
const WIDTHS = [128, 166] as const
const OPTS = { release: false, ...diagramApparatusOptions("ID") } as const
const PKG = path.join(import.meta.dir, "../..")

// ------------------------------------------------------------------ fixtures (spec F 14.1)

const node = (id: string, cls: J = {}, extra: J = {}): J => ({ id, label: id.toUpperCase(), class: cls, ...extra })
const edge = (from: string, to: string, kind: string, label = `${from}-${to}`): J => ({ from, to, kind, label })

/** K-N drawing: layered, 8 nodes, 3 tiers, one accent node; 3 line kinds. */
function knDrawing(): J {
  return {
    family: "layered",
    nodes: [
      node("cam", { tier: 0 }),
      node("pid", { tier: 0 }),
      node("acc", { tier: 0 }),
      node("sw1", { tier: 1 }),
      node("sw2", { tier: 1 }),
      node("core", { tier: 1, accent: true }),
      node("vms", { tier: 2 }),
      node("ops", { tier: 2 }),
    ],
    edges: [
      edge("cam", "sw1", "data"),
      edge("pid", "sw1", "control"),
      edge("acc", "sw2", "control"),
      edge("sw1", "core", "data"),
      edge("sw2", "core", "sync"),
      edge("core", "vms", "data"),
      edge("core", "ops", "control"),
    ],
  }
}

const KN = (): J => ({
  ...knDrawing(),
  title: "Sensor lantai mengirim data ke ruang kendali lewat dua sakelar.",
  notes: ["Data rekaan untuk pengujian."],
  legend: [
    { symbol: "data", label: "video dan data IP" },
    { symbol: "control", label: "sinyal alarm dan kendali" },
    { symbol: "sync", label: "catu daya" },
  ],
})

// K-L: the K-N drawing plus an alert line, an external box and an `iec:` symbol; 7 entries with 26-28 character
// labels (spec F 14.1); a long title and two notes, one of 200 characters.
const LONG_LABELS = [
  "jalur data video kamera IP", //   26
  "kendali PTZ dari ruang jaga", //  27
  "replikasi harian ke arsipnya", // 28
  "alarm suhu dan kelembapan", //    25 -> padded below
  "jalur utama ke server pusat", //  27
  "perangkat milik pihak ketiga", // 28
  "baterai cadangan rak server", //  27
]
const LONG_NOTE =
  "Semua jalur cadangan diuji setiap bulan oleh petugas jaga dan hasilnya dicatat di buku log ruang server; jalur yang gagal uji dua kali berturut-turut diganti sebelum akhir pekan berikutnya oleh tim."
const LONG_TITLE =
  "Sensor lantai mengirim data ke ruang kendali lewat dua sakelar, dengan satu jalur cadangan yang diuji bulanan oleh petugas jaga."

function klDrawing(): J {
  const d = knDrawing()
  d.nodes.push(node("ext", { tier: 2 }, { external: true }))
  d.nodes.push(node("bat", { tier: 2 }, { symbol: "iec:battery" }))
  d.nodes.splice(2, 1) // keep 3 nodes per tier at 128 mm (tier 0: cam, pid; tier 2: vms, ops, ext -> bat moves to tier 0)
  d.nodes[d.nodes.length - 1].class = { tier: 0 }
  d.edges = d.edges.filter((e: J) => e.from !== "acc")
  d.edges.push(edge("ops", "ext", "alert"), edge("bat", "sw2", "sync"))
  return d
}
const KL = (labels = LONG_LABELS.map((l) => (l.length < 26 ? `${l} AC` : l))): J => ({
  ...klDrawing(),
  title: LONG_TITLE,
  notes: ["Data rekaan untuk pengujian.", LONG_NOTE],
  legend: [
    { symbol: "data", label: labels[0] },
    { symbol: "control", label: labels[1] },
    { symbol: "sync", label: labels[2] },
    { symbol: "alert", label: labels[3] },
    { symbol: "accent-box", label: labels[4] },
    { symbol: "external", label: labels[5] },
    { symbol: "iec:battery", label: labels[6] },
  ],
})
/** The K-L drawing with short words: same drawing, fewer band lines (the grow reference). */
const KL_SHORT = (): J => ({ ...KL(["d", "k", "s", "a", "u", "e", "b"]), title: "Sensor ke ruang kendali.", notes: ["Rekaan."] })

/** K-R: 8 distinct library symbols in one key group (KEY_GROUP_MAX 7): refused, reason `entries`. */
// (iec:motor is not used: CP-45 refuses it in a graph node at these widths, 9.31 > 8.72 mm, before the key matters)
const SYMBOLS = ["iec:battery", "iec:breaker", "iec:switch", "iec:changeover", "iec:generator", "iec:fuse", "iec:disconnector", "iec:contactor"]
const KR = (): J => ({
  family: "graph",
  title: "Delapan perangkat listrik di satu panel.",
  nodes: SYMBOLS.map((s, i) => node(`n${i}`, { col: i % 4, row: Math.floor(i / 4) }, { symbol: s })),
  edges: SYMBOLS.slice(1).map((_, i) => edge(`n${i}`, `n${i + 1}`, "data")),
})

/** K-X: a text key of 24 rows (the render input limit `diagramLegend`): more than KEY_MAX_LINES lines: refused, `lines`. */
const KX = (): J => ({ ...KN(), legend: Array.from({ length: 24 }, (_, i) => `${LONG_LABELS[i % LONG_LABELS.length]} ${i + 1}`) })

/**
 * C53 / W3F-3 shape: a 10-row graph, data/control edges, no legend: at the 247 mm limit the default rows go. 10 x 3 is
 * the shape of request line 110 (30 nodes: over the render input limit `diagramNodes` 25, so only the engine builds
 * it); 10 x 2 (20 nodes) reaches the same 242.89 mm and the same fallback through the document path.
 */
const C53 = (legend?: unknown[], cols = 3): J => {
  const nodes: J[] = []
  const edges: J[] = []
  for (let r = 0; r < 10; r++)
    for (let c = 0; c < cols; c++) {
      nodes.push(node(`r${r}c${c}`, { col: c, row: r }))
      if (r > 0) edges.push(edge(`r${r - 1}c${c}`, `r${r}c${c}`, (r + c) % 2 === 0 ? "data" : "control"))
    }
  return { family: "graph", title: "Sepuluh baris perangkat.", nodes, edges, ...(legend ? { legend } : {}) }
}

/** C41 fixture: round-2 r2_u2_1 (prints with the text-only key at 128 mm, IP-3a). */
function r2u21(): J {
  const raw = JSON.parse(readFileSync(path.join(PKG, "test/st3-round2-replay/fixtures/r2_u2_1.json"), "utf8")) as J
  const b = raw.diagram ?? raw
  const text = (v: any): string => (typeof v === "string" ? v : v.text)
  return { title: text(b.caption), source: text(b.source), ...structuredClone(b.spec) }
}

/** The 1.2.8 row 35c case (spec F 2.9 a): parity dg_topology with its dropped legend row `longdash alarm` restored. */
function topology(): J {
  const d = JSON.parse(readFileSync(path.join(PKG, "test/ported/_fixtures/tests/parity/fixtures/diagram/dg_topology.json"), "utf8")) as J
  for (const k of ["$schema", "id", "width_mm", "apparatus", "classification", "sources"]) delete d[k]
  return { ...d, legend: [...(d.legend as string[]), "longdash alarm"] }
}

/** An owner sample (v1 adapted, corpus 166 mm) as a body spec; `long` swaps in long labels and 3 loose rows. */
function sample(file: (typeof SAMPLES)[number], long = false): J {
  const s: J = structuredClone(sampleSpec(file, 166).spec)
  for (const k of ["$schema", "id", "width_mm", "apparatus", "classification", "sources"]) delete s[k]
  if (long) {
    s.legend = [
      ...(s.legend as J[]).map((e: J, i: number) => ({ symbol: e.symbol, label: LONG_LABELS[i % LONG_LABELS.length] })),
      "titik ukur terkalibrasi BMKG",
      "rencana tahap dua tahun depan",
      "kabel serat optik multimode",
    ]
  }
  return s
}

/** v1 figure spec at a width (apparatus figure: title, notes, key, source bands). */
function figureSpec(body: J, width: number, id = "5.1"): StudioDiagramV1 {
  const source = typeof body.source === "string" ? body.source : "Data rekaan untuk pengujian row 102."
  const { source: _s, ...rest } = body
  return { $schema: "studio.diagram/v1", id, classification: "TERBATAS", sources: [source], ...structuredClone(rest), width_mm: width, apparatus: "figure" } as StudioDiagramV1
}

interface Case {
  id: string
  key: "normal" | "long" | "nofit"
  body: () => J
  /** Expected per width: "render" (bands drawn, zero overlap), a band refusal, a drawing refusal, or a fallback notice. */
  expect: Record<(typeof WIDTHS)[number], Expect>
}
type Expect =
  | { kind: "render" }
  | { kind: "fallback"; notice: typeof KEY_SAMPLE_TEXT_ONLY | typeof KEY_DEFAULT_ROWS_DROPPED }
  | { kind: "band-refused"; band: string; reason: string }
  | { kind: "drawing-refused"; checkPrefix: string }

const R: Expect = { kind: "render" }
const CASES: Case[] = [
  { id: "K-N", key: "normal", body: KN, expect: { 128: R, 166: R } },
  { id: "12.3", key: "normal", body: () => sample(SAMPLES[0]), expect: { 128: { kind: "drawing-refused", checkPrefix: "DATUM-37" }, 166: R } },
  { id: "18.2", key: "normal", body: () => sample(SAMPLES[1]), expect: { 128: R, 166: R } },
  { id: "20.4", key: "normal", body: () => sample(SAMPLES[2]), expect: { 128: { kind: "drawing-refused", checkPrefix: "DATUM-37" }, 166: R } },
  { id: "dg_topology+longdash", key: "normal", body: topology, expect: { 128: R, 166: R } },
  { id: "K-L", key: "long", body: () => KL(), expect: { 128: R, 166: R } },
  { id: "12.3-long", key: "long", body: () => sample(SAMPLES[0], true), expect: { 128: { kind: "drawing-refused", checkPrefix: "DATUM-37" }, 166: R } },
  { id: "18.2-long", key: "long", body: () => sample(SAMPLES[1], true), expect: { 128: R, 166: R } },
  { id: "20.4-long", key: "long", body: () => sample(SAMPLES[2], true), expect: { 128: { kind: "drawing-refused", checkPrefix: "DATUM-37" }, 166: R } },
  { id: "K-R", key: "nofit", body: KR, expect: { 128: { kind: "band-refused", band: "key", reason: "entries" }, 166: { kind: "band-refused", band: "key", reason: "entries" } } },
  { id: "K-X", key: "nofit", body: KX, expect: { 128: { kind: "band-refused", band: "key", reason: "lines" }, 166: { kind: "band-refused", band: "key", reason: "lines" } } },
  { id: "C41 r2_u2_1", key: "nofit", body: r2u21, expect: { 128: { kind: "fallback", notice: KEY_SAMPLE_TEXT_ONLY }, 166: R } },
  { id: "C53 10x2", key: "nofit", body: () => C53(undefined, 2), expect: { 128: { kind: "fallback", notice: KEY_DEFAULT_ROWS_DROPPED }, 166: { kind: "fallback", notice: KEY_DEFAULT_ROWS_DROPPED } } },
]

// ------------------------------------------------------------------ build helpers

type Built = ReturnType<typeof buildDiagramSvg>
function tryBuild(s: StudioDiagramV1): { r?: Built; err?: unknown } {
  try {
    return { r: buildDiagramSvg(s, OPTS) }
  } catch (err) {
    return { err }
  }
}
const est = (s: StudioDiagramV1) => estimate(s, DIAGRAM_LAYOUTS[s.family], { apparatus: { keyLabel: OPTS.keyLabel, keyRowText: OPTS.keyRowText, figureLabel: OPTS.figureLabel } })
const notices = (r: Built): string[] => (r.report.geometry ?? []).map((g: J) => g.checkId)
const expectedEntries = (s: StudioDiagramV1): KeyEntry[] => sampledKeyEntries(s, OPTS.keyRowText, OPTS.keyLang)

/** Matrix ledger, printed at the end (copied into rows/102.md). */
const LEDGER: string[] = []
const mark = (cell: string, verdict: string): void => {
  LEDGER.push(`${cell} | ${verdict}`)
}
afterAll(() => {
  if (process.env.ROW102_LEDGER) console.log(["ROW102 MATRIX", ...LEDGER].join("\n"))
})

/** The U5 SVG assertions; returns the geometry. `widthMm`/`heightMm` from the build or the export entry. */
function assertZeroOverlap(svg: string, W: number, H: number, reserved?: J): Geometry {
  const g = geometry(svg, W)
  expect(groupsOf(svg)).toContain("drawing")
  for (const v of overlapVerdicts(g)) {
    expect({ band: v.band, area: v.areaMm2 }).toEqual({ band: v.band, area: 0 })
    expect(v.clearanceMm).toBeGreaterThanOrEqual(-0.01) // SVG coordinates carry 2 decimals
  }
  for (const k of BANDS) {
    const b = g.band[k]
    if (!b) continue
    for (const it of b.items) {
      expect(it.box[0]).toBeGreaterThanOrEqual(-0.01)
      expect(it.box[2]).toBeLessThanOrEqual(W + 0.05)
      expect(it.box[1]).toBeGreaterThanOrEqual(-0.01)
      expect(it.box[3]).toBeLessThanOrEqual(H + 0.01)
      // and no band element meets the drawing box
      expect(area(it.box, g.drawing)).toBe(0)
    }
    if (reserved?.[k]?.lines !== undefined) expect(b.baselines.length).toBe(reserved[k].lines)
  }
  // Draw order top to bottom: title, drawing, notes, key, source.
  const order = [g.band.title?.box, g.drawing, g.band.notes?.box, g.band.key?.box, g.band.source?.box].filter((b) => b !== undefined)
  for (let i = 1; i < order.length; i++) expect(order[i]![1]).toBeGreaterThanOrEqual(order[i - 1]![3] - 0.01)
  // Outside the band groups only the paper rect (covers the sheet) may be drawn.
  for (const it of g.loose) {
    expect(it.tag).toBe("rect")
    expect(it.box[0]).toBeCloseTo(0, 1)
    expect(it.box[1]).toBeCloseTo(0, 1)
  }
  return g
}

/** Every entry label printed whole in the key band (word multiset), samples one per sampled entry. */
function assertKeyWhole(g: Geometry, entries: readonly KeyEntry[], svg: string, sampled: boolean): void {
  const printed = words(g.band.key?.text ?? "")
  for (const e of entries) expect({ label: e.label, whole: containsWords(printed, words(e.label)) }).toEqual({ label: e.label, whole: true })
  const samples = (svg.match(/data-key-sample=/g) ?? []).length
  expect(samples).toBe(sampled ? entries.filter((e) => e.sample.kind !== "none").length : 0)
}

// ------------------------------------------------------------------ document path (HTML, DOCX, exported file)

const PARAMS = { "grid.textColumnMm": 128, "grid.allowedFigureWidthsMm": [128, 166] }
const terbitSnap = (): NormDocSnapshot => snapshotOf(JSON.parse(JSON.stringify(loadFixtureDoc("doc_terbit_report"))))
const TERBIT_DIAGRAM = terbitSnap().blocks.find((b) => b.type === "diagram")!
const LABEL = String(TERBIT_DIAGRAM.artifactLabel)

/** The composed block content of a body spec (compose `mapBlock`, the document path). */
function composed(body: J, width: number): J {
  const { title, source, ...spec } = structuredClone(body)
  const ctx = { glyphs: glyphSet([]), params: PARAMS, classification: "TERBATAS", artifactLabel: LABEL }
  return mapBlock(
    { type: "diagram", id: "p-row102", width: width === 166 ? "full" : "text", caption: { text: title ?? "Gambar uji." }, source: { text: typeof source === "string" ? source : "SUMBER: uji row 102." }, spec: { ...spec, ...(title ? { title } : {}) } } as never,
    "p-row102",
    ctx as never,
  ) as J
}

const rasterIn: string[] = []
const fakeRaster = async (svg: string, o: { widthMm: number; heightMm: number }): Promise<Uint8Array> => {
  rasterIn.push(svg)
  return makePng(Math.max(1, Math.round((o.widthMm / 25.4) * 300 / 8)), Math.max(1, Math.round((o.heightMm / 25.4) * 300 / 8)))
}

/** buildFigures over one diagram block (page SVG + exported stand-alone file), fake raster recording its input. */
async function documentFigure(content: J) {
  rasterIn.length = 0
  const job = createDetachedJob(["HTML", "DOCX", "SVG", "PNG"]) as J
  const snapshot = { doc: { meta: { issueDate: "2026-11-23", tier: "NOTA", language: "ID" } }, numbering: { b1: LABEL }, blocks: [{ blockId: "b1", type: "diagram", artifactLabel: LABEL, content, address: "2.1.1", unitKey: "2" }] }
  const tpl = await canonicalTemplate()
  const r = await buildFigures({ snapshot, tpl, tier: "NOTA", job, reader: new InlineSpecReader({}), figureFiles: { svg: true, png: true }, rasterizeSvg: fakeRaster } as never)
  const entry = ((r.store as J).entries?.()?.[0]?.[1] ?? undefined) as J | undefined
  return { r, job, entry, raster: [...rasterIn] }
}

/** The terbit fixture with its first diagram replaced by `content`, figures from `entry` (others stubbed). */
async function documentCtx(content: J, entry: J) {
  const snap = terbitSnap()
  const block = snap.blocks.find((b) => b.type === "diagram")!
  ;(block as J).content = content
  const stub = stubFigures(snap)
  // every key a renderer may look the figure up by (as stubFigures): artifact label, numbering, block id, address
  const mine = new Set([block.artifactLabel, snap.numbering?.[block.blockId], block.blockId, block.address].filter((k): k is string => typeof k === "string" && k !== ""))
  const figures = { get: (l: string) => (mine.has(l) ? entry : stub.get(l)) }
  const bundle = makeCtx(snap, await canonicalTemplate(), { figures } as Partial<RenderContext>)
  return { ...bundle, snap, block: block as NormBlock }
}

const paragraphs = (xml: string): string[] => [...xml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map((m) => m[0])
const wText = (xml: string): string => [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("").replace(/&amp;/g, "&")
const sampleDrawings = (xml: string): number => [...xml.matchAll(/<w:drawing>[\s\S]*?<\/w:drawing>/g)].filter((m) => m[0].includes(`name="${decorativeName("keySample", "ID")}"`)).length
const htmlText = (h: string): string => h.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&")

// ------------------------------------------------------------------ PNG through the render bridge (spec F 14.2)

const BRIDGE = Boolean(process.env.DATUM_RENDER_SOCKET && process.env.DATUM_RENDER_TOKEN)

/** Minimal PNG decoder (8-bit grey/RGB/RGBA, filters 0-4, several IDAT chunks) -> RGBA. */
export function decodePng(png: Uint8Array): { w: number; h: number; rgba: Uint8Array } {
  const b = Buffer.from(png)
  let o = 8
  let w = 0
  let h = 0
  let ct = 0
  const idat: Buffer[] = []
  while (o < b.length) {
    const len = b.readUInt32BE(o)
    const type = b.toString("latin1", o + 4, o + 8)
    const data = b.subarray(o + 8, o + 8 + len)
    if (type === "IHDR") {
      w = data.readUInt32BE(0)
      h = data.readUInt32BE(4)
      if (data[8] !== 8 || data[12] !== 0) throw new Error("decodePng: 8-bit non-interlaced only")
      ct = data[9]
    } else if (type === "IDAT") idat.push(Buffer.from(data))
    o += 12 + len
  }
  const ch = ct === 6 ? 4 : ct === 2 ? 3 : ct === 0 ? 1 : ct === 4 ? 2 : 0
  if (!ch) throw new Error(`decodePng: colour type ${ct} not handled`)
  const raw = inflateSync(Buffer.concat(idat))
  const stride = w * ch
  const out = new Uint8Array(w * h * 4)
  const prev = new Uint8Array(stride)
  const cur = new Uint8Array(stride)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]
      const a = x >= ch ? cur[x - ch] : 0
      const up = prev[x]
      const c = x >= ch ? prev[x - ch] : 0
      let p: number
      if (f === 0) p = 0
      else if (f === 1) p = a
      else if (f === 2) p = up
      else if (f === 3) p = (a + up) >> 1
      else {
        const pa = Math.abs(up - c)
        const pb = Math.abs(a - c)
        const pc = Math.abs(a + up - 2 * c)
        p = pa <= pb && pa <= pc ? a : pb <= pc ? up : c
      }
      cur[x] = (v + p) & 255
    }
    for (let x = 0; x < w; x++) {
      const s = x * ch
      const d = (y * w + x) * 4
      if (ch >= 3) {
        out[d] = cur[s]
        out[d + 1] = cur[s + 1]
        out[d + 2] = cur[s + 2]
        out[d + 3] = ch === 4 ? cur[s + 3] : 255
      } else {
        out[d] = out[d + 1] = out[d + 2] = cur[s]
        out[d + 3] = ch === 2 ? cur[s + 1] : 255
      }
    }
    prev.set(cur)
  }
  return { w, h, rgba: out }
}

/** An SVG with every group but `keep` hidden (CSS display:none on the data-band groups). */
function onlyBands(svg: string, keep: "drawing" | "bands"): string {
  const css = keep === "drawing" ? `[data-band]:not([data-band="drawing"]){display:none}` : `[data-band="drawing"]{display:none}`
  return svg.replace(/<svg\b[^>]*>/, (m) => `${m}<style>${css}</style>`)
}

// ------------------------------------------------------------------ the matrix

describe("row 102 U5 matrix: SVG (direct build and exported figure file)", () => {
  for (const c of CASES)
    for (const W of WIDTHS) {
      const want = c.expect[W]
      test(`${c.id} (${c.key}) @ ${W} mm: ${want.kind}`, async () => {
        const s = figureSpec(c.body(), W)
        const { r, err } = tryBuild(s)
        if (want.kind === "band-refused") {
          expect(err).toBeInstanceOf(DiagramOverCapacity)
          const d = (err as DiagramOverCapacity & { details: J }).details
          expect((err as Error).message).toContain(BAND_OVERFLOW_CHECK)
          expect([d.band, d.reason]).toEqual([want.band, want.reason])
          // the estimate never accepts what the build refuses
          let e2: unknown
          try {
            est(s)
          } catch (x) {
            e2 = x
          }
          expect(e2).toBeInstanceOf(DiagramOverCapacity)
          expect([(e2 as J).details.band, (e2 as J).details.reason]).toEqual([want.band, want.reason])
          mark(`SVG ${c.id} @${W}`, `PASS refused ${BAND_OVERFLOW_CHECK} band=${d.band} reason=${d.reason} (estimate same); nothing drawn, nothing cut`)
          return
        }
        if (want.kind === "drawing-refused") {
          expect(err).toBeDefined()
          const id = String((err as J).details?.checkId ?? (err as Error).message)
          expect(id.startsWith(want.checkPrefix)).toBe(true)
          // the drawing alone is refused: the same spec without any key, title or notes is refused the same way
          const bare = tryBuild({ ...s, apparatus: "page", legend: [], notes: [] } as StudioDiagramV1)
          expect(String((bare.err as J)?.details?.checkId ?? "")).toBe(String((err as J).details?.checkId))
          mark(`SVG ${c.id} @${W}`, `N/A drawing capacity ${id} (also without bands): not a band case`)
          return
        }
        if (err) throw err
        const res = r!
        const bands: J = res.report.furniture?.bands ?? {}
        const g = assertZeroOverlap(res.svg, res.widthMm, res.heightMm, bands)
        expect(Object.keys(g.band).sort()).toEqual(Object.keys(bands).sort())
        // the title and the notes print every word
        if (s.notes?.length) expect(words(g.band.notes!.text)).toEqual(words((s.notes as string[]).map((n) => `${OPTS.keyLabel === "KETERANGAN" ? "CATATAN" : "NOTE"} ${n}`).join(" ")))
        expect(containsWords(words(g.band.title!.text), words(String(s.title)))).toBe(true)
        const ns = notices(res)
        let entries = expectedEntries(s)
        let verdict = ""
        if (want.kind === "fallback") {
          expect(ns).toContain(want.notice)
          if (want.notice === KEY_DEFAULT_ROWS_DROPPED) {
            // C53: only automatic DEFAULT rows are left out, and the notice names each of them
            const note = (res.report.geometry ?? []).find((n: J) => n.checkId === KEY_DEFAULT_ROWS_DROPPED) as J
            const dropped = entries.filter((e) => e.labelSource === "default" && e.group !== "symbols")
            expect(dropped.length).toBeGreaterThan(0)
            for (const e of dropped) expect(note.detail).toContain(e.label)
            entries = entries.filter((e) => !dropped.includes(e))
            if (entries.length === 0) expect(g.band.key).toBeUndefined()
            verdict = `PASS fallback ${KEY_DEFAULT_ROWS_DROPPED} (dropped default rows: ${dropped.map((e) => e.label).join(", ")}; named in notice); H=${res.heightMm.toFixed(2)}`
          } else {
            assertKeyWhole(g, entries, res.svg, false)
            verdict = `PASS fallback ${KEY_SAMPLE_TEXT_ONLY}, ${entries.length} entries all printed text-only, key ${bands.key?.lines} lines; H=${res.heightMm.toFixed(2)}`
          }
          // estimate agrees (same notice). W3F-4 (F102-1 fixed): the C53 figure too, at the build's height.
          const e = est(s)
          expect((e.notices ?? []).map((n: J) => n.checkId)).toContain(want.notice)
          if (want.notice === KEY_DEFAULT_ROWS_DROPPED) expect(e.heightMm).toBeCloseTo(res.heightMm, 6)
        } else {
          expect(ns).not.toContain(KEY_DEFAULT_ROWS_DROPPED)
          const sampled = !ns.includes(KEY_SAMPLE_TEXT_ONLY)
          if (entries.length) assertKeyWhole(g, entries, res.svg, sampled)
          else expect(g.band.key).toBeUndefined()
          if (bands.key) {
            expect(bands.key.lines).toBeLessThanOrEqual(KEY_MAX_LINES)
            if (bands.key.lines > 1) expect(bands.key.escape).toContain("grow")
          }
          verdict = `PASS ${entries.length} entries, key ${bands.key?.lines ?? 0} line(s) [${(bands.key?.escape ?? []).join(">")}] cols=${bands.key?.columns ?? "-"}, title ${bands.title?.lines}, notes ${bands.notes?.lines ?? 0}, source ${bands.source?.lines}; H=${res.heightMm.toFixed(2)}${sampled ? "" : " (text-only key, notice)"}`
        }
        // the exported figure file (row 71: the stand-alone figure; PROVENANS may lengthen SUMBER)
        const doc = await documentFigure(composed(c.body(), W))
        if (doc.entry?.exportSvg) {
          const xs = doc.entry.exportSvg as string
          const hm = Number(/height="([\d.]+)mm"/.exec(xs)?.[1] ?? res.heightMm)
          const xg = assertZeroOverlap(xs, W, hm)
          expect(Object.keys(xg.band).sort()).toEqual(Object.keys(g.band).sort())
          verdict += "; export file zero overlap"
        } else {
          verdict += `; export file REFUSED (${String(doc.entry?.exportRefused ?? doc.job.errors?.[0]?.message ?? "no entry").slice(0, 80)})`
        }
        mark(`SVG ${c.id} @${W}`, verdict)
      }, 60_000)
    }
})

describe("row 102 U5 matrix: grow (K-L vs the same drawing with short words)", () => {
  for (const W of WIDTHS)
    test(`K-L @ ${W} mm grows by exactly the extra band lines x LATTICE_Y; the drawing is the same`, () => {
      const long = buildDiagramSvg(figureSpec(KL(), W), OPTS)
      const short = buildDiagramSvg(figureSpec(KL_SHORT(), W), OPTS)
      const lines = (r: Built): number => Object.values((r.report.furniture?.bands ?? {}) as J).reduce((n: number, b: J) => n + (b?.lines ?? 0), 0)
      const dl = lines(long) - lines(short)
      expect(dl).toBeGreaterThan(0)
      expect(long.heightMm - short.heightMm).toBeCloseTo(dl * LATTICE_Y, 1)
      const gl = geometry(long.svg, W)
      const gs = geometry(short.svg, W)
      expect(gl.drawing[3] - gl.drawing[1]).toBeCloseTo(gs.drawing[3] - gs.drawing[1], 1)
      mark(`SVG grow K-L @${W}`, `PASS +${dl} band lines = +${(long.heightMm - short.heightMm).toFixed(2)} mm (${LATTICE_Y} mm/line)`)
    })
})

describe("row 102 C53 (W3F-3 request line 110): the 1.3.6 key fallback, exact numbers", () => {
  for (const W of WIDTHS) {
    test(`10 x 3 graph, figure @ ${W} mm: 242.89 mm, KEY_DEFAULT_ROWS_DROPPED, no key group; author rows never dropped`, () => {
      const r = buildDiagramSvg(figureSpec(C53(), W), OPTS)
      expect(r.heightMm).toBeCloseTo(242.89, 1)
      expect(notices(r)).toContain(KEY_DEFAULT_ROWS_DROPPED)
      expect(groupsOf(r.svg)).not.toContain("key")
      // with an author row the figure is refused (as in 1.3.6), never printed without the author's row
      let err: unknown
      try {
        buildDiagramSvg(figureSpec(C53(["garis utuh: aliran data utama"]), W), OPTS)
      } catch (e) {
        err = e
      }
      expect(err).toBeInstanceOf(DiagramOverCapacity)
    })
  }
  // F102-1 (row 102 finding), fixed in W3F-4 (C57): with apparatus "figure" the build renders this shape at 242.89 mm
  // with KEY_DEFAULT_ROWS_DROPPED; estimate() refused it (DATUM-33-pita, band title, height 252.41 > 247) because it
  // sized every graph with `Sheet.height` instead of the build's D-290 graph sheet (two lattice rows higher). The
  // estimate now mirrors `graphFit` (nodes and zones) and runs the same C41 / C53 fallbacks: estimate == build.
  for (const W of WIDTHS)
    for (const cols of [2, 3])
      for (const words of [false, true])
        test(`F102-1 @ ${W} mm, 10 x ${cols}${words ? ", ID apparatus words" : ""}: estimate() equals the build (242.89 mm, KEY_DEFAULT_ROWS_DROPPED)`, () => {
          const s = figureSpec(C53(undefined, cols), W)
          const r = buildDiagramSvg(s, OPTS)
          const e = words ? est(s) : estimate(s, DIAGRAM_LAYOUTS.graph)
          expect(r.heightMm).toBeCloseTo(242.89, 1)
          expect(e.heightMm).toBeCloseTo(r.heightMm, 6)
          expect((e.notices ?? []).map((n: J) => n.checkId)).toEqual([KEY_DEFAULT_ROWS_DROPPED])
          expect(notices(r)).toContain(KEY_DEFAULT_ROWS_DROPPED)
          mark(`EST F102-1 @${W} 10x${cols}${words ? " ID" : ""}`, `PASS estimate ${e.heightMm.toFixed(2)} = build ${r.heightMm.toFixed(2)}, notice ${KEY_DEFAULT_ROWS_DROPPED}`)
        })
  // W3F-4: the page form. W3F-3 measured the estimate 4.76 mm above the build here (242.89 with the notice against
  // 238.12 with the key); with the D-290 graph sheet in the estimate both are 238.12 with the key and no notice.
  test("10 x 3 graph, page @ 166 mm: 238.12 mm with the key, no notice; estimate the same", () => {
    const s = { ...figureSpec(C53(), 166), apparatus: "page" } as StudioDiagramV1
    const r = buildDiagramSvg(s, { release: false })
    expect(r.heightMm).toBeCloseTo(238.12, 1)
    expect(notices(r)).not.toContain(KEY_DEFAULT_ROWS_DROPPED)
    expect(groupsOf(r.svg)).toContain("key")
    const e = estimate(s, DIAGRAM_LAYOUTS.graph)
    expect(e.heightMm).toBeCloseTo(r.heightMm, 6)
    expect(e.notices ?? []).toEqual([])
  })
})

// W3F-4 (C57, controller ruling W3F4-1): the SUMBER line wraps in every render, as the title does. A very long source
// on K-N wraps inside the sheet and grows the figure by exactly its extra lines; on the C53 10 x 2 figure (242.89 mm,
// no room left) the wrapped source is refused DATUM-33-pita for height; a source that needs more than 4 lines is
// refused (lines). Never printed past the sheet edge. Build and estimate agree on height or refusal.
describe("row 102 W3F-4: a very long source (SUMBER) line wraps, grows, and refuses only when even wrapped it cannot fit", () => {
  const SOURCE_LONG =
    "Survei lapangan tim teknik gedung utama, catatan pemeliharaan sakelar inti tahun berjalan, laporan uji bulanan jalur cadangan oleh petugas jaga, dan berita acara replikasi harian ke arsip pusat pihak ketiga."
  const SOURCE_HUGE = Array.from({ length: 5 }, () => SOURCE_LONG).join(" ")
  const refusal = (fn: () => unknown): J | undefined => {
    try {
      fn()
    } catch (e) {
      expect(e).toBeInstanceOf(DiagramOverCapacity)
      return { message: (e as Error).message, ...(e as J).details }
    }
    return undefined
  }
  for (const W of WIDTHS) {
    test(`long SUMBER on K-N @ ${W} mm: wraps inside the sheet, every word printed, figure grows by the extra lines`, () => {
      const long = buildDiagramSvg(figureSpec({ ...KN(), source: SOURCE_LONG }, W), OPTS)
      const short = buildDiagramSvg(figureSpec({ ...KN(), source: "Rekaan." }, W), OPTS)
      const lb: J = (long.report.furniture as J).bands
      const sb: J = (short.report.furniture as J).bands
      expect(lb.source.lines).toBeGreaterThan(1)
      expect(sb.source.lines).toBe(1)
      const g = assertZeroOverlap(long.svg, long.widthMm, long.heightMm, lb)
      expect(containsWords(words(g.band.source!.text), words(SOURCE_LONG))).toBe(true)
      expect(long.heightMm - short.heightMm).toBeCloseTo((lb.source.lines - sb.source.lines) * LATTICE_Y, 1)
      expect(est(figureSpec({ ...KN(), source: SOURCE_LONG }, W)).heightMm).toBeCloseTo(long.heightMm, 6)
      expect(notices(long)).toContain("CAPTION_WRAP")
      mark(`SVG SUMBER-long K-N @${W}`, `PASS source ${lb.source.lines} lines inside ${W} mm, +${(long.heightMm - short.heightMm).toFixed(2)} mm, every word`)
    })
    test(`long SUMBER on the C53 10 x 2 figure @ ${W} mm: no room left -> DATUM-33-pita reason height (build = estimate), never clipped`, () => {
      const s = figureSpec({ ...C53(undefined, 2), source: SOURCE_LONG }, W)
      const b = refusal(() => buildDiagramSvg(s, OPTS))
      expect([b?.checkId, b?.reason]).toEqual([BAND_OVERFLOW_CHECK, "height"])
      const e = refusal(() => est(s))
      expect([e?.checkId, e?.band, e?.reason, e?.measured]).toEqual([BAND_OVERFLOW_CHECK, b?.band, "height", b?.measured])
      mark(`SVG SUMBER-long C53 @${W}`, `PASS refused ${b?.checkId} ${b?.band}/height ${b?.measured} (estimate same)`)
    })
    test(`SUMBER over 4 wrapped lines @ ${W} mm: refused DATUM-33-pita band source reason lines (build = estimate)`, () => {
      const s = figureSpec({ ...KN(), source: SOURCE_HUGE }, W)
      const b = refusal(() => buildDiagramSvg(s, OPTS))
      expect([b?.checkId, b?.band, b?.reason]).toEqual([BAND_OVERFLOW_CHECK, "source", "lines"])
      const e = refusal(() => est(s))
      expect([e?.checkId, e?.band, e?.reason]).toEqual([BAND_OVERFLOW_CHECK, "source", "lines"])
      mark(`SVG SUMBER-huge K-N @${W}`, `PASS refused ${b?.checkId} source/lines ${b?.measured} > ${b?.limit}`)
    })
  }
})

describe("row 102 refusal cells K-H (height) and T-L (title lines), spec F 14.1; build and estimate agree", () => {
  const refusal = (fn: () => unknown): J | undefined => {
    try {
      fn()
    } catch (e) {
      expect(e).toBeInstanceOf(DiagramOverCapacity)
      return { message: (e as Error).message, ...(e as J).details }
    }
    return undefined
  }
  for (const W of WIDTHS) {
    test(`K-H @ ${W} mm: drawing alone fits, drawing + bands does not -> DATUM-33-pita reason height; without bands it builds`, () => {
      const s = figureSpec(C53(["garis utuh: aliran data utama"], 2), W)
      const b = refusal(() => buildDiagramSvg(s, OPTS))
      expect(b?.checkId).toBe(BAND_OVERFLOW_CHECK)
      expect(b?.reason).toBe("height")
      const e = refusal(() => est(s))
      expect([e?.checkId, e?.reason]).toEqual([BAND_OVERFLOW_CHECK, "height"])
      const bare = buildDiagramSvg({ ...s, apparatus: "page", legend: [] } as StudioDiagramV1, { release: false })
      expect(bare.heightMm).toBeLessThanOrEqual(247)
      mark(`SVG K-H @${W}`, `PASS refused ${BAND_OVERFLOW_CHECK} band=${b?.band} reason=height (estimate same); bare drawing builds at ${bare.heightMm.toFixed(2)} mm`)
    })
  }
  const TITLE_280 =
    "Sensor lantai mengirim data video dan alarm ke ruang kendali lewat dua sakelar inti, satu jalur cadangan yang diuji bulanan oleh petugas jaga, dan satu tautan replikasi harian ke arsip pusat yang dijaga pihak ketiga di luar gedung utama, sehingga jalur utama tetap jalan bila sakelar kedua."
  test("T-L @ 128 mm: a 280-character title prints whole on at most 4 lines; twice as long is refused (title, lines)", () => {
    expect(TITLE_280.length).toBeGreaterThanOrEqual(270)
    const s = figureSpec({ ...KN(), title: TITLE_280 }, 128)
    const r = buildDiagramSvg(s, OPTS)
    const lines = (r.report.furniture as J).bands.title.lines
    expect(lines).toBeLessThanOrEqual(4)
    const g = assertZeroOverlap(r.svg, r.widthMm, r.heightMm, (r.report.furniture as J).bands)
    expect(containsWords(words(g.band.title!.text), words(TITLE_280))).toBe(true)
    mark("SVG T-L @128", `PASS 280 chars -> ${lines} title lines, every word, zero overlap`)
  })
  // F102-2 (row 102 finding, U5 "never truncated"): when the fit pass refuses a figure because its wrapped title no
  // longer fits (DATUM-33-pita), build/autofit.ts keeps the FIRST render, which runs with fit off, where textBand prints
  // the title as ONE line (spec F 2.4, "as today"). Reachable from a document: a 10-row figure (242.89 mm) with a
  // 290-character title (input limit 300) is drawn with a 326.2 mm title line on a 128 / 166 mm sheet, clipped by the
  // viewBox (= truncated on paper), only the REPORT notice GEOM_TEXT_OUTSIDE. (Engine-only: a 581-character title on
  // K-N at 128 mm gives a 637.9 mm line; the render input limit refuses it at 300 characters.) Expected: refused
  // DATUM-33-pita band title, or printed inside the sheet. Fixed in W3F-4 (C57): the title band wraps in every render
  // (core/bands.ts textBand), so the first render already holds the wrapped title and this figure is refused
  // DATUM-33-pita, band title, reason height (build, estimate and the exported file); `.failing` dropped.
  for (const W of WIDTHS)
    test(`F102-2 @ ${W} mm: a 10-row figure with a 290-character title is refused or prints its title inside the sheet (build and exported file)`, async () => {
      const body = { ...C53(undefined, 2), title: TITLE_280 }
      let built: Built | undefined
      const b = refusal(() => {
        built = buildDiagramSvg(figureSpec(body, W), OPTS)
      })
      const builtRight = built ? geometry(built.svg, W).band.title!.box[2] : 0
      mark(
        `SVG F102-2 @${W}`,
        built
          ? `${builtRight > W + 0.05 ? "FAIL" : "PASS"} build title ${(built.report.furniture as J).bands.title.lines} line(s), right edge ${builtRight.toFixed(1)} mm on ${W} mm; notices ${notices(built).join(",")}`
          : `PASS refused ${b?.checkId} ${b?.band}/${b?.reason}`,
      )
      const doc = await documentFigure(composed(body, W))
      const xs = doc.entry?.exportSvg as string | undefined
      const exportRight = xs ? geometry(xs, W).band.title!.box[2] : 0
      mark(`EXPORT F102-2 @${W}`, xs ? `${exportRight > W + 0.05 ? "FAIL" : "PASS"} exported title right edge ${exportRight.toFixed(1)} mm on ${W} mm` : `no export file: ${String(doc.entry?.exportRefused ?? doc.job.errors?.map((x: J) => x.message).join(" / ")).slice(0, 160)}`)
      if (built) expect(builtRight).toBeLessThanOrEqual(W + 0.05)
      else {
        expect([b?.checkId, b?.band]).toEqual([BAND_OVERFLOW_CHECK, "title"])
        // W3F-4: refused for the wrapped title's height, never cut; the estimate refuses the same way
        expect(b?.reason).toBe("height")
        const e = refusal(() => est(figureSpec(body, W)))
        expect([e?.checkId, e?.band, e?.reason, e?.measured]).toEqual([BAND_OVERFLOW_CHECK, "title", "height", b?.measured])
      }
      expect(exportRight).toBeLessThanOrEqual(W + 0.05)
    })
})

/** Cells of the document path: renderable at the width (same expectation as SVG, minus refusals of the drawing). */
const DOC_CELLS = CASES.flatMap((c) => WIDTHS.map((W) => ({ c, W, want: c.expect[W] }))).filter((x) => x.want.kind !== "drawing-refused")

describe("row 102 U5 matrix: HTML figure frame", () => {
  for (const { c, W, want } of DOC_CELLS)
    test(`${c.id} (${c.key}) @ ${W} mm`, async () => {
      const content = composed(c.body(), W)
      const { entry, job, raster } = await documentFigure(content)
      if (!entry?.svg) {
        // the page figure itself was refused: the HTML prints the marked placeholder, never a cut figure
        expect(job.errors.length).toBeGreaterThan(0)
        const { ctx, block } = await documentCtx(content, entry ?? {})
        const html = renderFigureBlock(block, ctx as RenderContext)
        expect(html).toContain("st-figure-missing")
        mark(`HTML ${c.id} @${W}`, `PASS page figure refused -> marked placeholder (${String(job.errors[0]?.message).slice(0, 90)})`)
        return
      }
      const { ctx, block } = await documentCtx(content, entry)
      const html = renderFigureBlock(block, ctx as RenderContext)
      // flow order: caption, graphic, key, source; no absolute positioning, no negative vertical margin
      const iCap = html.indexOf('<p class="st-caption"')
      const iGraphic = html.indexOf('class="st-figure-graphic"')
      const iKey = html.indexOf('<p class="st-key"')
      const iSrc = html.lastIndexOf("<p ")
      expect(iCap).toBeGreaterThan(-1)
      expect(iGraphic).toBeGreaterThan(iCap)
      expect(/position:\s*(absolute|fixed)/.test(html)).toBe(false)
      expect(/margin-(top|bottom):\s*-/.test(html)).toBe(false)
      const graphic = /<div class="st-figure-graphic"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ""
      // the graphic is the page figure (the store's PNG, rasterised from the page SVG; or that SVG inline)
      const inline = /<svg[\s\S]*<\/svg>/.exec(graphic)?.[0]
      if (inline) {
        // the page SVG inline (a page figure without notes has no band groups at all: row 86 R86-2)
        expect(groupsOf(inline)).toEqual(groupsOf(entry.svg))
        const texts = (x: string): string[] => [...x.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1])
        expect(texts(inline)).toEqual(texts(entry.svg))
      } else {
        expect(graphic).toContain(`data:image/png;base64,${Buffer.from(entry.png).toString("base64")}`)
        expect(raster[0]).toBe(entry.svg)
      }
      const svg = inline ?? (entry.svg as string)
      const pageGroups = groupsOf(svg)
      // the page figure prints its key on the page: no key, title or source band inside the graphic
      for (const b of ["key", "title", "source"]) expect(pageGroups).not.toContain(b)
      if (pageGroups.length) assertZeroOverlap(svg, Number(/width="([\d.]+)mm"/.exec(svg)?.[1] ?? entry.widthMm), Number(/height="([\d.]+)mm"/.exec(svg)?.[1] ?? entry.heightMm))
      const keyEntries = ((content.keyEntries ?? []) as J[])
      let verdict: string
      if (iKey >= 0) {
        expect(iKey).toBeGreaterThan(iGraphic + graphic.length)
        expect(iSrc).toBeGreaterThan(iKey)
        const keyP = /<p class="st-key"[\s\S]*?<\/p>/.exec(html)![0]
        const printed = words(htmlText(keyP))
        const labels = keyEntries.length ? keyEntries.map((e) => String(e.label)) : [String(content.keyRow?.inline?.map?.((x: J) => x.t ?? x.text ?? "").join("") ?? "")]
        for (const l of labels) expect({ l, whole: containsWords(printed, words(l)) }).toEqual({ l, whole: true })
        const samples = (keyP.match(/<svg class="st-key-sample"/g) ?? []).length
        expect(samples).toBe(keyEntries.filter((e) => e.sample?.kind && e.sample.kind !== "none").length)
        expect((html.match(/class="st-key-sample"/g) ?? []).length).toBe(samples) // none outside the key paragraph
        verdict = `PASS order caption<graphic<key<source, ${keyEntries.length || labels.length} entries whole, ${samples} samples in key paragraph, page SVG groups [${pageGroups.join(",")}]`
      } else {
        expect(keyEntries.length).toBe(0)
        verdict = `PASS no key on this figure, page SVG groups [${pageGroups.join(",")}]`
      }
      mark(`HTML ${c.id} @${W}`, `${verdict}${want.kind === "band-refused" ? "; export file refused (see SVG)" : ""}`)
    }, 60_000)
  test.skipIf(!BRIDGE)("HTML getBoundingClientRect cell (Chromium through the render bridge)", () => {
    // Placeholder for a host with the bridge: spec F 14.2 HTML method (caption.bottom <= graphic.top, ...).
    expect(BRIDGE).toBe(true)
  })
})

describe("row 102 U5 matrix: DOCX figure apparatus", () => {
  for (const { c, W } of DOC_CELLS)
    test(`${c.id} (${c.key}) @ ${W} mm`, async () => {
      const content = composed(c.body(), W)
      const { entry, raster, job } = await documentFigure(content)
      if (!entry?.svg) {
        // the page figure itself was refused: DOCX prints the marked placeholder (row 68), never a cut figure
        expect(job.errors.length).toBeGreaterThan(0)
        const { ctx, block } = await documentCtx(content, entry ?? {})
        const frag = renderDiagramFigure(block, ctx as RenderContext)
        // no figure picture: every inline drawing left is a decorative key sample of the page key row
        expect((frag.xml.match(/<wp:inline/g) ?? []).length).toBe(sampleDrawings(frag.xml))
        mark(`DOCX ${c.id} @${W}`, `PASS page figure refused -> marked placeholder, no picture (${String(job.errors[0]?.message).slice(0, 90)})`)
        return
      }
      // the picture is rasterised from the page SVG, which carries no key band
      expect(raster[0]).toBe(entry.svg)
      expect(groupsOf(entry.svg)).not.toContain("key")
      const { ctx, block, logs, snap } = await documentCtx(content, entry)
      const frag = renderDiagramFigure(block, ctx as RenderContext)
      // the placed picture is this figure's page PNG (not a stub)
      const png = Buffer.from(entry.png as Uint8Array)
      expect((frag.media ?? []).some((m) => Object.values(m as J).some((v) => v instanceof Uint8Array && Buffer.from(v).equals(png)))).toBe(true)
      const ps = paragraphs(frag.xml)
      const iImg = ps.findIndex((p) => p.includes("<wp:inline"))
      expect(iImg).toBeGreaterThan(0)
      expect(frag.xml).not.toContain("<wp:anchor")
      const iKey = ps.findIndex((p) => /^(KETERANGAN|KUNCI|KEY)\s/.test(wText(p)))
      const iSrc = ps.findIndex((p) => wText(p).includes("SUMBER"))
      expect(wText(ps[0]).length).toBeGreaterThan(0)
      const keyEntries = ((content.keyEntries ?? []) as J[])
      let verdict: string
      if (iKey >= 0) {
        expect(iKey).toBeGreaterThan(iImg)
        expect(iSrc).toBeGreaterThan(iKey)
        for (const p of ps.slice(0, iKey + 1)) expect(/<w:keepNext\/>/.test(p)).toBe(true)
        const printed = words(wText(ps[iKey]))
        for (const e of keyEntries) expect({ l: e.label, whole: containsWords(printed, words(String(e.label))) }).toEqual({ l: e.label, whole: true })
        const drawable = keyEntries.filter((e) => e.sample?.kind === "line" || e.sample?.kind === "box").length
        expect(sampleDrawings(ps[iKey])).toBe(drawable)
        const textOnly = logs.filter((l) => String(l.message ?? "").includes(DOCX_KEY_SAMPLE_TEXT_ONLY) || (l as J).code === DOCX_KEY_SAMPLE_TEXT_ONLY).length
        // assembled document: the same key paragraph in word/document.xml
        const parts = unzip((await assembleDocxDetailed(ctx as RenderContext)).bytes)
        const doc = partText(parts, "word/document.xml")
        const kp = paragraphs(doc).find((p) => keyEntries.length > 0 && containsWords(words(wText(p)), words(String(keyEntries[keyEntries.length - 1].label))) && /^(KETERANGAN|KUNCI|KEY)\s/.test(wText(p)))
        expect(kp).toBeDefined()
        expect(sampleDrawings(kp!)).toBe(drawable)
        void snap
        verdict = `PASS order caption<inline picture<key<SUMBER, keepNext chain, ${keyEntries.length} entries whole, ${drawable} keySample pictures (fragment and assembled)${textOnly ? `, ${textOnly} KEY_SAMPLE_TEXT_ONLY log(s)` : ""}`
      } else {
        expect(keyEntries.length).toBe(0)
        verdict = "PASS no key on this figure"
      }
      mark(`DOCX ${c.id} @${W}`, verdict)
    }, 60_000)
})

describe("row 102 U5 matrix: PNG (render bridge)", () => {
  test("the PNG decoder reads an engine-encoded PNG (self-check, runs on every host)", () => {
    const png = keySamplePng({ kind: "line", edgeKind: "data" }, 300)!
    const d = decodePng(png)
    expect(d.w).toBe(Math.round((6 * 300) / 25.4))
    let ink = 0
    for (let i = 0; i < d.w * d.h; i++) if (d.rgba[i * 4] < 200 || d.rgba[i * 4 + 1] < 200 || d.rgba[i * 4 + 2] < 200) ink++
    expect(ink).toBeGreaterThan(0)
  })

  const renderable = CASES.flatMap((c) => WIDTHS.map((W) => ({ c, W, want: c.expect[W] }))).filter((x) => x.want.kind === "render" || x.want.kind === "fallback")
  for (const { c, W } of renderable)
    test.skipIf(!BRIDGE)(`${c.id} @ ${W} mm: drawing mask AND bands mask = 0 pixels`, async () => {
      const { rasterizeSvg } = await import("@/lib/studio/engine/browser")
      const r = buildDiagramSvg(figureSpec(c.body(), W), OPTS)
      const o = { widthMm: r.widthMm, heightMm: r.heightMm, dpi: 300 as const }
      const ink = (png: Uint8Array): { w: number; h: number; m: Uint8Array } => {
        const d = decodePng(png)
        const m = new Uint8Array(d.w * d.h)
        for (let i = 0; i < m.length; i++) m[i] = d.rgba[i * 4] < 250 || d.rgba[i * 4 + 1] < 250 || d.rgba[i * 4 + 2] < 250 ? 1 : 0
        return { w: d.w, h: d.h, m }
      }
      const drawing = ink(await rasterizeSvg(onlyBands(r.svg, "drawing"), o))
      const bands = ink(await rasterizeSvg(onlyBands(r.svg, "bands"), o))
      expect([bands.w, bands.h]).toEqual([drawing.w, drawing.h])
      let both = 0
      for (let i = 0; i < drawing.m.length; i++) if (drawing.m[i] && bands.m[i]) both++
      expect(both).toBe(0)
      mark(`PNG ${c.id} @${W}`, `PASS 0 shared ink pixels (${drawing.w}x${drawing.h})`)
    }, 120_000)
  if (!BRIDGE)
    test("PNG pixel cells are NOT COVERED on this host (no render bridge socket/token in the test process)", () => {
      mark("PNG all cells", "NOT COVERED: DATUM_RENDER_SOCKET/DATUM_RENDER_TOKEN absent (bridge lives in the running Swarm app); geometry cells above stand")
      expect(BRIDGE).toBe(false)
    })
})
