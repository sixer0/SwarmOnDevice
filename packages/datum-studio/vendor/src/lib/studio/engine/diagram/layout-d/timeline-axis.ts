/**
 * Swarm 1.3.8 row 70a (F11-B 3.3.2 rules 1-2): the timeline axis. Linear, no breaks (Bab 15:219); `start..end` maps onto
 * `LX..W-4` mm (Gambar 15.2: `X0 = 30`, `X1 = 162` at 166 mm; 24 mm at 128 mm). The tick step gives at most 10 labelled
 * ticks (4-10 when the span allows); tick text and the axis caption follow rule 2. Pure functions: the layout and the
 * render row (70b) read the same numbers.
 */
import type { StudioDiagramV1 } from "../../../contract";
import { timeValueMinutes } from "../core/spec-timeline";

/** Axis left edge (mm): the label column of 15.2, 24 mm at 128 mm, interpolated between and clamped outside. */
export function timelineAxisLeft(W: number): number {
  return Math.min(30, Math.max(24, 24 + ((W - 128) * 6) / 38));
}

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
const MONTH_ID = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const UNIT_ID: Record<string, string> = { minute: "menit", hour: "jam", day: "hari", week: "minggu", month: "bulan" };
type DiagramTimeAxis = NonNullable<StudioDiagramV1["time_axis"]>;
const DAY = 1440;
/** Absolute steps in minutes (rule 2: 1-30 min, 1-12 h, 1, 2, 7 days); months follow. */
const ABS_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, DAY, 2 * DAY, 7 * DAY];
/** Month steps; rule 2 names 1 month, longer spans need 2-12 so a tick row never exceeds 10 labels. */
const MONTH_STEPS = [1, 2, 3, 6, 12];
/** Relative steps per unit (rule 2), widened by 1-2-5 decades for long spans. */
const REL_STEPS: Record<string, number[]> = {
  minute: [1, 2, 5, 10, 15, 30],
  hour: [1, 2, 3, 6, 12],
  day: [1, 2, 7],
  week: [1, 2, 5, 10, 15, 30],
  month: [1, 2, 3, 6, 12],
};
const MAX_TICKS = 10;

export interface TimelineAxis {
  kind: "absolute" | "relative";
  /** Axis ends on the time scale (absolute: minutes since 1970 in the written zone; relative: units). */
  t0: number;
  t1: number;
  unit?: string;
}

export interface TimelineTick {
  t: number;
  text: string;
}

/** The axis of a spec, or `undefined` when `time_axis` is missing or does not parse (P1-timeline refuses it first). */
export function timelineAxisOf(ax: DiagramTimeAxis | undefined): TimelineAxis | undefined {
  if (!ax) return undefined;
  const kind = ax.kind === "relative" ? "relative" : "absolute";
  const t0 = timeValueMinutes(ax.start, kind);
  const t1 = timeValueMinutes(ax.end, kind);
  if (t0 === undefined || t1 === undefined || !(t1 > t0)) return undefined;
  return { kind, t0, t1, ...(ax.unit !== undefined ? { unit: ax.unit } : {}) };
}

/** x (mm) of time `t` on an axis drawn from `left` to `right`. */
export function timelineX(a: TimelineAxis, t: number, left: number, right: number): number {
  return left + ((t - a.t0) / (a.t1 - a.t0)) * (right - left);
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const hhmm = (min: number) => `${pad2(Math.floor(min / 60))}:${pad2(Math.round(min % 60))}`;
const fmtNum = (v: number) => String(Math.round(v * 1000) / 1000).replace(".", ",");

function ticksEvery(t0: number, t1: number, step: number, first: number, text: (t: number) => string): TimelineTick[] {
  const out: TimelineTick[] = [];
  for (let k = 0, t = first; t <= t1 + 1e-9 && k <= MAX_TICKS + 1; k++, t = first + k * step) if (t >= t0 - 1e-9) out.push({ t, text: text(t) });
  return out;
}

function monthTicks(t0: number, t1: number, every: number): TimelineTick[] {
  const d = new Date(t0 * 60000);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth();
  const out: TimelineTick[] = [];
  for (let guard = 0; guard < 600 && out.length <= MAX_TICKS; guard++) {
    const t = Date.UTC(y, m, 1) / 60000;
    if (t > t1 + 1e-9) break;
    if (t >= t0 - 1e-9 && m % every === 0) out.push({ t, text: ROMAN[m] });
    if (++m === 12) [m, y] = [0, y + 1];
  }
  return out;
}

/** The labelled ticks: the smallest step of rule 2 that gives at most 10 ticks. */
export function timelineTicks(a: TimelineAxis): TimelineTick[] {
  if (a.kind === "absolute") {
    for (const step of ABS_STEPS) {
      // minute and hour steps divide a day, so multiples since 1970 fall on the clock; day steps start at a midnight.
      const first = step < DAY ? Math.ceil(a.t0 / step - 1e-9) * step : Math.ceil(a.t0 / DAY - 1e-9) * DAY;
      const text = step < DAY ? (t: number) => hhmm(((t % DAY) + DAY) % DAY) : (t: number) => String(new Date(t * 60000).getUTCDate());
      const ticks = ticksEvery(a.t0, a.t1, step, first, text);
      if (ticks.length <= MAX_TICKS) return ticks;
    }
    for (const every of MONTH_STEPS) {
      const ticks = monthTicks(a.t0, a.t1, every);
      if (ticks.length <= MAX_TICKS) return ticks;
    }
    return monthTicks(a.t0, a.t1, 12).slice(0, MAX_TICKS);
  }
  const unit = a.unit ?? "day";
  const base = REL_STEPS[unit] ?? REL_STEPS.day;
  const text = (t: number) =>
    unit === "week" ? `mg ${fmtNum(t)}` : unit === "month" ? `bln ${fmtNum(t)}` : unit === "minute" ? hhmm(t) : unit === "hour" ? hhmm(t * 60) : fmtNum(t);
  for (let decade = 1; decade < 1e15; decade *= 10) {
    for (const s of decade === 1 ? base : [1, 2, 5].map((k) => k * decade * 5)) {
      const ticks = ticksEvery(a.t0, a.t1, s, Math.ceil(a.t0 / s - 1e-9) * s, text);
      if (ticks.length <= MAX_TICKS) return ticks;
    }
  }
  return [];
}

/** The axis caption (rule 2): absolute "<first month> <year> · waktu <zone>", relative "<unit> sejak <origin>". */
export function timelineCaption(ax: DiagramTimeAxis, a: TimelineAxis): string {
  if (a.kind === "absolute") {
    const d = new Date(a.t0 * 60000);
    return `${MONTH_ID[d.getUTCMonth()]} ${d.getUTCFullYear()} · waktu ${ax.zone ?? ""}`.trimEnd();
  }
  return `${UNIT_ID[a.unit ?? ""] ?? a.unit ?? ""} sejak ${ax.origin ?? ""}`.trim();
}
