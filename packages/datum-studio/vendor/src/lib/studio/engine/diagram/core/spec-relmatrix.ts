/**
 * Swarm 1.3.8 row 54c (F11-B C9) stub, filled by row 69a: the `P1-relmatrix` rules of family `relmatrix` (F11-B section
 * 3.2.3). `validateSpec` (core/spec.ts) calls it only for a `relmatrix` spec and turns each entry into one `P1-relmatrix`
 * FAIL (`detail` = refusal text, `pointer` relative to the spec).
 *
 * Rules here: R1 cells present, R2 cell ids on the right axis, R3 `matrix_axis` all or none (and both axes when
 * rectangular), R4 clusters consecutive and square only, R5 no diagonal and no duplicate cell, R6 no edges, R8 every
 * cell carries `value` or `mark`. R7 (header and label lengths) and the cell-size floor need measured text and the
 * figure width, so the layout (layout-d/relmatrix.ts) refuses them as capacity.
 */
type Json = Record<string, unknown>;
type Issue = { detail: string; pointer?: string };

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const given = (o: Json, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined && o[k] !== null;
/** Short quoted id for a message (no long user text echoed). */
const idText = (v: unknown): string => String(v).slice(0, 64);

export function relmatrixSpecIssues(spec: Readonly<Record<string, unknown>>): Issue[] {
  const out: Issue[] = [];
  const nodes = listOf(spec.nodes).map((n) => (isObj(n) ? n : {}));
  const cells = listOf(spec.cells);
  const zones = listOf(spec.zones).map((z) => (isObj(z) ? z : {}));

  // R6: a relation is a cell, never an edge.
  if (listOf(spec.edges).length > 0) out.push({ detail: "relmatrix tidak memakai edges; tiap relasi = satu sel", pointer: "/edges" });

  // R3: matrix_axis on every node (rectangular) or on none (square DSM).
  const withAxis = nodes.filter((n) => given(n, "matrix_axis")).length;
  const rect = withAxis > 0;
  let axisOk = withAxis === 0 || withAxis === nodes.length;
  if (axisOk && rect) {
    axisOk = nodes.some((n) => n.matrix_axis === "row") && nodes.some((n) => n.matrix_axis === "col");
  }
  if (!axisOk) {
    const i = nodes.findIndex((n) => (withAxis === nodes.length ? false : !given(n, "matrix_axis")));
    out.push({ detail: "matrix_axis: semua simpul atau tidak satu pun", pointer: i >= 0 ? `/nodes/${i}/matrix_axis` : "/nodes" });
  }

  // R1: a matrix without cells says nothing.
  if (cells.length === 0) out.push({ detail: "relmatrix butuh cells (sel berisi value atau mark)", pointer: "/cells" });

  const axisOf = new Map<unknown, unknown>(nodes.map((n) => [n.id, rect ? n.matrix_axis : "both"]));
  const onAxis = (id: unknown, axis: "row" | "col"): boolean => {
    if (typeof id !== "string" || !axisOf.has(id)) return false;
    if (!rect || !axisOk) return true; // square: every node is both; a broken axis set is R3's refusal
    return axisOf.get(id) === axis;
  };
  const seen = new Set<string>();
  cells.forEach((c0, i) => {
    const c = isObj(c0) ? c0 : {};
    const n = i + 1;
    // R2: row/col are node ids on their axis.
    for (const k of ["row", "col"] as const) {
      if (!onAxis(c[k], k)) out.push({ detail: `sel ${n}: row/col harus id simpul (sumbu row/col)`, pointer: `/cells/${i}/${k}` });
    }
    // R8: a cell says something.
    if (!given(c, "value") && !given(c, "mark")) out.push({ detail: `sel ${n}: isi value atau mark`, pointer: `/cells/${i}` });
    // R5: no diagonal in a square matrix; one cell per (row, col).
    if (!rect && typeof c.row === "string" && c.row === c.col) out.push({ detail: "sel diagonal tidak dipakai", pointer: `/cells/${i}` });
    const key = JSON.stringify([c.row, c.col]);
    if (seen.has(key)) out.push({ detail: `sel ${idText(c.row)},${idText(c.col)} ganda`, pointer: `/cells/${i}` });
    seen.add(key);
  });

  // R4: clusters sit on the diagonal of a square matrix, so their members are consecutive nodes in node order.
  const index = new Map<unknown, number>(nodes.map((n, i) => [n.id, i]));
  zones.forEach((z, i) => {
    const members = listOf(z.members);
    const at = members.map((m) => index.get(m));
    let ok = !rect && members.length > 0 && at.every((v) => v !== undefined) && new Set(at).size === at.length;
    if (ok) {
      const sorted = (at as number[]).slice().sort((a, b) => a - b);
      ok = sorted[sorted.length - 1] - sorted[0] === sorted.length - 1;
    }
    if (!ok) out.push({ detail: `zona ${idText(z.id ?? i + 1)}: anggota harus berurutan (klaster di diagonal)`, pointer: `/zones/${i}/members` });
  });
  return out;
}
