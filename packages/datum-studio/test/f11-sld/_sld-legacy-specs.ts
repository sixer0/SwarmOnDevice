/**
 * Swarm 1.3.8 row 61a (F11-A 3.4): the legacy sld specs whose layout must not move with the ranked upgrade. Every
 * `family: "sld"` diagram found in the DS test JSON fixtures (the six scanned specs of 3.4, nested blocks included)
 * plus the capacity harness sld rows, at both figure widths. Shared by the row 61a test and its golden capture.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { DIMENSIONS } from "../st1-capacity-table/capacity-harness"

type J = Record<string, unknown>
export const TEST_ROOT = path.resolve(import.meta.dir, "..")
export const LEGACY_GOLDEN = path.resolve(import.meta.dir, "fixtures/row61a-legacy-golden.json")

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    const p = path.join(dir, name)
    if (name === "node_modules" || name === "f11-sld") continue
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name.endsWith(".json")) out.push(p)
  }
}

function collect(v: unknown, out: J[]): void {
  if (Array.isArray(v)) return v.forEach((x) => collect(x, out))
  if (v === null || typeof v !== "object") return
  const o = v as J
  if (o.family === "sld" && Array.isArray(o.nodes)) out.push(o)
  for (const k of Object.keys(o)) collect(o[k], out)
}

/** `{ name, spec }` for every legacy sld spec, in a stable order. */
export function legacySldSpecs(): Array<{ name: string; spec: J }> {
  const files: string[] = []
  walk(TEST_ROOT, files)
  const out: Array<{ name: string; spec: J }> = []
  for (const f of files) {
    let data: unknown
    try {
      data = JSON.parse(readFileSync(f, "utf8"))
    } catch {
      continue
    }
    const found: J[] = []
    collect(data, found)
    found.forEach((spec, i) => out.push({ name: `${path.relative(TEST_ROOT, f)}#${i}`, spec }))
  }
  for (const d of DIMENSIONS.filter((x) => x.family === "sld" && x.key === "sld.branches")) {
    for (let n = d.start; n <= d.max; n++) out.push({ name: `harness:${d.key}:${n}`, spec: d.spec(n) as J })
  }
  return out
}
