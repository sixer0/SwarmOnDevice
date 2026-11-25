/**
 * Swarm 1.3.8 row 54c (F11-B C9) stub, filled by row 71: the `P1-scaleplan` rules of family `scaleplan` (F11-B 3.4.3).
 * `validateSpec` (core/spec.ts) calls it only for a `scaleplan` spec and turns each entry into one `P1-scaleplan` FAIL
 * (`detail` = refusal text, `pointer` relative to the spec). R1-R7 are spec rules; R8 (a footprint too small for its
 * callout after scaling) depends on the figure width and is refused by the layout (layout-d/scaleplan.ts).
 */

type Issue = { detail: string; pointer?: string };
type Rec = Record<string, unknown>;

/** Highest denominator of a `plan` (Bab 07:81-84); a `map` takes the same 1-2-5 pattern up to 1:1 000 000 (F11-B R2). */
export const SCALEPLAN_PLAN_MAX = 10_000;
export const SCALEPLAN_MAP_MAX = 1_000_000;
/** Tolerance in metres for "inside extent_m" and "overlap" (floating input such as 0.3 + 0.6). */
const EPS_M = 1e-9;

const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const given = (o: Rec, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;

/** `n` numbers, each finite. */
function nums(v: unknown, n: number): number[] | null {
  return Array.isArray(v) && v.length === n && v.every(num) ? (v as number[]) : null;
}

/** "10 000" (space groups, as the R2 text). */
export function groupedInt(n: number, sep = " "): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

/** ISO 5455 reduction series: N = m x 10^k, m in {1, 2, 5}, k >= 0 (integer N). */
export function isIso5455(n: number): boolean {
  if (!Number.isInteger(n) || n < 1) return false;
  let v = n;
  while (v % 10 === 0) v /= 10;
  return v === 1 || v === 2 || v === 5;
}

const shortId = (v: unknown): string => String(v).slice(0, 64);

export function scaleplanSpecIssues(spec: Readonly<Record<string, unknown>>): Issue[] {
  const out: Issue[] = [];
  const map = spec.view === "map";
  // R1: the three fields every scaled plan needs (GD-09-04, GD-16-01).
  const missing = ["scale_denominator", "extent_m", "north_deg"].filter((k) => !given(spec as Rec, k));
  if (missing.length) out.push({ detail: "scaleplan butuh scale_denominator, extent_m, north_deg", pointer: `/${missing[0]}` });
  // R2: ISO 5455 series; a plan stops at 1:10 000.
  if (given(spec as Rec, "scale_denominator")) {
    const n = spec.scale_denominator;
    const max = map ? SCALEPLAN_MAP_MAX : SCALEPLAN_PLAN_MAX;
    if (!num(n) || !isIso5455(n) || n > max) {
      out.push({
        detail: `skala 1:${num(n) ? groupedInt(n) : String(n).slice(0, 16)} bukan deret ISO 5455 (1:1, 1:2, 1:5, 1:10 ... 1:${groupedInt(max)})`,
        pointer: "/scale_denominator",
      });
    }
  }
  // R5: a map names its reference system and its north (GD-16-02, GD-16-07).
  if (map && (!given(spec as Rec, "crs") || !given(spec as Rec, "north_ref"))) {
    out.push({ detail: "peta butuh crs dan north_ref", pointer: given(spec as Rec, "crs") ? "/north_ref" : "/crs" });
  }
  // R6: no connectors in 1.3.8.
  if (Array.isArray(spec.edges) && spec.edges.length > 0) {
    out.push({ detail: "scaleplan 1.3.8 tanpa edges; jalur kabel digambar di D-MS-08 tangan", pointer: "/edges" });
  }
  const ext = nums(spec.extent_m, 2);
  const [ew, eh] = ext ?? [Infinity, Infinity];
  // R3: every node a footprint inside the extent.
  const nodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  const boxes: Array<{ i: number; id: unknown; x: number; y: number; w: number; h: number }> = [];
  nodes.forEach((raw, i) => {
    const n = isRec(raw) ? raw : {};
    const at = nums(n.at_m, 2);
    const size = nums(n.size_m, 2);
    const ok = at && size && at[0] >= 0 && at[1] >= 0 && size[0] >= 0 && size[1] >= 0 && at[0] + size[0] <= ew + EPS_M && at[1] + size[1] <= eh + EPS_M;
    if (!ok) {
      out.push({ detail: `simpul ${shortId(n.id)}: at_m dan size_m di dalam extent_m`, pointer: `/nodes/${i}/${at ? "size_m" : "at_m"}` });
      return;
    }
    boxes.push({ i, id: n.id, x: at[0], y: at[1], w: size[0], h: size[1] });
  });
  // R4: every area inside the extent.
  const zones = Array.isArray(spec.zones) ? spec.zones : [];
  zones.forEach((raw, i) => {
    const z = isRec(raw) ? raw : {};
    if (!given(z, "area_m")) return;
    const a = nums(z.area_m, 4);
    const ok = a && a[0] >= 0 && a[1] >= 0 && a[2] > 0 && a[3] > 0 && a[0] + a[2] <= ew + EPS_M && a[1] + a[3] <= eh + EPS_M;
    if (!ok) out.push({ detail: `zona ${shortId(z.id ?? i + 1)}: area_m di luar extent_m`, pointer: `/zones/${i}/area_m` });
  });
  // R7: no two footprints on the same ground (recipe B, Bab 09:443); touching edges are allowed.
  for (let a = 0; a < boxes.length; a++) {
    for (let b = a + 1; b < boxes.length; b++) {
      const p = boxes[a];
      const q = boxes[b];
      const ox = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
      const oy = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
      if (ox > EPS_M && oy > EPS_M) out.push({ detail: `simpul ${shortId(p.id)} dan ${shortId(q.id)} bertumpuk`, pointer: `/nodes/${q.i}/at_m` });
    }
  }
  return out;
}
