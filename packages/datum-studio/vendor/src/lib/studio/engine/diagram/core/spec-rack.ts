/**
 * Swarm 1.3.8 row 67 (F11-B section 3.1.4): the `P1-rack` rules of family `rack`. Created by row 54c (C9) and filled
 * here. `validateSpec` (core/spec.ts) calls `rackSpecIssues` for a `rack` spec that carries an F11 rack field (`units`,
 * `rack_face`, `u_height_mm`, `rack_width_mm`, node `size`, `half_depth`, `kw`, `kg`) and turns each entry into one
 * `P1-rack` FAIL (`detail` = refusal text, `pointer` relative to the spec).
 *
 * Two modes, one family (F11-B 3.1.1): with `units` the spec is a rack elevation (node `u` = LOWEST U, `size` = height in
 * U, U1 at the floor); without `units` it is the legacy stacked rack (`u` = height, `class.row` = order), whose bytes stay
 * as they were. R6 (no `rack_face` with `half_depth`) refuses nothing. R9 (leader stack taller than the rack plus its
 * header) needs the layout's text measures and is refused by layout-c/rack.ts as a capacity refusal with checkId `P1-rack`.
 */

type Rec = Readonly<Record<string, unknown>>;

const isObj = (v: unknown): v is Rec => v !== null && typeof v === "object" && !Array.isArray(v);
const given = (o: Rec, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined && o[k] !== null;
const nodesOf = (spec: Rec): Rec[] => (Array.isArray(spec.nodes) ? spec.nodes.map((n) => (isObj(n) ? n : {})) : []);
const idOf = (n: Rec): string => String(n.id ?? "?").slice(0, 64);
const isUnitInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;

/** True when `spec` is a rack elevation (F11-B 3.1.1: the switch is the presence of `units`). */
export function isRackElevationSpec(spec: Rec): boolean {
  return given(spec, "units");
}

/** A device of an elevation spec whose `u` and `size` are valid integers (others are refused by R3 or the schema). */
export interface RackSpan {
  index: number;
  id: string;
  /** Lowest U. */
  u: number;
  /** Highest U (`u + size - 1`). */
  top: number;
}

/** The devices of an elevation spec with a usable U span, in spec order. */
export function rackSpans(spec: Rec): RackSpan[] {
  const out: RackSpan[] = [];
  nodesOf(spec).forEach((n, index) => {
    const size = given(n, "size") ? n.size : 1;
    if (isUnitInt(n.u) && isUnitInt(size)) out.push({ index, id: idOf(n), u: n.u, top: n.u + size - 1 });
  });
  return out;
}

/** Maximal runs of U (1..units) that no device covers, from the bottom up (F11-B 3.1.3 rule 5). */
export function rackEmptyRuns(units: number, spans: readonly RackSpan[]): Array<{ from: number; to: number }> {
  const covered = new Array<boolean>(units + 1).fill(false);
  for (const sp of spans) for (let u = Math.max(1, sp.u); u <= Math.min(units, sp.top); u++) covered[u] = true;
  const runs: Array<{ from: number; to: number }> = [];
  for (let u = 1; u <= units; u++) {
    if (covered[u]) continue;
    const last = runs[runs.length - 1];
    if (last && last.to === u - 1) last.to = u;
    else runs.push({ from: u, to: u });
  }
  return runs;
}

export function rackSpecIssues(spec: Readonly<Record<string, unknown>>): Array<{ detail: string; pointer?: string }> {
  const out: Array<{ detail: string; pointer?: string }> = [];
  const nodes = nodesOf(spec);
  if (!isRackElevationSpec(spec)) {
    // R1, R8: legacy mode keeps its meaning and its bytes; elevation-only fields are refused, not ignored.
    nodes.forEach((n, i) => {
      if (given(n, "size")) out.push({ detail: "size hanya berlaku bersama units (elevasi rak)", pointer: `/nodes/${i}/size` });
      for (const k of ["kw", "kg"]) if (given(n, k)) out.push({ detail: "kw dan kg hanya dijumlah pada elevasi (units)", pointer: `/nodes/${i}/${k}` });
    });
    return out;
  }
  const units = spec.units;
  nodes.forEach((n, i) => {
    // R2: one order only; in elevation the position is `u`.
    if (isObj(n.class) && given(n.class, "row")) out.push({ detail: "class.row tidak dipakai bila units ada; posisi = u", pointer: `/nodes/${i}/class/row` });
    // R3: `u` is the lowest U, an integer >= 1 (absent included).
    if (!isUnitInt(n.u)) out.push({ detail: `simpul ${idOf(n)}: u = U terbawah, bilangan bulat >= 1`, pointer: `/nodes/${i}/u` });
  });
  const spans = rackSpans(spec);
  // R4: the device must end at or below the rack's top U (the schema already bounds `units` to 1..60).
  if (isUnitInt(units)) {
    for (const sp of spans) {
      if (sp.top > units) out.push({ detail: `simpul ${sp.id}: U${sp.u}-U${sp.top} melewati units ${units}`, pointer: `/nodes/${sp.index}/size` });
    }
  }
  // R5: two devices share a U (each pair once, named at the lowest shared U).
  for (let a = 0; a < spans.length; a++) {
    for (let b = a + 1; b < spans.length; b++) {
      const lo = Math.max(spans[a].u, spans[b].u);
      if (lo <= Math.min(spans[a].top, spans[b].top)) {
        out.push({ detail: `simpul ${spans[a].id} dan ${spans[b].id} sama-sama memakai U${lo}`, pointer: `/nodes/${spans[b].index}/u` });
      }
    }
  }
  // R7: an elevation carries no connector (cabling goes to the cable schedule or a topology diagram).
  if (Array.isArray(spec.edges) && spec.edges.length > 0) {
    out.push({ detail: "elevasi rak tidak memuat konektor; tulis kabel di jadwal kabel atau diagram topology", pointer: "/edges" });
  }
  return out;
}

/**
 * F11-B section 4: DATUM-49 REPORT texts of an elevation (`units`) rack, one per empty U run not covered by a node
 * ("U<a>-U<b> kosong tanpa simpul Panel penutup", GD-09-09). Never FAIL, never in `ran`. The engine never invents a
 * blanking panel; the drawing hatches the run (row 68).
 */
export function rackEmptyUnitReports(spec: Readonly<Record<string, unknown>>): Array<{ detail: string; pointer?: string }> {
  const units = spec.units;
  if (!isUnitInt(units)) return [];
  return rackEmptyRuns(units, rackSpans(spec)).map((r) => ({
    detail: `DATUM-49: U${r.from}-U${r.to} kosong tanpa simpul Panel penutup`,
    pointer: "/units",
  }));
}
