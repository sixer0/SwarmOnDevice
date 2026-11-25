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
 * Security (SEC 3.5, F-0): on `create`, `callerParent` is an honest-client signal. A forged value can at most make
 * `create` a no-op reply, which is why a reuse result is plain data and nothing in this module writes; create never
 * takes a mission over.
 *
 * 1.3.8 (OQ-14 closed, spec MC 2): a mission held by a Swarm root session refuses writes from any other root session
 * and its subagents (`leaseOnWrite`, MISSION_HELD). Ownership on a write rests on the R-16 caller proof
 * (`callerProven === true`): an unproven call, and every claude call, is refused `caller-unproven` on a Swarm-held
 * mission. The holder hands over in two ways only: after MISSION_LEASE_STALE_MS (6 h) without activity the next proven
 * root session that writes takes it, or the person answers `handover-accept` on the card (attested Mission Control).
 * mission-store.ts (row 92b) runs the decision before every write and applies the link rule, the holder refresh and
 * the handover events; this module still writes nothing.
 */
import type { MissionReader } from "./mission-store.ts"
import { MISSION_LEASE_STALE_MS } from "./plan-rules.ts"
import { MISSION_HELD_REASONS } from "../errors.ts"
import type { MissionStatus, MissionWriteOptions, SessionClient, SessionLink, SessionRole } from "./types.ts"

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

/** OQ-13: stale when not seen for more than MISSION_LEASE_STALE_MS (1.3.8: a stale holder hands over to the next proven root writer). */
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
  lastSeen: string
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
      holder: holder ? { session: holder.session, lastSeen: new Date(holder.seenAt).toISOString(), stale: holderStale(holder, input.now) } : null,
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

/**
 * 1.3.8 row 92a (spec MC 2.3; RC-9): feed the memo only from a proven call (`callerProven === true`). The memo keeps
 * the first observation of a session, so an unproven (forgeable) parent must never be memoised: it could plant a wrong
 * parent for a real session id and lock that session's descendants out. Trusted code (`undefined`) is not observed.
 */
/** @internal test seam */
export function observeProvenCaller(memo: ParentMemo, opts: Pick<MissionWriteOptions, "session" | "callerParent" | "callerProven"> | undefined): void {
  if (opts?.callerProven !== true || opts.session?.client !== "swarm") return
  memo.observe(opts.session.ref, opts.callerParent)
}

type MissionHeldReason = (typeof MISSION_HELD_REASONS)[number]

/** Spec MC 2.8: `details` of a MISSION_HELD refusal. */
interface MissionHeldDetails {
  mission: string
  holder: LeaseHolderDetails
  reason: MissionHeldReason
  /** "card" for other-root-session (the person may hand it over), null for caller-unproven (the card cannot help). */
  handover: "card" | null
  /** ISO time from which the stale handover is possible (seenAt + MISSION_LEASE_STALE_MS). */
  staleAt: string
  /** The open handover request id, when one exists. */
  request?: string
}

/**
 * How the accepted write may link the caller's session (92b applies it):
 * - `as-sent`: 1.3.7 linking rules (not held, or trusted code);
 * - `holder-keeps`: the holder's own link never lowers its role (a role other than controller is ignored);
 * - `no-controller`: the link never carries role controller (replaced by `driver`): a descendant, or the attested person;
 * - `force-controller`: the stale handover links the caller as controller, so it becomes the holder;
 * - `unlinked`: the handover request does not link the caller.
 */
type LeaseLinkRule = "as-sent" | "holder-keeps" | "no-controller" | "force-controller" | "unlinked"

type LeaseWriteResult =
  | {
      kind: "accept"
      effect: "trusted" | "attested" | "unheld" | "holder" | "descendant" | "stale-handover" | "handover-request"
      link: LeaseLinkRule
      holder: MissionHolder | null
      /** true for a descendant's write: the holder's time_linked is refreshed so a root working through subagents stays active. */
      refreshHolder: boolean
      /** stale-handover only: how long the old holder had been idle. */
      idleMs?: number
    }
  | { kind: "refuse"; code: "MISSION_HELD"; details: MissionHeldDetails }

interface LeaseWriteInput {
  mission: string
  now: number
  opts: MissionWriteOptions | undefined
  /** Resolver for ancestors above the direct parent (the proven-only ParentMemo). */
  parentOf?: ParentOf
  /** Set when this write is a handover request (spec MC 2.7): the session named in its `mission_handover session=` context. */
  handoverRequestFor?: string
  /** The open handover request of this mission, if any (92b reads it); a second request is refused with its id. */
  openRequest?: string
  staleMs?: number
}

/**
 * 1.3.8 row 92a (H138-12, spec MC 2.3): the nine-rule lease decision for a write to an existing mission. Pure and
 * read-only: nothing here writes; 92b calls it before the first mutation of every write and applies `link`,
 * `refreshHolder` and the stale-handover event. Rules, in order:
 * 1 trusted code (`opts` or `opts.callerProven` undefined) -> accept; 2 attested Mission Control -> accept, never holder;
 * 3 not held (no holder, holder not swarm, mission missing or done/cancelled) -> accept; 4 unproven caller or no
 * caller session -> MISSION_HELD caller-unproven; 5 the holder -> accept; 6 a proven descendant -> accept, refresh
 * the holder; 7 holder stale and the caller a root -> stale handover; 8 the caller's own handover request (proven root,
 * none open) -> accept unlinked; 9 otherwise -> MISSION_HELD other-root-session.
 */
export function leaseOnWrite(r: MissionReader, input: LeaseWriteInput): LeaseWriteResult {
  const opts = input.opts
  const accept = (effect: Extract<LeaseWriteResult, { kind: "accept" }>["effect"], link: LeaseLinkRule, holder: MissionHolder | null, extra: { refreshHolder?: boolean; idleMs?: number } = {}): LeaseWriteResult => ({
    kind: "accept",
    effect,
    link,
    holder,
    refreshHolder: extra.refreshHolder ?? false,
    ...(extra.idleMs !== undefined ? { idleMs: extra.idleMs } : {}),
  })
  if (!opts || opts.callerProven === undefined) return accept("trusted", "as-sent", null)
  if (opts.attested === true) return accept("attested", "no-controller", null)

  const holder = readMissionHolder(r, input.mission)
  const st = r.get<{ status: MissionStatus }>("SELECT status FROM mission WHERE id = ?", [input.mission])
  if (!holder || holder.client !== "swarm" || !st || st.status === "done" || st.status === "cancelled") return accept("unheld", "as-sent", holder)

  const staleMs = input.staleMs ?? MISSION_LEASE_STALE_MS
  const refuse = (reason: MissionHeldReason): LeaseWriteResult => ({
    kind: "refuse",
    code: "MISSION_HELD",
    details: {
      mission: input.mission,
      holder: { session: holder.session, lastSeen: new Date(holder.seenAt).toISOString(), stale: holderStale(holder, input.now, staleMs) },
      reason,
      handover: reason === "other-root-session" ? "card" : null,
      staleAt: new Date(holder.seenAt + staleMs).toISOString(),
      ...(input.openRequest ? { request: input.openRequest } : {}),
    },
  })

  const caller = opts.session
  // C-4: a claude session is never proven, whatever the flag says.
  if (opts.callerProven !== true || !caller || caller.client !== "swarm" || !caller.ref) return refuse("caller-unproven")

  const m = matchHolder(holder, { callerSession: caller, callerParent: opts.callerParent, parentOf: input.parentOf })
  if (m.own && m.via === "session") return accept("holder", "holder-keeps", holder)
  if (m.own) return accept("descendant", "no-controller", holder, { refreshHolder: true })

  const root = typeof opts.callerParent !== "string" || opts.callerParent.length === 0
  if (root && holderStale(holder, input.now, staleMs)) return accept("stale-handover", "force-controller", holder, { idleMs: input.now - holder.seenAt })
  if (root && input.handoverRequestFor === caller.ref && !input.openRequest) return accept("handover-request", "unlinked", holder)
  return refuse("other-root-session")
}
