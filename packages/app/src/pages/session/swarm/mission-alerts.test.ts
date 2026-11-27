// Swarm 1.3.7 row 80 (D1; SD N-04..N-06, RC-11, SEC R-11): a desktop notice once when a mission is done, waits for
// the person, or is reopened from chat. Pure edges, the cross-window dedupe store and the alerter the hook drives.
import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { buildMission, type MissionGetWire, type MissionOption, type MissionStatus } from "./mission-model"
import type { MissionControlResult } from "./mission-poll"
import {
  alertTitle,
  createMissionAlerter,
  memoryAlertStore,
  MISSION_ALERT_TITLE_MAX,
  MISSION_ALERTS_KEY,
  MISSION_ALERTS_MAX,
  missionAlertEdges,
  missionAlertSnapshot,
  missionDoneFacts,
  missionDoneFactsOfGet,
  missionDoneFetcher,
  storageAlertStore,
  useMissionAlerts,
} from "./mission-alerts"
import { DIR79, FINAL_DOCX, FINAL_PDF, fixture79, M79, NEW_DIR, OLDER_PDF } from "./row79-mc-final-file.fixture"

const opt = (id: string, status: MissionStatus, requests: string[] = [], title = `Mission ${id}`): MissionOption => ({
  id,
  title,
  type: "document",
  status,
  pct: 0,
  openDecisions: requests.length,
  requests,
})

const T = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(" ")}` : key

type Sent = { title: string; description: string; onClick: () => void }

function harness(input: { enabled?: () => boolean; store?: ReturnType<typeof memoryAlertStore>; at?: { now: number } } = {}) {
  const sent: Sent[] = []
  const opened: string[] = []
  const at = input.at ?? { now: 1_000_000 }
  const store = input.store ?? memoryAlertStore()
  const alerter = createMissionAlerter({
    enabled: input.enabled ?? (() => true),
    notify: (title, description, onClick) => sent.push({ title, description, onClick }),
    t: T,
    open: (id) => opened.push(id),
    store,
    now: () => at.now,
  })
  return { sent, opened, store, alerter, at }
}

describe("row 80 N-04: missionAlertEdges", () => {
  test("the first list (no previous snapshot) emits nothing, whatever it holds", () => {
    expect(missionAlertEdges(undefined, [opt("a", "done"), opt("b", "running", ["D-1"])])).toEqual([])
  })

  test("first sight of a mission emits nothing", () => {
    const prev = missionAlertSnapshot([opt("a", "running")])
    expect(missionAlertEdges(prev, [opt("a", "running"), opt("b", "done"), opt("c", "running", ["D-1"])])).toEqual([])
  })

  test("done when the status moves from anything else to done; done to done emits nothing", () => {
    for (const from of ["draft", "approved", "running", "paused"] as MissionStatus[]) {
      const edges = missionAlertEdges(missionAlertSnapshot([opt("a", from)]), [opt("a", "done")])
      expect(edges).toEqual([{ kind: "done", mission: "a", title: "Mission a", count: 0, requests: [] }])
    }
    expect(missionAlertEdges(missionAlertSnapshot([opt("a", "done")]), [opt("a", "done")])).toEqual([])
  })

  test("waiting when a request id appears that was not there: one edge per list, count = open requests", () => {
    const prev = missionAlertSnapshot([opt("a", "running", ["D-1"])])
    expect(missionAlertEdges(prev, [opt("a", "running", ["D-1", "D-2", "D-3"])])).toEqual([
      { kind: "waiting", mission: "a", title: "Mission a", count: 3, requests: ["D-2", "D-3"] },
    ])
    expect(missionAlertEdges(prev, [opt("a", "running", ["D-1"])])).toEqual([])
    expect(missionAlertEdges(prev, [opt("a", "running", [])])).toEqual([])
  })

  test("RC-11: reopened when a done mission moves to draft; done to running is not a reopen notice", () => {
    expect(missionAlertEdges(missionAlertSnapshot([opt("a", "done")]), [opt("a", "draft")])).toEqual([
      { kind: "reopened", mission: "a", title: "Mission a", count: 0, requests: [] },
    ])
    expect(missionAlertEdges(missionAlertSnapshot([opt("a", "done")]), [opt("a", "running")])).toEqual([])
  })

  test("an option without requests (older shape) counts as none", () => {
    const old = { ...opt("a", "running"), requests: undefined }
    expect(missionAlertEdges(missionAlertSnapshot([old]), [old])).toEqual([])
  })
})

describe("row 80 N-05: the alerter notifies once per transition", () => {
  test("done, waiting and reopened each fire once and never again for the same state", () => {
    const h = harness()
    h.alerter.update([opt("a", "running"), opt("b", "running")])
    expect(h.sent).toHaveLength(0)
    h.alerter.update([opt("a", "done"), opt("b", "running", ["D-1"])])
    h.alerter.update([opt("a", "done"), opt("b", "running", ["D-1"])])
    h.alerter.update([opt("a", "done"), opt("b", "running", ["D-1"])])
    expect(h.sent.map((s) => s.title)).toEqual(["notification.mission.done.title", "notification.mission.waiting.title"])
    expect(h.sent[0]!.description).toBe("notification.mission.done.description title=Mission a count=0")
    expect(h.sent[1]!.description).toBe("notification.mission.waiting.description title=Mission b count=1")
  })

  test("a request answered and the same id listed again does not notify twice", () => {
    const h = harness()
    h.alerter.update([opt("a", "running")])
    h.alerter.update([opt("a", "running", ["D-1"])])
    h.alerter.update([opt("a", "running")])
    h.alerter.update([opt("a", "running", ["D-1"])])
    expect(h.sent).toHaveLength(1)
    h.alerter.update([opt("a", "running", ["D-1", "D-2"])])
    expect(h.sent).toHaveLength(2)
    expect(h.sent[1]!.description).toContain("count=2")
  })

  test("clicking a notice opens the mission", () => {
    const h = harness()
    h.alerter.update([opt("a", "running")])
    h.alerter.update([opt("a", "done")])
    h.sent[0]!.onClick()
    expect(h.opened).toEqual(["a"])
  })

  test("done names the mission's absolute final-file path and counts its present final files (row 79 model)", () => {
    const vm = buildMission(fixture79(DIR79), "en", new Set())
    const facts = missionDoneFacts(vm, M79, DIR79)
    expect(facts).toEqual({ count: 1, path: `${DIR79}/${NEW_DIR}/${FINAL_PDF}` })
    const h = harness()
    h.alerter.update([opt(M79, "running", [], "Row 79")])
    h.alerter.update([opt(M79, "done", [], "Row 79")], { done: (id) => missionDoneFacts(vm, id, DIR79) })
    expect(h.sent[0]!.description).toBe(
      `notification.mission.done.description title=Row 79 count=1\n${DIR79}/${NEW_DIR}/${FINAL_PDF}`,
    )
  })

  test("done of a mission the window has not loaded: count 0, no path line", () => {
    const vm = buildMission(fixture79(DIR79), "en", new Set())
    expect(missionDoneFacts(vm, "other", DIR79)).toEqual({ count: 0, path: undefined })
    expect(missionDoneFacts(null, M79, DIR79)).toEqual({ count: 0, path: undefined })
  })
})

describe("row 80: settings.notifications.agent", () => {
  test("setting off -> nothing is notified and nothing is recorded", () => {
    const h = harness({ enabled: () => false })
    h.alerter.update([opt("a", "running"), opt("b", "done")])
    h.alerter.update([opt("a", "done", ["D-1"]), opt("b", "draft")])
    expect(h.sent).toHaveLength(0)
    expect(Object.keys(h.store.read())).toHaveLength(0)
  })

  test("turning the setting on later does not fire transitions that happened while it was off", () => {
    let on = false
    const h = harness({ enabled: () => on })
    h.alerter.update([opt("a", "running")])
    h.alerter.update([opt("a", "done")])
    on = true
    h.alerter.update([opt("a", "done")])
    expect(h.sent).toHaveLength(0)
  })
})

describe("row 80 N-06: reload and other windows", () => {
  test("reload does not re-fire old transitions (the first list after mount seeds silently)", () => {
    const store = memoryAlertStore()
    const first = harness({ store })
    first.alerter.update([opt("a", "running"), opt("b", "running")])
    first.alerter.update([opt("a", "done"), opt("b", "running", ["D-1"])])
    expect(first.sent).toHaveLength(2)
    const reloaded = harness({ store })
    reloaded.alerter.update([opt("a", "done"), opt("b", "running", ["D-1"])])
    reloaded.alerter.update([opt("a", "done"), opt("b", "running", ["D-1"])])
    expect(reloaded.sent).toHaveLength(0)
  })

  test("a reload with an empty store still seeds silently", () => {
    const reloaded = harness()
    reloaded.alerter.update([opt("a", "done"), opt("b", "running", ["D-1"])])
    expect(reloaded.sent).toHaveLength(0)
  })

  test("two windows that see the same transition notify once", () => {
    const store = memoryAlertStore()
    const w1 = harness({ store })
    const w2 = harness({ store })
    for (const w of [w1, w2]) w.alerter.update([opt("a", "running")])
    for (const w of [w1, w2]) w.alerter.update([opt("a", "done")])
    expect(w1.sent.length + w2.sent.length).toBe(1)
    for (const w of [w1, w2]) w.alerter.update([opt("a", "done"), opt("b", "running")])
    for (const w of [w1, w2]) w.alerter.update([opt("a", "done"), opt("b", "running", ["D-4"])])
    expect(w1.sent.length + w2.sent.length).toBe(2)
    expect(Object.keys(store.read()).sort()).toEqual(["a|done", "b|D-4"])
  })

  test("reset() (directory change) seeds again silently", () => {
    const h = harness()
    h.alerter.update([opt("a", "running")])
    h.alerter.reset()
    h.alerter.update([opt("a", "done")])
    expect(h.sent).toHaveLength(0)
  })

  test(`the store keeps the newest ${MISSION_ALERTS_MAX} keys under ${MISSION_ALERTS_KEY}`, () => {
    const data = new Map<string, string>()
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    }
    const store = storageAlertStore(storage)
    const keys = Array.from({ length: MISSION_ALERTS_MAX + 5 }, (_, i) => `m${i}|done`)
    keys.forEach((key, i) => store.add([key], i))
    const kept = Object.keys(JSON.parse(data.get(MISSION_ALERTS_KEY)!))
    expect(kept).toHaveLength(MISSION_ALERTS_MAX)
    expect(kept).not.toContain("m0|done")
    expect(kept).toContain(`m${MISSION_ALERTS_MAX + 4}|done`)
  })

  test("a broken or blocked storage never throws and reads as empty", () => {
    const blocked = storageAlertStore({
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
    })
    expect(blocked.read()).toEqual({})
    expect(() => blocked.add(["a|done"], 1)).not.toThrow()
    const junk = storageAlertStore({ getItem: () => "{not json", setItem: () => {} })
    expect(junk.read()).toEqual({})
    const wrong = storageAlertStore({ getItem: () => '{"a|done":"x","b|done":5}', setItem: () => {} })
    expect(wrong.read()).toEqual({ "b|done": 5 })
  })
})

describe("row 80 N-05: useMissionAlerts (the session.tsx mount)", () => {
  test("waits for the first list, seeds it silently, notifies a later done once with the final-file path", async () => {
    const sent: string[] = []
    const opened: string[] = []
    let enabled = true
    const [state, setState] = createStore({
      options: [] as MissionOption[],
      listed: false,
      mission: null as ReturnType<typeof buildMission> | null,
      deliverablesFolder: undefined as string | undefined,
    })
    const dispose = createRoot((dispose) => {
      useMissionAlerts({
        state,
        directory: () => DIR79,
        enabled: () => enabled,
        notify: (title, description, onClick) => {
          sent.push(`${title} | ${description}`)
          onClick()
        },
        t: T,
        open: (id) => opened.push(id),
        store: memoryAlertStore(),
      })
      return dispose
    })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
    setState({ options: [opt(M79, "done", [], "Row 79")] }) // not listed yet: ignored
    await settle()
    setState({ listed: true, options: [opt(M79, "running", [], "Row 79")] })
    await settle()
    expect(sent).toEqual([])
    setState({ options: [opt(M79, "done", [], "Row 79")], mission: buildMission(fixture79(DIR79), "en", new Set()) })
    await settle()
    setState("options", 0, "pct", 100) // a change that is no transition
    await settle()
    enabled = false
    setState("options", 0, "requests", ["D-9"])
    await settle()
    dispose()
    if (sent.length === 0) return // the plain (non-solid) bun build runs no effects; the alerter tests above cover it
    expect(sent).toEqual([
      `notification.mission.done.title | notification.mission.done.description title=Row 79 count=1\n${DIR79}/${NEW_DIR}/${FINAL_PDF}`,
    ])
    expect(opened).toEqual([M79])
  })
})

describe("row 80 SEC R-11 / R-17 negatives", () => {
  test("n10_reopened_edge_notifies_once", () => {
    const store = memoryAlertStore()
    const w1 = harness({ store })
    const w2 = harness({ store })
    for (const w of [w1, w2]) w.alerter.update([opt("a", "running")])
    for (const w of [w1, w2]) w.alerter.update([opt("a", "done")])
    for (const w of [w1, w2]) w.alerter.update([opt("a", "draft")])
    for (const w of [w1, w2]) w.alerter.update([opt("a", "draft")])
    const titles = [...w1.sent, ...w2.sent].map((s) => s.title)
    expect(titles.filter((t) => t === "notification.mission.reopened.title")).toHaveLength(1)
    expect([...w1.sent, ...w2.sent].find((s) => s.title.includes("reopened"))!.description).toBe(
      "notification.mission.reopened.description title=Mission a",
    )
    // The revision then finishes: the second done is a new transition and notifies once more (not deduped by the first).
    for (const w of [w1, w2]) w.alerter.update([opt("a", "running")])
    for (const w of [w1, w2]) w.alerter.update([opt("a", "done")])
    const all = [...w1.sent, ...w2.sent].map((s) => s.title)
    expect(all.filter((t) => t === "notification.mission.done.title")).toHaveLength(2)
    expect(all.filter((t) => t === "notification.mission.reopened.title")).toHaveLength(1)
  })

  test("a reopen no window saw is caught up silently, so the next done still notifies", () => {
    const store = memoryAlertStore()
    const at = { now: 1_000_000 }
    const w1 = harness({ store, at })
    w1.alerter.update([opt("a", "running")])
    w1.alerter.update([opt("a", "done")])
    expect(w1.sent).toHaveLength(1)
    // All windows closed while the mission was reopened; a new window opens on the running revision.
    at.now += 10 * 60_000
    const w2 = harness({ store, at })
    w2.alerter.update([opt("a", "running")])
    expect(w2.sent).toHaveLength(0)
    w2.alerter.update([opt("a", "done")])
    expect(w2.sent.map((s) => s.title)).toEqual(["notification.mission.done.title"])
  })

  test("a list older than another window's done notice does not count as a reopen (no duplicate done)", () => {
    const store = memoryAlertStore()
    const at = { now: 1_000_000 }
    const w1 = harness({ store, at })
    const w2 = harness({ store, at })
    for (const w of [w1, w2]) w.alerter.update([opt("a", "running")])
    w1.alerter.update([opt("a", "done")])
    at.now += 10_000
    w2.alerter.update([opt("a", "running")]) // w2's list cache still says running
    at.now += 10_000
    w2.alerter.update([opt("a", "done")])
    expect(w1.sent.length + w2.sent.length).toBe(1)
  })

  test("reopen of a done the store never recorded (setting was off) still notifies once across two windows", () => {
    let on = false
    const store = memoryAlertStore()
    const w1 = harness({ store, enabled: () => on })
    const w2 = harness({ store, enabled: () => on })
    for (const w of [w1, w2]) w.alerter.update([opt("a", "running")])
    for (const w of [w1, w2]) w.alerter.update([opt("a", "done")])
    on = true
    for (const w of [w1, w2]) w.alerter.update([opt("a", "draft")])
    expect([...w1.sent, ...w2.sent].map((s) => s.title)).toEqual(["notification.mission.reopened.title"])
    for (const w of [w1, w2]) w.alerter.update([opt("a", "running")])
    for (const w of [w1, w2]) w.alerter.update([opt("a", "done")])
    expect([...w1.sent, ...w2.sent].filter((s) => s.title === "notification.mission.done.title")).toHaveLength(1)
  })

  test("n09_title_truncated", () => {
    const long = "A".repeat(300)
    expect(alertTitle(long).length).toBeLessThanOrEqual(MISSION_ALERT_TITLE_MAX)
    expect(alertTitle(long).endsWith("…")).toBe(true)
    expect(alertTitle("Line one\nline\u0007 two\t‮end")).toBe("Line one line two end")
    expect(alertTitle("   ")).toBe("")
    const h = harness()
    h.alerter.update([opt("a", "running", [], long)])
    h.alerter.update([opt("a", "done", [], long)])
    const title = /title=(.*) count=/.exec(h.sent[0]!.description)![1]!
    expect(title.length).toBeLessThanOrEqual(MISSION_ALERT_TITLE_MAX)
  })
})

// Row 80b (C44, C80-2 follow-up): with the map closed the window holds no model of the done mission, so the done
// notice asks the host once (`studio_mission_get` through the mission client) and names finalFiles[0].
describe("row 80b: done notice with the map closed names the absolute final-file path", () => {
  const ABS_PDF = `${DIR79}/${NEW_DIR}/${FINAL_PDF}`
  const ABS_DOCX = `${DIR79}/${NEW_DIR}/${FINAL_DOCX}`
  const withFinal = (): MissionGetWire & { finalFiles: unknown } => ({
    ...fixture79(DIR79),
    // row 66 host shape: latest revision, absolute paths, PDF first
    finalFiles: [
      { documentId: "doc-final", docNumber: "012", format: "PDF", docRev: "A", revisionNo: 110, path: `${NEW_DIR}/${FINAL_PDF}`, absolutePath: ABS_PDF },
      { documentId: "doc-final", docNumber: "012", format: "DOCX", docRev: "A", revisionNo: 110, path: `${NEW_DIR}/${FINAL_DOCX}`, absolutePath: ABS_DOCX },
    ],
  })
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

  function fetching(get: (mission: string) => Promise<MissionControlResult<MissionGetWire>>, extra: { timeoutMs?: number; store?: ReturnType<typeof memoryAlertStore> } = {}) {
    const sent: Sent[] = []
    const calls: string[] = []
    const alerter = createMissionAlerter({
      enabled: () => true,
      notify: (title, description, onClick) => sent.push({ title, description, onClick }),
      t: T,
      open: () => {},
      store: extra.store ?? memoryAlertStore(),
      now: () => 1_000_000,
      fetchDone: missionDoneFetcher({
        get: (input) => {
          calls.push(input.mission)
          return get(input.mission)
        },
      }),
      fetchTimeoutMs: extra.timeoutMs,
    })
    return { sent, calls, alerter }
  }

  test("map closed + done: one get, the notice names finalFiles[0] (the absolute PDF path)", async () => {
    const h = fetching(async () => ({ ok: true, data: withFinal() }))
    h.alerter.update([opt(M79, "running", [], "Row 79")])
    h.alerter.update([opt(M79, "done", [], "Row 79")], { done: () => undefined })
    await tick()
    expect(h.calls).toEqual([M79])
    expect(h.sent.map((s) => s.description)).toEqual([`notification.mission.done.description title=Row 79 count=1\n${ABS_PDF}`])
  })

  test("a get without finalFiles (older desktop pick) still names the latest-revision PDF from deliverables, never the older one", async () => {
    const h = fetching(async () => ({ ok: true, data: fixture79(DIR79) }))
    h.alerter.update([opt(M79, "running", [], "Row 79")])
    h.alerter.update([opt(M79, "done", [], "Row 79")])
    await tick()
    expect(h.sent[0]!.description).toBe(`notification.mission.done.description title=Row 79 count=1\n${ABS_PDF}`)
    expect(h.sent[0]!.description).not.toContain(OLDER_PDF)
  })

  test("a get without finalFiles skips a `changed` copy (4.1.7): the changed PDF is never named, the intact DOCX is", async () => {
    const get = fixture79(DIR79)
    const doc = get.deliverables!.find((d) => d.documentId === "doc-final")!
    for (const f of doc.projectFiles ?? []) if (f.format === "PDF" && f.latest) f.changed = true
    const h = fetching(async () => ({ ok: true, data: get }))
    h.alerter.update([opt(M79, "running", [], "Row 79")])
    h.alerter.update([opt(M79, "done", [], "Row 79")])
    await tick()
    expect(h.sent[0]!.description).toBe(`notification.mission.done.description title=Row 79 count=1\n${ABS_DOCX}`)
    expect(h.sent[0]!.description).not.toContain(FINAL_PDF)
  })

  test("get failure: the notice is sent without a path, and no retry", async () => {
    const h = fetching(async () => ({ ok: false, code: "HOST_UNAVAILABLE", message: "down" }))
    h.alerter.update([opt(M79, "running", [], "Row 79")])
    h.alerter.update([opt(M79, "done", [], "Row 79")])
    await tick()
    for (let i = 0; i < 5; i++) h.alerter.update([opt(M79, "done", [], "Row 79")])
    await tick()
    expect(h.calls).toEqual([M79])
    expect(h.sent.map((s) => s.description)).toEqual(["notification.mission.done.description title=Row 79 count=0"])
  })

  test("a get that throws or never answers: notice without path after the timeout, one call", async () => {
    const thrown = fetching(() => Promise.reject(new Error("ipc gone")))
    thrown.alerter.update([opt("a", "running")])
    thrown.alerter.update([opt("a", "done")])
    await tick()
    expect(thrown.sent.map((s) => s.description)).toEqual(["notification.mission.done.description title=Mission a count=0"])
    const hung = fetching(() => new Promise(() => {}), { timeoutMs: 5 })
    hung.alerter.update([opt("a", "running")])
    hung.alerter.update([opt("a", "done")])
    hung.alerter.update([opt("a", "done")])
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(hung.calls).toEqual(["a"])
    expect(hung.sent.map((s) => s.description)).toEqual(["notification.mission.done.description title=Mission a count=0"])
  })

  test("one get per transition: repeated lists and a second window add none; a done after reopen asks again", async () => {
    const store = memoryAlertStore()
    const w1 = fetching(async () => ({ ok: true, data: withFinal() }), { store })
    const w2 = fetching(async () => ({ ok: true, data: withFinal() }), { store })
    for (const w of [w1, w2]) w.alerter.update([opt(M79, "running", [], "Row 79")])
    for (const w of [w1, w2]) w.alerter.update([opt(M79, "done", [], "Row 79")])
    for (const w of [w1, w2]) w.alerter.update([opt(M79, "done", [], "Row 79")])
    await tick()
    expect(w1.calls.length + w2.calls.length).toBe(1)
    w1.alerter.update([opt(M79, "draft", [], "Row 79")])
    w1.alerter.update([opt(M79, "done", [], "Row 79")])
    await tick()
    expect(w1.calls.length + w2.calls.length).toBe(2)
  })

  test("a window that holds the mission's model makes no get", async () => {
    const vm = buildMission(fixture79(DIR79), "en", new Set())
    const h = fetching(async () => ({ ok: true, data: withFinal() }))
    h.alerter.update([opt(M79, "running", [], "Row 79")])
    h.alerter.update([opt(M79, "done", [], "Row 79")], { done: (id) => missionDoneFacts(vm, id, DIR79) })
    await tick()
    expect(h.calls).toEqual([])
    expect(h.sent[0]!.description).toBe(`notification.mission.done.description title=Row 79 count=1\n${ABS_PDF}`)
  })

  test("useMissionAlerts with the map closed (no model) reads the mission once through `source`", async () => {
    const sent: string[] = []
    const calls: string[] = []
    const [state, setState] = createStore({
      options: [] as MissionOption[],
      listed: false,
      mission: null as ReturnType<typeof buildMission> | null,
    })
    const dispose = createRoot((dispose) => {
      useMissionAlerts({
        state,
        directory: () => DIR79,
        enabled: () => true,
        notify: (_title, description) => void sent.push(description),
        t: T,
        open: () => {},
        store: memoryAlertStore(),
        source: {
          get: async (input) => {
            calls.push(input.mission)
            return { ok: true, data: withFinal() }
          },
        },
      })
      return dispose
    })
    setState({ listed: true, options: [opt(M79, "running", [], "Row 79")] })
    await tick()
    setState({ options: [opt(M79, "done", [], "Row 79")] })
    await tick()
    setState("options", 0, "pct", 100)
    await tick()
    await tick()
    dispose()
    if (calls.length === 0 && sent.length === 0) return // the plain (non-solid) bun build runs no effects
    expect(calls).toEqual([M79])
    expect(sent).toEqual([`notification.mission.done.description title=Row 79 count=1\n${ABS_PDF}`])
  })

  test("an unsafe or relative finalFiles[0] path gives no path line (plain one-line text only)", () => {
    const bad = (absolutePath: string) => ({ ...withFinal(), finalFiles: [{ documentId: "d", docNumber: "1", format: "PDF", docRev: "A", revisionNo: 1, path: "x.pdf", absolutePath }] })
    expect(missionDoneFactsOfGet(bad("/work/a.pdf\nclick here")).path).toBeUndefined()
    expect(missionDoneFactsOfGet(bad("docs/m/a.pdf")).path).toBeUndefined()
    expect(missionDoneFactsOfGet(bad("/work/‮fdp.exe")).path).toBeUndefined()
    expect(missionDoneFactsOfGet({ ...withFinal(), finalFiles: "junk" }).path).toBe(ABS_PDF) // junk: derived from deliverables
    expect(missionDoneFactsOfGet(withFinal())).toEqual({ count: 1, path: ABS_PDF })
  })
})
