/**
 * Swarm 1.3.7 row 59 (spec B1 section 9, B6; OQ-13; OQ-14; SEC 3.5): one holder per mission id.
 *
 * Pure and read-only. Nothing here writes to the store; the wiring into `create` (the MISSION_ID_TAKEN check at
 * mission-store.ts `create`) is row 100.
 *
 * Holder: the session with `role = 'controller'` linked most recently, else the `ref` of the mission's first `session`
 * event (the creator). `seenAt` = that session's `mission_session.time_linked`, which every write carrying the
 * session refreshes. No new column (0012 adds none for B6).
 *
 * A caller owns the mission when it is the holder session, or a descendant of it. `callerParent` is the DIRECT parent
 * (row 134 ruling, file_requests line 3), so a grandchild is recognised only by walking the parent chain through an
 * injected `parentOf` resolver, bounded by LEASE_PARENT_WALK_MAX and cycle-safe. `ParentMemo` is a bounded in-memory
 * resolver the host can feed from the `_meta` of each call it sees (row 100 / 135 decide whether to use it).
 *
 * Security (SEC 3.5, F-0): `callerParent` is an honest-client signal. A forged value can at most make `create` a
 * no-op reply, which is why a reuse result is plain data and nothing in this module writes. Stale (6 h, OQ-13) is
 * display only; other root sessions are not refused writes (OQ-14, a 1.3.8 candidate).
 */
import type { MissionReader } from "./mission-store.ts"
import { MISSION_LEASE_STALE_MS } from "./plan-rules.ts"
import type { MissionStatus, SessionClient, SessionLink, SessionRole } from "./types.ts"

export { MISSION_LEASE_STALE_MS }

/** Ancestors examined above the caller: depth 1 = the direct parent. A design value (no data source). */
/** @internal test seam */
export const LEASE_PARENT_WALK_MAX = 8
/** Sessions a ParentMemo remembers before it forgets the oldest. */
/** @internal test seam */
export const LEASE_PARENT_MEMO_MAX = 4096

interface MissionHolder {
  client: SessionClient
  session: string
  role?: SessionRole
  /** epoch ms: mission_session.time_linked of the holder (falls back to its `session` event time). */
  seenAt: number
  source: "controller" | "creator"
}

/** Direct parent of a session, or undefined when unknown. */
type ParentOf = (session: string) => string | undefined

interface LeaseCaller {
  /** The calling session as the host knows it (opts.session); undefined = caller unknown. */
  callerSession?: SessionLink
  /** Direct parent session id from `_meta["studio/callerParent"]` (MissionWriteOptions.callerParent). */
  callerParent?: string
  /** Resolver for ancestors above the direct parent. */
  parentOf?: ParentOf
}

interface HolderMatch {
  own: boolean
  via: "session" | "parent" | "ancestor" | null
  /** 0 = the holder itself (or no match), 1 = direct parent, 2+ = ancestor. */
  depth: number
}

/** The holder of `mission`, or null when the mission has no session link and no `session` event (or does not exist). */
/** @internal test seam */
export function readMissionHolder(r: MissionReader, mission: string): MissionHolder | null {
  const ctrl = r.get<{ client: SessionClient; ref: string; tl: number }>(
    "SELECT client, session_ref AS ref, time_linked AS tl FROM mission_session WHERE mission_id = ? AND role = 'controller' ORDER BY time_linked DESC, session_ref DESC LIMIT 1",
    [mission],
  )
  if (ctrl) return { client: ctrl.client, session: ctrl.ref, role: "controller", seenAt: ctrl.tl, source: "controller" }

  const ev = r.get<{ detail: string | null; t: number }>("SELECT detail, time_created AS t FROM mission_event WHERE mission_id = ? AND verb = 'session' ORDER BY seq LIMIT 1", [mission])
  if (!ev?.detail) return null
  let d: { client?: unknown; ref?: unknown }
  try {
    d = JSON.parse(ev.detail) as { client?: unknown; ref?: unknown }
  } catch {
    return null
  }
  if ((d.client !== "swarm" && d.client !== "claude") || typeof d.ref !== "string" || d.ref.length === 0) return null
  const link = r.get<{ role: SessionRole | null; tl: number }>("SELECT role, time_linked AS tl FROM mission_session WHERE mission_id = ? AND client = ? AND session_ref = ?", [mission, d.client, d.ref])
  return { client: d.client, session: d.ref, ...(link?.role ? { role: link.role } : {}), seenAt: link?.tl ?? ev.t, source: "creator" }
}

/** OQ-13: stale when not seen for more than MISSION_LEASE_STALE_MS. Display only. */
/** @internal test seam */
export function holderStale(holder: Pick<MissionHolder, "seenAt">, now: number, staleMs: number = MISSION_LEASE_STALE_MS): boolean {
  return now - holder.seenAt > staleMs
}

/** Whether the caller is the holder or a descendant of it (bounded, cycle-safe walk). */
/** @internal test seam */
export function matchHolder(holder: MissionHolder | null, caller: LeaseCaller): HolderMatch {
  const none: HolderMatch = { own: false, via: null, depth: 0 }
  if (!holder) return none
  const s = caller.callerSession
  if (s && s.client === holder.client && s.ref === holder.session) return { own: true, via: "session", depth: 0 }
  // callerParent is a Swarm `_meta` value: it names a Swarm session, never a claude-client holder.
  if (holder.client !== "swarm" || typeof caller.callerParent !== "string" || caller.callerParent.length === 0) return none
  const seen = new Set<string>(s?.ref ? [s.ref] : [])
  let p: string | undefined = caller.callerParent
  for (let depth = 1; depth <= LEASE_PARENT_WALK_MAX && p; depth++) {
    if (p === holder.session) return { own: true, via: depth === 1 ? "parent" : "ancestor", depth }
    if (seen.has(p)) return none
    seen.add(p)
    if (!caller.parentOf || depth === LEASE_PARENT_WALK_MAX) break
    try {
      const next: unknown = caller.parentOf(p)
      p = typeof next === "string" && next.length > 0 ? next : undefined
    } catch {
      return none
    }
  }
  return none
}

interface LeaseHolderDetails {
  session: string
  /** ISO time of the holder's last activity (`seenAt`). */
  "lastSeen": string
  stale: boolean
}

type LeaseResult =
  | { kind: "reuse"; via: "session" | "parent" | "ancestor"; depth: number; holder: MissionHolder; status: MissionStatus; rows: number }
  | { kind: "taken"; code: "MISSION_ID_TAKEN"; details: { mission: string; holder: LeaseHolderDetails | null } }

/**
 * The B6 decision on `create` with an id that exists. Reads only. `reuse` = reply with buildReuseReply and write
 * nothing; `taken` = refuse with MISSION_ID_TAKEN and `details`.
 */
export function leaseOnCreate(r: MissionReader, input: LeaseCaller & { mission: string; now: number }): LeaseResult {
  const holder = readMissionHolder(r, input.mission)
  const m = matchHolder(holder, input)
  if (holder && m.own && m.via) {
    const st = r.get<{ status: MissionStatus }>("SELECT status FROM mission WHERE id = ?", [input.mission])
    const live = r.get<{ n: number }>("SELECT count(*) AS n FROM mission_row WHERE mission_id = ? AND status <> 'dropped'", [input.mission])
    if (st) return { kind: "reuse", via: m.via, depth: m.depth, holder, status: st.status, rows: live?.n ?? 0 }
  }
  return {
    kind: "taken",
    code: "MISSION_ID_TAKEN",
    details: {
      mission: input.mission,
      holder: holder ? { session: holder.session, "lastSeen": new Date(holder.seenAt).toISOString(), stale: holderStale(holder, input.now) } : null,
    },
  }
}

interface ReuseReply {
  id: string
  status: MissionStatus
  rows: number
  waves: Array<{ wave: number; rows: string[] }>
  reused: true
  /** The top-level fields the caller sent, none of which were applied. */
  ignored: string[]
}

/** Spec B1 9 reuse reply. `waves` come from the caller (mission-store computes them from the graph). */
export function buildReuseReply(a: { id: string; status: MissionStatus; rows: number; waves: Array<{ wave: number; rows: string[] }>; input: unknown }): ReuseReply {
  const ignored = a.input && typeof a.input === "object" && !Array.isArray(a.input) ? Object.keys(a.input).sort() : []
  return { id: a.id, status: a.status, rows: a.rows, waves: a.waves, reused: true, ignored }
}

/** Spec B1 9 reuse text. */
export function reuseText(id: string, status: MissionStatus): string {
  return `mission ${id} exists and is yours (${status}); nothing was changed. Continue with studio_mission_get, add rows with studio_mission_update_row.`
}

/**
 * A bounded memory of (session -> direct parent) pairs seen in call `_meta`. The first observation of a session wins
 * (a session's parent never changes, and a later forged value cannot rewrite it); self-parents and empty ids are
 * ignored; past `max` entries the oldest is forgotten. In-memory only: nothing is stored.
 */
export class ParentMemo {
  private readonly map = new Map<string, string>()
  private readonly max: number
  constructor(max: number = LEASE_PARENT_MEMO_MAX) {
    this.max = Math.max(1, Math.floor(max))
  }
  observe(session: string, parent: string | undefined): void {
    if (typeof session !== "string" || session.length === 0) return
    if (typeof parent !== "string" || parent.length === 0 || parent === session) return
    if (this.map.has(session)) return
    if (this.map.size >= this.max) {
      const oldest = this.map.keys().next().value
      if (oldest !== undefined) this.map.delete(oldest)
    }
    this.map.set(session, parent)
  }
  readonly parentOf: ParentOf = (session) => this.map.get(session)
  get size(): number {
    return this.map.size
  }
}
