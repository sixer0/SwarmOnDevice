/**
 * Swarm 1.3.7 row 80 (D1; SD N-04..N-06, RC-11, SEC R-11): the person is told once when a mission is done, waits for
 * them, or was reopened from chat. Renderer only: the existing `platform.notify` (desktop: skipped while the window is
 * focused), gated by `settings.notifications.agent`, fed by the mission list that row 138 keeps polling with the map
 * closed. No toast, no new setting, no main-process path (SD-11; row 41 dropped).
 *
 * - `missionAlertEdges` (pure): compares two lists. The first list after mount and the first sight of a mission emit
 *   nothing, so a reload never re-fires old transitions.
 * - The store (`localStorage["swarm.missionAlerts.v1"]`, newest 200 keys, key -> time) dedupes across windows:
 *   `<mission>|done`, `<mission>|<requestId>`, `<mission>|reopened|<n>`.
 * - The app sees no extension sequence (RC-11 names `<extension seq>`), so `<n>` is a generation counted from the store:
 *   each reopen ends one done generation and the next done is `<mission>|done|<n>`. A second window that sees the same
 *   reopen finds a reopen key written in the last RECENT_MS and stays silent. A reopen no window saw is caught up
 *   silently when a window lists the mission not done and its done key is older than RECENT_MS.
 */
import { createEffect, untrack, type Accessor } from "solid-js"
import type { MissionGetWire, MissionOption, MissionStatus, MissionVM } from "./mission-model"
import type { MissionSource } from "./mission-poll"
import { deliverableLinks, latestLinks, missionFinalFile, newestFinalFile } from "./mission-deliverables-model"

/** @internal test seam */
export const MISSION_ALERTS_KEY = "swarm.missionAlerts.v1"
/** @internal test seam */
export const MISSION_ALERTS_MAX = 200
/** SEC 3.10 (`n09_title_truncated`): the agent-written title is cut to 80 characters in a notice. */
/** @internal test seam */
export const MISSION_ALERT_TITLE_MAX = 80
/** Longer than one list interval (DISCOVER_MS 15 s, plus decisions-mode reuse) with slack. */
const MISSION_ALERT_RECENT_MS = 60_000

type MissionAlertKind = "done" | "waiting" | "reopened"
type MissionAlertEdge = {
  kind: MissionAlertKind
  mission: string
  title: string
  /** waiting: open requests now; done: filled by the alerter from the mission model (0 when not loaded) */
  count: number
  /** waiting: the request ids that are new in this list */
  requests: string[]
}
type MissionAlertSeen = Map<string, { status: MissionStatus; requests: string[] }>

type MissionAlertTextKey =
  | "notification.mission.done.title"
  | "notification.mission.done.description"
  | "notification.mission.waiting.title"
  | "notification.mission.waiting.description"
  | "notification.mission.reopened.title"
  | "notification.mission.reopened.description"

/** @internal test seam */
export function missionAlertSnapshot(options: readonly MissionOption[]): MissionAlertSeen {
  return new Map(options.map((option) => [option.id, { status: option.status, requests: [...(option.requests ?? [])] }]))
}

/** SD N-04 + RC-11. `prev` undefined = the first list after mount: nothing. */
/** @internal test seam */
export function missionAlertEdges(prev: MissionAlertSeen | undefined, next: readonly MissionOption[]): MissionAlertEdge[] {
  if (!prev) return []
  const edges: MissionAlertEdge[] = []
  for (const option of next) {
    const was = prev.get(option.id)
    if (!was) continue
    const base = { mission: option.id, title: option.title, count: 0, requests: [] as string[] }
    if (option.status === "done" && was.status !== "done") edges.push({ kind: "done", ...base })
    if (was.status === "done" && option.status === "draft") edges.push({ kind: "reopened", ...base })
    const requests = option.requests ?? []
    const fresh = requests.filter((id) => !was.requests.includes(id))
    if (fresh.length > 0) edges.push({ kind: "waiting", ...base, count: requests.length, requests: fresh })
  }
  return edges
}

/** Plain text, one line, at most MISSION_ALERT_TITLE_MAX characters (control and format characters removed). */
/** @internal test seam */
export function alertTitle(title: string): string {
  const flat = title
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  const chars = Array.from(flat)
  return chars.length <= MISSION_ALERT_TITLE_MAX ? flat : chars.slice(0, MISSION_ALERT_TITLE_MAX - 1).join("") + "…"
}

/**
 * Done notice facts from the row 79 model, when this window holds the done mission: the number of final Studio files
 * present in their latest revision, and the absolute path of the one the header names. Otherwise 0 and no path.
 */
/** @internal test seam */
export function missionDoneFacts(
  mission: Pick<MissionVM, "id" | "deliverables"> | null | undefined,
  id: string,
  directory?: string,
  sessionDirectory: string | undefined = directory,
): { count: number; path: string | undefined } {
  if (!mission || mission.id !== id) return { count: 0, path: undefined }
  const count = mission.deliverables.filter(
    (d) =>
      (d.origin ?? "studio") === "studio" &&
      d.status === "final" &&
      latestLinks(deliverableLinks(d.projectFiles, directory, sessionDirectory)).some((link) => link.present),
  ).length
  const path = missionFinalFile(mission, directory, sessionDirectory)?.link.openAbsPath ?? undefined
  return { count, path }
}

// ── Row 80b (C44, C80-2 follow-up): the done facts from one `studio_mission_get` when the window holds no model

type MissionDoneFacts = { count: number; path?: string }
/** Row 66 host `FinalFileWire` (the fields the notice reads). Typed here: mission-model.ts does not carry it. */
type MissionFinalFileWire = { documentId: string; format: "PDF" | "DOCX" | "HTML"; absolutePath: string }
/** A get answer; `finalFiles` is row 66's key (absent while the desktop client picks only the 1.3.6 keys). */
type MissionGetWithFinalFiles = MissionGetWire & { finalFiles?: unknown }

/**
 * Row 66 safe path: one plain line, no markup or control characters; plus absolute (POSIX or drive).
 * 1.3.8 row 96 (SR-8): held equal to DS `SAFE_REL_PATH` (datum-studio/src/mcp-host/safe-path.ts) by
 * rel138-sr8-safe-path.test.ts; the app never imports datum-studio at run time, so this stays a literal.
 * @internal test seam
 */
export const FINAL_PATH_SAFE = /^[A-Za-z0-9 _.,()@:/\\-]{1,512}$/
const FINAL_PATH_ABSOLUTE = /^(\/|[A-Za-z]:[\\/])/
const FINAL_FORMATS = ["PDF", "DOCX", "HTML"] as const
const MISSION_ALERT_GET_TIMEOUT_MS = 20_000

const isFinalFile = (v: unknown): v is MissionFinalFileWire => {
  if (!v || typeof v !== "object") return false
  const f = v as Record<string, unknown>
  return typeof f.documentId === "string" && typeof f.absolutePath === "string" && FINAL_FORMATS.includes(f.format as never)
}

/**
 * The get's final files: the host's `finalFiles` when it is a list, else the same rule as the host's `finalFilesOf`
 * over `deliverables[].projectFiles` (latest, present, not `changed` (4.1.7, as the host and `missionFinalFile`), with an absolute path; one per format; PDF, DOCX, HTML).
 */
function missionFinalFilesOf(get: MissionGetWithFinalFiles): MissionFinalFileWire[] {
  if (Array.isArray(get.finalFiles)) return get.finalFiles.filter(isFinalFile)
  return (get.deliverables ?? []).flatMap((d) =>
    FINAL_FORMATS.flatMap((format): MissionFinalFileWire[] => {
      const f = (d.projectFiles ?? []).find((p) => p.format === format && p.latest && p.present && p.changed !== true && typeof p.absolutePath === "string")
      return f?.absolutePath ? [{ documentId: d.documentId, format, absolutePath: f.absolutePath }] : []
    }),
  )
}

/**
 * Done notice facts from a get: count = final Studio deliverables with a present latest-revision copy (the row 79
 * count); path = the newest final file (`newestFinalFile`, the header's rule; finalFiles[0] in the host's order) when
 * it is a safe absolute path, else none (never another revision, never a lookup).
 */
/** @internal test seam */
export function missionDoneFactsOfGet(get: MissionGetWithFinalFiles): MissionDoneFacts {
  const count = (get.deliverables ?? []).filter(
    (d) => d.final === true && (d.projectFiles ?? []).some((p) => p.latest && p.present),
  ).length
  // Row 123-B (SR-3): the header's rule (`newestFinalFile`), so header and notice name the same, newest file.
  const first = newestFinalFile(missionFinalFilesOf(get))?.absolutePath
  const path = first && FINAL_PATH_SAFE.test(first) && FINAL_PATH_ABSOLUTE.test(first) ? first : undefined
  return path ? { count, path } : { count }
}

/** The alerter's `fetchDone` over the existing mission client (no new host tool): one get, no folder lookups. */
/** @internal test seam */
export function missionDoneFetcher(source: Pick<MissionSource, "get">) {
  return async (mission: string): Promise<MissionDoneFacts | undefined> => {
    try {
      const got = await source.get({ mission })
      return got.ok ? missionDoneFactsOfGet(got.data) : undefined
    } catch {
      return undefined
    }
  }
}

// ── Store (SD N-06)

type MissionAlertStore = {
  /** key -> time it was notified (or recorded silently) */
  read(): Record<string, number>
  add(keys: readonly string[], at: number): void
}
type StorageLike = { getItem(key: string): string | null; setItem(key: string, value: string): void }

/** @internal test seam */
export function storageAlertStore(storage: StorageLike | undefined): MissionAlertStore {
  const read = (): Record<string, number> => {
    try {
      const raw = storage?.getItem(MISSION_ALERTS_KEY)
      if (!raw) return {}
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
      const out: Record<string, number> = {}
      for (const [key, value] of Object.entries(parsed)) if (typeof value === "number" && Number.isFinite(value)) out[key] = value
      return out
    } catch {
      return {}
    }
  }
  return {
    read,
    add(keys, at) {
      if (keys.length === 0) return
      const all = { ...read() }
      for (const key of keys) all[key] = at
      const kept = Object.entries(all)
        .map(([key, value], order) => ({ key, value, order }))
        .sort((a, b) => b.value - a.value || b.order - a.order)
        .slice(0, MISSION_ALERTS_MAX)
      try {
        storage?.setItem(MISSION_ALERTS_KEY, JSON.stringify(Object.fromEntries(kept.map((e) => [e.key, e.value]))))
      } catch {
        // Blocked or full storage: the notice was shown; only the cross-window dedupe is lost.
      }
    },
  }
}

/** @internal test seam */
export function memoryAlertStore(): MissionAlertStore {
  const data = new Map<string, string>()
  return storageAlertStore({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) })
}

function localAlertStore(): MissionAlertStore {
  try {
    return storageAlertStore(typeof localStorage === "undefined" ? undefined : localStorage)
  } catch {
    return storageAlertStore(undefined)
  }
}

// ── Keys and generations

const doneKey = (mission: string, gen: number) => (gen === 0 ? `${mission}|done` : `${mission}|done|${gen}`)
const reopenPrefix = (mission: string) => `${mission}|reopened|`
const reopenKey = (mission: string, gen: number) => `${reopenPrefix(mission)}${gen}`
const waitKey = (mission: string, request: string) => `${mission}|${request}`

/** The current done generation: one past the highest reopen key of the mission, 0 when none. */
function generation(mission: string, rec: Record<string, number>) {
  const prefix = reopenPrefix(mission)
  let gen = 0
  for (const key of Object.keys(rec)) {
    if (!key.startsWith(prefix)) continue
    const n = Number(key.slice(prefix.length))
    if (Number.isInteger(n) && n >= 0) gen = Math.max(gen, n + 1)
  }
  return gen
}

function recentReopen(mission: string, rec: Record<string, number>, at: number) {
  const prefix = reopenPrefix(mission)
  return Object.entries(rec).some(([key, time]) => key.startsWith(prefix) && at - time < MISSION_ALERT_RECENT_MS)
}

// ── Alerter (SD N-05; the Solid hook below drives it)

type MissionAlertNotify = (title: string, description: string, onClick: () => void) => void
type MissionAlertT = (key: MissionAlertTextKey, params?: Record<string, string | number>) => string

/** @internal test seam */
export function createMissionAlerter(input: {
  enabled: () => boolean
  notify: MissionAlertNotify
  t: MissionAlertT
  /** the notice was clicked: show this mission (session map, Agents view) */
  open: (mission: string) => void
  store: MissionAlertStore
  now?: () => number
  /**
   * Row 80b: done facts when `extras.done` has none for the mission (no model loaded, map closed). Called once per
   * done transition (after the dedupe key is recorded); a failure or no answer within `fetchTimeoutMs` sends the
   * notice without a path. Never retried.
   */
  fetchDone?: (mission: string) => Promise<MissionDoneFacts | undefined>
  fetchTimeoutMs?: number
}) {
  let prev: MissionAlertSeen | undefined
  const now = input.now ?? (() => Date.now())
  const fetchDone = input.fetchDone
  const fetchFacts = (mission: string) =>
    new Promise<MissionDoneFacts | undefined>((resolve) => {
      const timer = setTimeout(() => resolve(undefined), input.fetchTimeoutMs ?? MISSION_ALERT_GET_TIMEOUT_MS)
      const done = (facts: MissionDoneFacts | undefined) => {
        clearTimeout(timer)
        resolve(facts)
      }
      try {
        fetchDone!(mission).then(done, () => done(undefined))
      } catch {
        done(undefined)
      }
    })

  const send = (edge: MissionAlertEdge, extra?: string) => {
    const title = alertTitle(edge.title)
    const params: Record<string, string | number> = edge.kind === "reopened" ? { title } : { title, count: edge.count }
    const description = input.t(`notification.mission.${edge.kind}.description`, params)
    input.notify(input.t(`notification.mission.${edge.kind}.title`), extra ? `${description}\n${extra}` : description, () =>
      input.open(edge.mission),
    )
  }

  return {
    /** The first call after creation or reset() only records what it sees. */
    update(options: readonly MissionOption[], extras?: { done?: (mission: string) => MissionDoneFacts | undefined }) {
      const was = prev
      const edges = missionAlertEdges(was, options)
      prev = missionAlertSnapshot(options)
      if (!input.enabled()) return
      const rec = input.store.read()
      const at = now()
      const add: string[] = []
      const record = (key: string) => {
        rec[key] = at
        add.push(key)
      }
      const reopened = new Set<string>()
      for (const edge of edges) {
        if (edge.kind === "done") {
          const key = doneKey(edge.mission, generation(edge.mission, rec))
          if (rec[key] !== undefined) continue
          record(key)
          const facts = extras?.done?.(edge.mission)
          if (facts || !fetchDone) {
            send({ ...edge, count: facts?.count ?? 0 }, facts?.path)
            continue
          }
          // Row 80b: no model of this mission here; the key is recorded above, so this get runs once per transition.
          void fetchFacts(edge.mission).then((got) => {
            if (!input.enabled()) return
            send({ ...edge, count: got?.count ?? 0 }, got?.path)
          })
        } else if (edge.kind === "reopened") {
          reopened.add(edge.mission)
          if (recentReopen(edge.mission, rec, at)) continue
          const gen = generation(edge.mission, rec)
          // The done this reopen ends may not be recorded (setting off then): record it so the generation moves on.
          if (rec[doneKey(edge.mission, gen)] === undefined) record(doneKey(edge.mission, gen))
          record(reopenKey(edge.mission, gen))
          send(edge)
        } else {
          const keys = edge.requests.map((request) => waitKey(edge.mission, request))
          if (keys.every((key) => rec[key] !== undefined)) continue
          keys.forEach(record)
          send(edge)
        }
      }
      // A done generation that has ended without a notice (left done for running, or a reopen no window saw).
      for (const option of options) {
        if (option.status === "done" || reopened.has(option.id)) continue
        const gen = generation(option.id, rec)
        const done = rec[doneKey(option.id, gen)]
        if (done === undefined) continue
        if (was?.get(option.id)?.status === "done" || at - done >= MISSION_ALERT_RECENT_MS) record(reopenKey(option.id, gen))
      }
      input.store.add(add, at)
    },
    /** Directory change: the next list seeds again. */
    reset() {
      prev = undefined
    },
  }
}

/**
 * SD N-05: mounted in session.tsx beside createMissionControl. Runs on every published list (`listed`), whatever
 * the poll mode; the poll itself stops when notifications are off and the map is closed (row 138).
 */
export function useMissionAlerts(input: {
  state: { readonly options: MissionOption[]; readonly listed: boolean; readonly mission: MissionVM | null; readonly deliverablesFolder?: string }
  directory: Accessor<string | undefined>
  enabled: Accessor<boolean>
  notify: (title: string, description: string, onClick: () => void) => Promise<void> | void
  t: MissionAlertT
  open: (mission: string) => void
  store?: MissionAlertStore
  /**
   * Row 80b: the mission client (`missionSourceOf(platform)`, the same IPC path the poller uses). A done mission this
   * window holds no model of is read with one get for the notice's final-file path. Absent = no path line (row 80).
   */
  source?: Pick<MissionSource, "get">
}) {
  const alerter = createMissionAlerter({
    fetchDone: input.source ? missionDoneFetcher(input.source) : undefined,
    enabled: () => untrack(input.enabled),
    notify: (title, description, onClick) => {
      try {
        void Promise.resolve(input.notify(title, description, onClick)).catch(() => undefined)
      } catch {
        // A platform without notifications: nothing to show.
      }
    },
    t: input.t,
    open: input.open,
    store: input.store ?? localAlertStore(),
  })
  let directory: string | undefined
  createEffect(() => {
    const dir = input.directory()
    const listed = input.state.listed
    // Deep read so a status or request change re-runs the effect (the store is reconciled in place).
    const options = input.state.options.map((o) => ({ ...o, requests: [...(o.requests ?? [])] }))
    untrack(() => {
      if (dir !== directory) {
        directory = dir
        alerter.reset()
      }
      if (!listed) return
      alerter.update(options, {
        // Row 80b: undefined (not loaded here) lets the alerter read the mission once through `source`.
        done: (id) =>
          input.state.mission?.id === id
            ? missionDoneFacts(input.state.mission, id, input.state.deliverablesFolder ?? dir, dir)
            : undefined,
      })
    })
  })
  return alerter
}
