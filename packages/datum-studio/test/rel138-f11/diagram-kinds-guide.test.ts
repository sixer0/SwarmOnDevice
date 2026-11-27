// Swarm 1.3.8 row 75a (F11-A 6, F11-B 8.2, K-24, U28 Q9; register: studio://skema/diagram-kinds, DIAGRAM_KINDS_GUIDE_URI,
// DIAGRAM_KIND_FIELDS). The new kinds resource: its own < 3000 B pin (a new pin, not a moved one), each of the seven kinds
// named once as a line head, every kind field of the v2 schema listed there and kept out of the main guide's field lines,
// numbers and enum values read from the engine and the schema, the flow direction line moved verbatim from the main
// guide, and the host registers it beside the other diagram guides (source check; the host read itself is port-bind).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { DIAGRAM_KINDS_GUIDE_NAME, DIAGRAM_KINDS_GUIDE_URI, diagramGuideText, diagramKindsGuideText } from "../../src/mcp-host/diagram-guide.ts"
import { DIAGRAM_KIND_FIELDS } from "../../vendor/src/lib/studio/contract/schema/v2/refusal-hints"
import { commonV2Schema } from "../../vendor/src/lib/studio/contract/schema/v2/common.schema"
import { FIGURE_BOUNDS } from "../../vendor/src/lib/studio/contract/schema/figure-bounds"
import { LATTICE_X } from "../../vendor/src/lib/studio/engine/diagram/core/tokens"
import { sldBranchCapacity } from "../../vendor/src/lib/studio/engine/diagram/layout-c/sld"
import { gatetreeColumnCapacity } from "../../vendor/src/lib/studio/engine/diagram/layout-c/gatetree"

type J = Record<string, any>
const PKG = path.resolve(import.meta.dir, "..", "..")
const K = diagramKindsGuideText()
const MAIN = diagramGuideText()
const KINDS = ["sld", "sequence", "gatetree", "rack", "relmatrix", "timeline", "scaleplan"]
const spec = (commonV2Schema as J).$defs.DiagramSpecV2
const objs: Record<string, J> = { spec, node: spec.properties.nodes.items, class: spec.properties.nodes.items.properties.class, edge: spec.properties.edges.items, zone: spec.properties.zones.items }
const word = (s: string, w: string) => new RegExp(`(?<![\\w-])${w}(?![\\w-])`).test(s)
const line = (s: string, head: string) => s.split("\n").find((l) => l.startsWith(`- ${head}:`)) ?? ""

describe("row 75a studio://skema/diagram-kinds", () => {
  test("URI and name; under 3000 B (new pin)", () => {
    console.log(`[75a] studio://skema/diagram-kinds ${Buffer.byteLength(K)} B, studio://skema/diagram ${Buffer.byteLength(MAIN)} B`)
    expect(DIAGRAM_KINDS_GUIDE_URI).toBe("studio://skema/diagram-kinds")
    expect(DIAGRAM_KINDS_GUIDE_NAME).toBe("skema-diagram-kinds")
    expect(K.length).toBeGreaterThan(0)
    expect(Buffer.byteLength(K)).toBeLessThan(3000)
  })

  test("each of the seven kinds is a schema family and heads exactly one line", () => {
    for (const k of KINDS) {
      expect(spec.properties.family.enum).toContain(k)
      expect(K.split("\n").filter((l) => l.startsWith(`- ${k}:`)).length, k).toBe(1)
    }
  })

  test("every kind field of the v2 schema is in the kinds resource and not in the main guide's field line", () => {
    const mainLine: Record<string, string> = { spec: line(MAIN, "spec"), node: line(MAIN, "node"), class: line(MAIN, "node.class (may be {})"), edge: line(MAIN, "edge"), zone: line(MAIN, "zone") }
    for (const [o, fields] of Object.entries(DIAGRAM_KIND_FIELDS)) {
      const fieldList = mainLine[o].split(". ")[0]
      for (const f of fields.filter((f) => f in objs[o].properties)) {
        expect(word(K, f), `${o}.${f} in kinds`).toBe(true)
        expect(word(fieldList, f), `${o}.${f} not in main ${o} line`).toBe(false)
      }
    }
  })

  test("K-24: a kind field never hides a same-named older field of another object", () => {
    // `size` is a node kind field; the sheet keeps its own `size`, and block/class/edge lines are untouched.
    expect(line(MAIN, "spec")).toContain("sheet")
    expect(line(MAIN, "zone")).toMatch(/^- zone: id\*, label\*, members\*/)
  })

  test("numbers come from the engine and the bounds; enum values from the schema", () => {
    const cap = (fn: (w: number, x: number) => number) => `max ${fn(128, LATTICE_X)} @128 mm, ${fn(166, LATTICE_X)} @166 mm`
    expect(line(K, "sld")).toContain(cap(sldBranchCapacity))
    expect(line(K, "gatetree")).toContain(cap(gatetreeColumnCapacity))
    expect(line(K, "sld")).toContain(`max ${FIGURE_BOUNDS.diagramInterlocks}`)
    expect(line(K, "sequence")).toContain(`max ${FIGURE_BOUNDS.diagramFragments}`)
    expect(line(K, "relmatrix")).toContain(`max ${FIGURE_BOUNDS.diagramMatrixCells}`)
    expect(line(K, "rack")).toContain(`(1-${spec.properties.units.maximum})`)
    const enums: Array<[string, string[]]> = [
      ["sequence", spec.properties.fragments.items.properties.op.enum],
      ["gatetree", objs.node.properties.gate_type.enum],
      ["rack", spec.properties.rack_face.enum],
      ["relmatrix", spec.properties.cells.items.properties.mark.enum],
      ["relmatrix", objs.node.properties.matrix_axis.enum],
      ["timeline", spec.properties.time_axis.properties.unit.enum],
      ["scaleplan", spec.properties.view.enum],
      ["scaleplan", spec.properties.north_ref.enum],
    ]
    for (const [k, values] of enums) expect(line(K, k), k).toContain(values.join("|"))
  })

  test("every DATUM code it names is a registered lint explanation", () => {
    const explain = readFileSync(path.join(PKG, "vendor", "src", "lib", "studio", "registry", "lint-explain.ts"), "utf8")
    const codes = [...new Set([...K.matchAll(/DATUM-\d+/g)].map((m) => m[0]))]
    expect(codes.length).toBeGreaterThan(0)
    expect(codes.filter((c) => !explain.includes(`"${c}":`))).toEqual([])
  })

  test("main guide points here once; flow direction and tiers moved here, gone from the main guide", () => {
    expect(MAIN.split(DIAGRAM_KINDS_GUIDE_URI).length - 1).toBe(1)
    const dir = '- direction (flow only): "TB" or "LR"; ranks by edges, parallel branches side by side'
    expect(K.split(dir).length - 1).toBe(1)
    expect(MAIN).not.toContain(dir)
    expect(K).toContain("- layered, topology: tiers [{tier,label}].")
    expect(MAIN).not.toContain("tiers [{tier,label}]")
  })

  test("host lists it beside the diagram guides when the figure tools are on (source; host read is port-bind)", () => {
    const src = readFileSync(path.join(PKG, "src", "mcp-host", "mcp-server.ts"), "utf8")
    expect(src).toMatch(/if \(figureOn\) guides\.push\(\{ uri: DIAGRAM_KINDS_GUIDE_URI, name: DIAGRAM_KINDS_GUIDE_NAME, [^\n]*text: diagramKindsGuideText \}\)/)
  })
})
