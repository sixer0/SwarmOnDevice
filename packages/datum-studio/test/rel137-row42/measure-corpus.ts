// Swarm 1.3.7 row 42 (F10a): measurement helper. Builds every adapted corpus spec at a width through the document
// render's engine entry (`buildDiagramSvgAuto`, services/render/figures.ts:362) and classifies the outcome:
// "pass" (built, no defect), "defect" (built with defects: preview class), "refused" (threw: code, check id, message).
import type { StudioDiagramV1 } from "@/lib/studio/contract"
import { buildDiagramSvgAuto } from "@/lib/studio/engine/diagram/elk"
import { splitPreviewIssues } from "../../src/mcp-host/local-api/routes/figure-preview-figure"
import type { Adapted } from "./corpus-adapter"

type J = Record<string, any>

export interface CorpusOutcome {
  name: string
  family: string
  nodes: number
  result: "pass" | "defect" | "refused"
  defects?: string[]
  code?: string
  checkId?: string
  message?: string
  heightMm?: number
  geometry?: J[]
  svg?: string
}

export async function buildOutcome(a: Adapted, keepSvg = false): Promise<CorpusOutcome> {
  const base = { name: a.name, family: String(a.spec.family), nodes: (a.spec.nodes ?? []).length }
  try {
    const r = (await buildDiagramSvgAuto(a.spec as StudioDiagramV1, { release: false } as never)) as unknown as J
    const geometry = (Array.isArray(r.report?.geometry) ? r.report.geometry : []).filter((g: J) => typeof g?.checkId === "string")
    const split = splitPreviewIssues([...(r.report?.issues ?? []), ...geometry].filter((i: J) => i.status !== "PASS"))
    const defects = [...new Set(split.defects.map((d: J) => d.checkId as string))].sort()
    return { ...base, result: defects.length ? "defect" : "pass", defects, heightMm: r.heightMm, geometry, ...(keepSvg ? { svg: r.svg } : {}) }
  } catch (e) {
    const x = e as J
    return { ...base, result: "refused", code: String(x.code ?? x.name), checkId: String(x.details?.checkId ?? x.checkId ?? ""), message: String(x.message ?? e).slice(0, 400) }
  }
}
