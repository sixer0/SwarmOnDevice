/**
 * Swarm 1.3.8 row 70a (F11-B 3.3.3): the `P1-timeline` rules of family `timeline`. `validateSpec` (core/spec.ts) calls
 * `timelineSpecIssues` only for a `timeline` spec and turns each entry into one `P1-timeline` FAIL. R7 (label tiers) is
 * a capacity refusal of the layout (layout-d/timeline.ts). `timeValueMinutes` is the one time parser of the family:
 * the layout maps with it, so the check and the drawing never disagree on a value.
 */

type Json = Readonly<Record<string, unknown>>;

const ABS = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;
/** A time string carrying a zone offset: trailing `Z` or `+07:00` / `-0500` (R2, GD-15-15 one written zone). */
const OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * A time value on the axis scale: absolute = minutes since 1970-01-01 00:00 of the written zone (no offset arithmetic),
 * relative = the number itself (in `time_axis.unit`). `undefined` = not a valid value of that axis kind.
 */
export function timeValueMinutes(v: unknown, kind: "absolute" | "relative"): number | undefined {
  if (kind === "relative") return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  if (typeof v !== "string") return undefined;
  const m = ABS.exec(v);
  if (!m) return undefined;
  const [y, mo, d, hh, mm] = [m[1], m[2], m[3], m[4] ?? "0", m[5] ?? "0"].map(Number);
  const t = Date.UTC(y, mo - 1, d, hh, mm);
  const back = new Date(t);
  if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || hh > 23 || mm > 59) return undefined; // a real date
  return t / 60000;
}

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (o: Json, k: string): boolean => o[k] !== undefined && o[k] !== null;
const idOf = (n: Json, i: number): string => (typeof n.id === "string" || typeof n.id === "number" ? String(n.id).slice(0, 64) : `#${i + 1}`);

const R1 = "timeline butuh time_axis (start, end, zone atau unit+origin)";
const R2 = "zona waktu ditulis sekali di time_axis.zone; cap waktu tanpa offset";
const R3 = "relative: angka + unit + origin";
const R3_ABS = "absolute: waktu 'YYYY-MM-DD' atau 'YYYY-MM-DDTHH:MM'";
const R4 = (id: string) => `simpul ${id}: at, atau start+end; tidak pasti = rentang`;
const R5 = (id: string) => `simpul ${id}: di luar sumbu`;
const R6 = (id: string) => `simpul ${id}: class.lane = garis tema/baris`;

/** P1-timeline R1-R6 (F11-B 3.3.3), in rule order per object; R7 is the layout's capacity refusal. */
export function timelineSpecIssues(spec: Json): Array<{ detail: string; pointer?: string }> {
  const out: Array<{ detail: string; pointer?: string }> = [];
  const ax = spec.time_axis;
  if (!isObj(ax)) return [{ detail: R1, pointer: "/time_axis" }];
  const kind = ax.kind === "relative" ? "relative" : "absolute";
  // R2 / R3: one value of the axis kind; an offset is R2, any other wrong form R3.
  const parse = (v: unknown, pointer: string): number | undefined => {
    const t = timeValueMinutes(v, kind);
    if (t !== undefined) return t;
    if (kind === "absolute" && typeof v === "string" && OFFSET.test(v)) out.push({ detail: R2, pointer });
    else out.push({ detail: kind === "relative" ? R3 : R3_ABS, pointer });
    return undefined;
  };
  if (kind === "absolute" && !has(ax, "zone")) out.push({ detail: R2, pointer: "/time_axis/zone" });
  if (kind === "relative" && (!has(ax, "unit") || !has(ax, "origin"))) out.push({ detail: R3, pointer: "/time_axis" });
  const t0 = parse(ax.start, "/time_axis/start");
  const t1 = parse(ax.end, "/time_axis/end");
  const axisOk = t0 !== undefined && t1 !== undefined;
  if (axisOk && t1 <= t0) out.push({ detail: "time_axis: end harus sesudah start", pointer: "/time_axis/end" });
  const inside = (t: number | undefined) => t === undefined || !axisOk || (t >= t0 && t <= t1);

  const nodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  nodes.forEach((raw, i) => {
    const n = isObj(raw) ? raw : {};
    const id = idOf(n, i);
    const p = `/nodes/${i}`;
    const hasAt = has(n, "at");
    const hasRange = has(n, "start") || has(n, "end");
    // R4: exactly one of a point or a full range; an uncertain time is a range (GD-15-15).
    if ((!hasAt && !(has(n, "start") && has(n, "end"))) || (hasAt && hasRange) || (hasAt && n.uncertain === true)) {
      out.push({ detail: R4(id), pointer: p });
    } else if (hasAt) {
      const t = parse(n.at, `${p}/at`);
      if (!inside(t)) out.push({ detail: R5(id), pointer: `${p}/at` });
    } else {
      const a = parse(n.start, `${p}/start`);
      const b = parse(n.end, `${p}/end`);
      if (a !== undefined && b !== undefined && a > b) out.push({ detail: R4(id), pointer: `${p}/end` });
      else if (!inside(a) || !inside(b)) out.push({ detail: R5(id), pointer: p });
    }
    const cls = isObj(n.class) ? n.class : {};
    if (typeof cls.lane !== "string" && typeof cls.lane !== "number") out.push({ detail: R6(id), pointer: `${p}/class/lane` });
  });
  if (has(spec, "status_at")) {
    const t = parse(spec.status_at, "/status_at");
    if (!inside(t)) out.push({ detail: "status_at: di luar sumbu", pointer: "/status_at" });
  }
  return out;
}
