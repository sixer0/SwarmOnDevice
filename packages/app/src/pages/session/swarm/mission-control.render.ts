// Row 133: the mission control mount rendered in the test DOM with a fake `window.api.missions` source, through the real
// row 129 controller (createMissionControl) and the real row 130-132 components. Run by mission-control.test.ts in its
// own process (`bun test --conditions=browser --preload ./happydom.ts ./src/pages/session/swarm/mission-control.render.ts`)
// because it compiles Solid JSX with the app's babel preset and replaces the language context with `mock.module`.
import { plugin } from "bun"
import { afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { createComponent, render } from "solid-js/web"
import { dict as en } from "@/i18n/en"
import { fixture } from "./mission-deliverables.fixture"
import { fixture79, fixture79Legacy, FINAL_PDF, LEGACY_PDF, M79, M79_LEGACY } from "./row79-mc-final-file.fixture"
import type { MissionGetWire, MissionListItemWire } from "./mission-model"

const viteSolid = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = viteSolid("@babel/core")
const presets = [
  [viteSolid.resolve("babel-preset-solid"), { generate: "dom" }],
  [viteSolid.resolve("@babel/preset-typescript"), { isTSX: true, allExtensions: true }],
]
plugin({
  name: "solid-jsx",
  setup(build) {
    build.onLoad({ filter: /packages\/(ui|session-ui|app)\/src\/.*\.tsx$/ }, async (args) => ({
      contents: babel.transformSync(await Bun.file(args.path).text(), { filename: args.path, presets }).code,
      loader: "js",
    }))
  },
})

const table: Record<string, string> = en
const real = await import("@/context/language")
mock.module("@/context/language", () => ({
  ...real,
  useLanguage: () => ({
    t: (key: string, params?: Record<string, string>) =>
      (table[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_: string, name: string) => String(params?.[name] ?? "")),
    locale: () => "en",
    intl: () => "en-US",
  }),
}))

// Row 133b: a web platform so the real session-map controller persists to the test DOM's localStorage.
const realPlatform = await import("@/context/platform")
mock.module("@/context/platform", () => ({ ...realPlatform, usePlatform: () => ({ platform: "web" }) }))

const { MissionControl, widePaneWidth, missionStageWidth, WIDE_PANE } = await import(
  new URL("./mission-control.tsx", import.meta.url).pathname
)
const { createSessionMap } = await import(new URL("../map/session-map-controller.ts", import.meta.url).pathname)
const { SwarmAgents } = await import(new URL("./swarm-view.tsx", import.meta.url).pathname)
const { createMissionControl } = await import(new URL("./mission-poll.ts", import.meta.url).pathname)
// INTENT 1.2.7 U-1 (U2): the poll lists only by the window's session ids, so each control here has one.
const RENDER_SES = ["ses_render0001"]

// ── Fake source: two missions in the project, one with an open decision

function secondMission(): MissionGetWire {
  const wire = fixture()
  return {
    ...wire,
    mission: { ...wire.mission, id: "m-debug-2", title: "Fix the login loop", type: "debug", status: "paused" },
    requests: [
      {
        id: "D-1",
        question: "Ship the hotfix now?",
        options: [
          { id: "A", label: "Ship", consequence: "Users get the fix today" },
          { id: "B", label: "Wait", consequence: "One more review" },
        ],
        recommended: "A",
        status: "open",
        createdAt: "2026-11-07T10:00:00Z",
      },
    ],
  }
}
// Row 133b: a four-phase document mission (the radial HQ needs 4 or 5 phases, mission-hq-scene.ts hqMode).
function fourPhases(): MissionGetWire {
  const wire = fixture()
  const phase = (id: string, en: string, order: number, rows: string[]) => ({
    id,
    name: { id: en, en },
    order,
    rows,
    counts: {} as never,
  })
  const at: Record<string, string> = { "1": "brief", "2": "review", "3": "draft", "4": "publish" }
  return {
    ...wire,
    mission: {
      ...wire.mission,
      id: "m-doc-4p",
      rows: wire.mission.rows.map((row) => ({ ...row, phase: at[row.id] ?? row.phase })),
    },
    derived: {
      ...wire.derived,
      phases: [
        phase("brief", "Brief", 1, ["1"]),
        phase("draft", "Draft", 2, ["3"]),
        phase("review", "Review", 3, ["2"]),
        phase("publish", "Publish", 4, ["4"]),
      ],
    },
  }
}
// Row 190 (L48): a draft mission with no open decision (the live case: never approved, work done elsewhere).
function draftMission(): MissionGetWire {
  const wire = fixture()
  return { ...wire, mission: { ...wire.mission, id: "m-draft-3", title: "Draft kajian", status: "draft" }, requests: [] }
}
function pausedMission(): MissionGetWire {
  const wire = fixture()
  return { ...wire, mission: { ...wire.mission, id: "m-paused-4", title: "Paused kajian", status: "paused" }, requests: [] }
}
// Row 197 (S194-03): approved, not started; one approved by a user decision, one self-approved in autonomous mode.
function approvedMission(): MissionGetWire {
  const wire = fixture()
  return {
    ...wire,
    mission: { ...wire.mission, id: "m-approved-5", title: "Approved kajian", status: "approved" },
    derived: { ...wire.derived, approval: { decision: "U1", by: "user", autonomous: false, label: "approved (decision by: user)" } },
    requests: [],
  }
}
function selfApprovedMission(): MissionGetWire {
  const wire = fixture()
  return {
    ...wire,
    mission: { ...wire.mission, id: "m-self-6", title: "Self-approved kajian", status: "running" },
    derived: { ...wire.derived, approval: { decision: "C1", by: "controller", autonomous: true, label: "self-approved (autonomous)" } },
  }
}
// Row 88 (1.2.6 MC-09): an approved mission that gained two steps after approval (one dropped), and one that only dropped a
// step (count 0: no line).
function driftMission(): MissionGetWire {
  const wire = approvedMission()
  return {
    ...wire,
    mission: { ...wire.mission, id: "m-drift-7", title: "Drifted kajian" },
    derived: {
      ...wire.derived,
      drift: {
        count: 2,
        rows: [
          { row: "5", timeCreated: "2", decision: "U2" },
          { row: "6", timeCreated: "3", decision: "U3" },
        ],
        dropped: [{ row: "2", timeDropped: "4", decision: "U4" }],
      },
    },
  }
}
function droppedOnlyMission(): MissionGetWire {
  const wire = approvedMission()
  return {
    ...wire,
    mission: { ...wire.mission, id: "m-dropped-8", title: "Dropped kajian" },
    derived: { ...wire.derived, drift: { count: 0, rows: [], dropped: [{ row: "2", timeDropped: "4", decision: "U4" }] } },
  }
}
// 1.3.7 row 79 (D2, SD I-03): a running mission the host marks as waiting for the person, no open decision.
function idleMission(): MissionGetWire {
  const wire = fixture()
  return {
    ...wire,
    mission: { ...wire.mission, id: "m-idle-11", title: "Idle kajian", status: "running" },
    derived: { ...wire.derived, waitingForPerson: true },
    requests: [],
  }
}
const WIRES: Record<string, () => MissionGetWire> = {
  "m-idle-11": idleMission,
  [M79]: () => fixture79("/repo"),
  [M79_LEGACY]: () => fixture79Legacy("/repo"),
  "m-drift-7": driftMission,
  "m-dropped-8": droppedOnlyMission,
  "m-approved-5": approvedMission,
  "m-self-6": selfApprovedMission,
  "m-doc-1": fixture,
  "m-draft-3": draftMission,
  "m-paused-4": pausedMission,
  "m-debug-2": secondMission,
  "m-doc-4p": fourPhases,
}
const item = (wire: MissionGetWire, updatedAt = "t1"): MissionListItemWire => ({
  id: wire.mission.id,
  title: wire.mission.title,
  type: wire.mission.type,
  status: wire.mission.status,
  progress: wire.derived.progress,
  openRequests: (wire.requests ?? []).filter((r) => r.status === "open").map((r) => r.id),
  updatedAt,
})

function fakeSource(ids: string[]) {
  const calls: string[] = []
  return {
    calls,
    list: async (input: { directory: string }) => {
      calls.push(`list ${input.directory}`)
      return { ok: true as const, data: { items: ids.map((id) => item(WIRES[id]())) } }
    },
    get: async (input: { mission: string }) => {
      calls.push(`get ${input.mission}`)
      return { ok: true as const, data: WIRES[input.mission]() }
    },
  }
}
const writer = {
  answer: async () => ({ ok: true as const, data: { decision: "U1", released: [] } }),
  instruct: async () => ({ ok: true as const, data: { seq: 1 } }),
}

let dispose = () => {}
afterEach(() => {
  dispose()
  dispose = () => {}
  document.body.innerHTML = ""
})

async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting for the DOM")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

type MountOptions = {
  width: number
  ids?: string[]
  source?: unknown
  watching?: boolean
  expand?: { wide: () => boolean; toggle: () => void }
}
async function mount(options: MountOptions) {
  const source = options.source === undefined ? fakeSource(options.ids ?? ["m-doc-1"]) : options.source
  const host = document.createElement("div")
  document.body.append(host)
  dispose = render(() => {
    const control = createMissionControl({
      source: source ?? undefined,
      directory: () => "/repo",
      sessions: () => RENDER_SES,
      lang: () => "en",
      watching: () => options.watching ?? true,
      mapOpen: () => true,
    })
    return createComponent(MissionControl, {
      control,
      writer,
      prompt: async () => {},
      width: options.width,
      expand: options.expand,
    })
  }, host)
  return { host, source: source as ReturnType<typeof fakeSource> | null }
}
const q = (sel: string) => document.querySelector<HTMLElement>(sel)
const click = (el: Element | null) => el!.dispatchEvent(new MouseEvent("click", { bubbles: true }))

describe("MissionControl mount", () => {
  test("renders a mission from a fake source at 1280 px: sidebar, header, HQ, command and deliverables", async () => {
    const { source } = await mount({ width: 1280 })
    await until(() => !!q("[data-mission-hq]"))
    const root = q("[data-mission-control]")!
    expect(root.dataset.missionLayout).toBe("sidebar")
    expect(root.dataset.missionSheet).toBeUndefined()
    expect(q("[data-mission-title]")!.textContent).toBe("Kajian DATUM")
    expect(q("[data-mission-eyebrow]")!.textContent).toBe("Document")
    expect(q("[data-mission-select]")).toBeNull() // one mission: nothing to choose
    expect(q("[data-mission-waves]")!.textContent).toContain("W1 2/4")
    expect(q("[data-mission-command]")).not.toBeNull()
    expect(q("[data-mission-side]")!.hasAttribute("inert")).toBe(false)
    expect(q("[data-mission-dock]")).toBeNull()
    expect(source!.calls).toEqual(["list /repo", "get m-doc-1"])
  })

  // Row 136 M6: the section is not full height; its height is capped below one screen so the existing Agents view
  // (lanes, questions, tell) stays visible under it. Inside it the sidebar/sheet layout keeps one fixed box.
  for (const width of [1280, 420]) {
    test(`section height is capped, not full height (${width} px)`, async () => {
      await mount({ width })
      await until(() => !!q("[data-mission-hq]"))
      const cls = q("[data-mission-control]")!.className.split(/\s+/)
      expect(cls).not.toContain("h-full")
      expect(cls).toContain("h-[60vh]")
      expect(cls).toContain("max-h-[720px]")
      expect(cls).toContain("min-h-[320px]")
      expect(cls).toContain("overflow-hidden")
      const main = q("[data-mission-main]")!.className.split(/\s+/)
      expect(main).toContain("min-h-0")
      expect(main).toContain("flex-1")
      expect(q("[data-mission-stage]")!.className.split(/\s+/)).toContain("overflow-y-auto")
    })
  }

  // 1.2.7 row 58a (F-2, F-3): the side panel is a flex column with a definite height in both layouts (the sheet is
  // h-[72%], was max-h-[72%]), so the feed and the decision card size against it; the deliverables keep their height.
  for (const width of [1280, 420]) {
    test(`side panel: definite-height flex column, command wrappers display: contents (${width} px)`, async () => {
      await mount({ width, ids: ["m-debug-2"] })
      await until(() => !!q("[data-mission-hq]") && !!q("[data-mission-decision]"))
      const side = q("[data-mission-side]")!.className.split(/\s+/)
      for (const c of ["flex", "flex-col", "overflow-y-auto"]) expect(side).toContain(c)
      if (width === 420) {
        expect(side).toContain("h-[72%]")
        expect(side).not.toContain("max-h-[72%]")
      } else expect(side).toContain("min-h-0")
      expect(q("[data-mission-command]")!.className).toBe("contents")
      expect(q("[data-mission-command-card]")!.className).toBe("contents")
      expect(q("[data-mission-decision]")!.parentElement).toBe(q("[data-mission-command]"))
      expect(q("[data-mission-command]")!.parentElement).toBe(q("[data-mission-side]"))
      const deliverables = q("[data-mission-deliverables]")!.parentElement!
      expect(deliverables.parentElement).toBe(q("[data-mission-side]"))
      expect(deliverables.className.split(/\s+/)).toContain("shrink-0")
    })
  }

  test("900 px is still the sidebar (above 760)", async () => {
    await mount({ width: 900 })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-control]")!.dataset.missionLayout).toBe("sidebar")
  })

  test("420 px: bottom sheet, closed by default; dock opens and toggles it; a stage click puts it away", async () => {
    await mount({ width: 420, ids: ["m-debug-2"] })
    await until(() => !!q("[data-mission-hq]"))
    const root = q("[data-mission-control]")!
    const side = () => q("[data-mission-side]")!
    expect(root.dataset.missionLayout).toBe("sheet")
    expect(root.dataset.missionSheet).toBe("closed")
    expect(side().hasAttribute("inert")).toBe(true)
    expect(side().classList.contains("translate-y-[105%]")).toBe(true)
    expect(q("[data-mission-waves]")).toBeNull() // V6 hides the waves bar in the narrow pane
    expect(q("[data-mission-eyebrow]")!.textContent).toBe("Debug · Paused")
    expect(q('[data-mission-dock-item="decisions"]')!.textContent).toBe("Decisions: 1")
    expect(q('[data-mission-dock-item="files"]')!.textContent).toMatch(/^Files \d+\/5$/)

    click(q('[data-mission-dock-item="command"]'))
    expect(root.dataset.missionSheet).toBe("open")
    expect(side().hasAttribute("inert")).toBe(false)
    expect(q('[data-mission-dock-item="command"]')!.getAttribute("aria-expanded")).toBe("true")
    click(q('[data-mission-dock-item="command"]'))
    expect(root.dataset.missionSheet).toBe("closed")

    click(q('[data-mission-dock-item="files"]'))
    expect(root.dataset.missionSheet).toBe("open")
    click(q("[data-mission-stage]"))
    expect(root.dataset.missionSheet).toBe("closed")

    // the decision beacon and an agent open the sheet; a click on an agent does not count as a stage click
    click(q("[data-hq-beacon]"))
    expect(root.dataset.missionSheet).toBe("open")
    click(q("[data-mission-stage]"))
    click(q(".hq-agent"))
    expect(root.dataset.missionSheet).toBe("open")
  })

  test("the selector lists both missions and switches the shown mission", async () => {
    const { source } = await mount({ width: 1280, ids: ["m-doc-1", "m-debug-2"] })
    await until(() => !!q("[data-mission-hq]"))
    const select = q("[data-mission-select]") as HTMLSelectElement
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Kajian DATUM", "Fix the login loop"])
    expect(q("[data-mission-title]")!.textContent).toBe("Kajian DATUM")
    select.value = "m-debug-2"
    select.dispatchEvent(new Event("change", { bubbles: true }))
    await until(() => q("[data-mission-title]")?.textContent === "Fix the login loop")
    expect(source!.calls).toContain("get m-debug-2")
    expect(q("[data-mission-decision]")).not.toBeNull()
  })

  test("absent without window.api.missions (web build): no section, no empty card, no line", async () => {
    await mount({ width: 1280, source: null })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(q("[data-mission-control]")).toBeNull()
    expect(q("[data-mission-empty]")).toBeNull()
    expect(q("[data-mission-unavailable]")).toBeNull()
  })

  test("row 180: no mission yet shows the compact empty card, replaced by the full view when a mission arrives", async () => {
    const ids: string[] = []
    const source = fakeSource(ids)
    await mount({ width: 1280, source })
    await until(() => !!q("[data-mission-empty]"))
    expect(q("[data-mission-control]")).toBeNull()
    expect(q("[data-mission-hq]")).toBeNull()
    expect(q("[data-mission-title]")!.textContent).toBe(en["session.mission.title"])
    expect(q("[data-mission-empty-line]")!.textContent).toBe("No missions yet.")
    expect(q("[data-mission-empty-hint]")!.textContent).toBe(en["session.mission.emptyHint"])
    // the first mission appears; the running poll (3 s live) swaps in the full view
    ids.push("m-doc-1")
    await until(() => !!q("[data-mission-hq]"), 6000)
    expect(q("[data-mission-control]")).not.toBeNull()
    expect(q("[data-mission-empty]")).toBeNull()
    expect(q("[data-mission-title]")!.textContent).toBe("Kajian DATUM")
  }, 10_000)

  test("row 180: Studio not running (HOST_UNAVAILABLE) shows one muted line, not the card", async () => {
    const source = {
      calls: [] as string[],
      list: async () => ({ ok: false as const, code: "HOST_UNAVAILABLE", message: "DATUM Studio is not running" }),
      get: async () => ({ ok: false as const, code: "HOST_UNAVAILABLE", message: "DATUM Studio is not running" }),
    }
    await mount({ width: 1280, source })
    await until(() => !!q("[data-mission-unavailable]"))
    expect(q("[data-mission-unavailable]")!.textContent).toBe("Mission Control unavailable: Studio is not running.")
    expect(q("[data-mission-empty]")).toBeNull()
    expect(q("[data-mission-control]")).toBeNull()
  })

  test("row 180: another read failure with no mission known keeps the section hidden (unknown, not empty)", async () => {
    const source = {
      calls: [] as string[],
      list: async () => ({ ok: false as const, code: "TIMEOUT", message: "slow" }),
      get: async () => ({ ok: false as const, code: "TIMEOUT", message: "slow" }),
    }
    await mount({ width: 1280, source })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(q("[data-mission-empty]")).toBeNull()
    expect(q("[data-mission-unavailable]")).toBeNull()
    expect(q("[data-mission-control]")).toBeNull()
  })
})

describe("row 190 (L48): status line for a mission that is not moving", () => {
  test("draft mission without a decision: the compact not-started line shows under the header", async () => {
    await mount({ width: 1280, ids: ["m-draft-3"] })
    await until(() => !!q("[data-mission-hq]"))
    const line = q("[data-mission-status-line]")!
    expect(line.dataset.missionStatusLine).toBe("notStarted")
    expect(line.getAttribute("role")).toBe("status")
    expect(line.textContent).toBe(en["session.mission.line.notStarted"])
    expect(line.tagName).toBe("P") // one line, not a panel
  })
  test("running mission: no line", async () => {
    await mount({ width: 1280, ids: ["m-doc-1"] })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-status-line]")).toBeNull()
  })
  test("paused mission without a decision: the paused line", async () => {
    await mount({ width: 420, ids: ["m-paused-4"] })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-status-line]")!.textContent).toBe(en["session.mission.line.paused"])
  })
  test("paused mission with an open decision: the decision stays the focus, no line", async () => {
    await mount({ width: 1280, ids: ["m-debug-2"] })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-decision]")).not.toBeNull()
    expect(q("[data-mission-status-line]")).toBeNull()
  })
  test("switching between a running and a draft mission shows and removes the line", async () => {
    await mount({ width: 1280, ids: ["m-doc-1", "m-draft-3"] })
    await until(() => q("[data-mission-title]")?.textContent === "Kajian DATUM") // running is picked first
    expect(q("[data-mission-status-line]")).toBeNull()
    const select = q("[data-mission-select]") as HTMLSelectElement
    select.value = "m-draft-3"
    select.dispatchEvent(new Event("change", { bubbles: true }))
    await until(() => q("[data-mission-status-line]")?.dataset.missionStatusLine === "notStarted")
    select.value = "m-doc-1"
    select.dispatchEvent(new Event("change", { bubbles: true }))
    await until(() => q("[data-mission-status-line]") === null)
  })
})

describe("1.3.7 row 79: idle line (D2) and final-file line (B9) in the header", () => {
  test("running mission waiting for the person: the idle status line, one compact line", async () => {
    await mount({ width: 1280, ids: ["m-idle-11"] })
    await until(() => !!q("[data-mission-hq]"))
    const line = q("[data-mission-status-line]")!
    expect(line.dataset.missionStatusLine).toBe("waitingForYou")
    expect(line.textContent).toBe(en["session.mission.status.waitingForYou"])
    expect(line.tagName).toBe("P")
  })
  test("a mission with a final file in docs/<m>/11_deliverables: one line with the whole revision label", async () => {
    await mount({ width: 1280, ids: [M79] })
    await until(() => !!q("[data-mission-final-file]"))
    const line = q("[data-mission-final-file]")!
    expect(line.tagName).toBe("P")
    expect(line.textContent).toBe(`Final file: ${FINAL_PDF} (Rev A.110)`)
    expect(line.textContent).not.toContain("Rev Rev")
    expect(document.querySelectorAll("[data-mission-final-file]").length).toBe(1)
    // the line sits in the header area, above the stage (not inside the deliverables card)
    expect(line.closest("[data-mission-side]")).toBeNull()
  })
  test("a 1.3.6 mission with a legacy deliverables/<m> copy: the same line", async () => {
    await mount({ width: 420, ids: [M79_LEGACY] })
    await until(() => !!q("[data-mission-final-file]"))
    expect(q("[data-mission-final-file]")!.textContent).toBe(`Final file: ${LEGACY_PDF} (Rev B.020)`)
  })
  test("no final file: no line", async () => {
    await mount({ width: 1280, ids: ["m-doc-1"] })
    await until(() => !!q("[data-mission-hq]"))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(q("[data-mission-final-file]")).toBeNull()
  })
})

describe("row 197 (S194-03): approved vs draft, and the self-approved (autonomous) label", () => {
  test("approved, not started: its own line, never 'not approved'", async () => {
    await mount({ width: 1280, ids: ["m-approved-5"] })
    await until(() => !!q("[data-mission-hq]"))
    const line = q("[data-mission-status-line]")!
    expect(line.dataset.missionStatusLine).toBe("approvedNotStarted")
    expect(line.textContent).toBe(en["session.mission.line.approvedNotStarted"])
    expect(line.textContent).not.toBe(en["session.mission.line.notStarted"])
    // a user decision: no self-approved label
    expect(q("[data-mission-self-approved]")).toBeNull()
  })
  test("draft keeps the not-approved line", async () => {
    await mount({ width: 1280, ids: ["m-draft-3"] })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-status-line]")!.dataset.missionStatusLine).toBe("notStarted")
    expect(q("[data-mission-self-approved]")).toBeNull()
  })
  test("a self-approved mission shows the label (warning style), also while running", async () => {
    await mount({ width: 1280, ids: ["m-self-6"] })
    await until(() => !!q("[data-mission-hq]"))
    const label = q("[data-mission-self-approved]")!
    expect(label.textContent).toBe(en["session.mission.approval.autonomous"])
    expect(label.textContent).toContain("Self-approved (autonomous)")
    expect(label.getAttribute("role")).toBe("status")
    expect(label.className).toContain("text-v2-state-fg-warning")
    expect(q("[data-mission-status-line]")).toBeNull() // running: no status line
  })
})

describe("row 88 (1.2.6 MC-09): one drift line when steps were added after approval", () => {
  test("two steps added after approval: exactly one drift line next to the status line, dropped rows as an attribute", async () => {
    await mount({ width: 1280, ids: ["m-drift-7"] })
    await until(() => !!q("[data-mission-hq]"))
    const lines = document.querySelectorAll<HTMLElement>("[data-mission-drift-line]")
    expect(lines.length).toBe(1)
    const line = lines[0]!
    expect(line.dataset.missionDriftLine).toBe("2")
    expect(line.dataset.missionDriftDropped).toBe("1")
    expect(line.textContent).toBe(en["session.mission.line.drift"].replace("{{count}}", "2"))
    expect(line.textContent).toBe("2 steps added after approval.")
    expect(line.tagName).toBe("P") // one line, not a panel
    expect(line.getAttribute("role")).toBe("status")
    // next to the existing status line, inside the same section
    const status = q("[data-mission-status-line]")!
    expect(status.parentElement).toBe(line.parentElement)
  })
  test("no drift from the host (older host or nothing changed): no line", async () => {
    await mount({ width: 1280, ids: ["m-approved-5"] })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-drift-line]")).toBeNull()
  })
  test("only a dropped step (count 0): no line, also in the bottom sheet", async () => {
    await mount({ width: 420, ids: ["m-dropped-8"] })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-drift-line]")).toBeNull()
  })
})

describe("SwarmAgents mount line", () => {
  const swarm = {
    model: () => undefined,
    view: { discoverFailed: false, failed: {}, folded: true },
    selectedLane: () => undefined,
    retry: () => {},
  }
  test("mission control sits at the top of the existing Agents view; without it the view is unchanged", async () => {
    const host = document.createElement("div")
    document.body.append(host)
    const source = fakeSource(["m-doc-1"])
    dispose = render(() => {
      const control = createMissionControl({
        source,
        directory: () => "/repo",
        sessions: () => RENDER_SES,
        lang: () => "en",
        watching: () => true,
        mapOpen: () => true,
      })
      return createComponent(SwarmAgents, { swarm, missions: { control, writer, prompt: async () => {} } })
    }, host)
    await until(() => !!q("[data-mission-control]"))
    const view = q('[data-component="session-swarm"]')!
    expect(view.firstElementChild?.hasAttribute("data-mission-control")).toBe(true)
    dispose()
    document.body.innerHTML = ""
    const plain = document.createElement("div")
    document.body.append(plain)
    dispose = render(() => createComponent(SwarmAgents, { swarm }), plain)
    expect(q('[data-component="session-swarm"]')).not.toBeNull()
    expect(q("[data-mission-control]")).toBeNull()
  })
})

// Row 133b (C175, row 144 O-2): the Activity pane was fixed at 372 px, so mission control was always 355 px wide and
// only lanes + sheet were reachable. The header toggle widens that same pane; the choice is remembered.
describe("row 133b: expand toggle widens the existing Activity pane", () => {
  test("the toggle is in the header, labelled, pressed state follows the remembered choice, and it toggles", async () => {
    const { createSignal } = await import("solid-js")
    let toggles = 0
    let setWide: (v: boolean) => void = () => {}
    const host = document.createElement("div")
    document.body.append(host)
    dispose = render(() => {
      const [wide, set] = createSignal(false)
      setWide = set
      const control = createMissionControl({
        source: fakeSource(["m-doc-1"]),
        directory: () => "/repo",
        sessions: () => RENDER_SES,
        lang: () => "en",
        watching: () => true,
        mapOpen: () => true,
      })
      return createComponent(MissionControl, {
        control,
        writer,
        prompt: async () => {},
        width: 355,
        expand: {
          wide,
          toggle: () => {
            toggles++
            set(!wide())
          },
        },
      })
    }, host)
    await until(() => !!q("[data-mission-hq]"))
    const button = () => q("[data-mission-expand]")!
    expect(button().closest("header")).not.toBeNull()
    expect(button().dataset.missionExpand).toBe("narrow")
    expect(button().getAttribute("aria-pressed")).toBe("false")
    expect(button().getAttribute("aria-label")).toBe("Widen mission control")
    click(button())
    expect(toggles).toBe(1)
    expect(button().dataset.missionExpand).toBe("wide")
    expect(button().getAttribute("aria-pressed")).toBe("true")
    expect(button().getAttribute("aria-label")).toBe("Narrow mission control")
    click(button())
    expect(toggles).toBe(2)
    expect(button().dataset.missionExpand).toBe("narrow")
    setWide(true)
    expect(button().dataset.missionExpand).toBe("wide")
  })

  test("no toggle without the expand prop (the pane cannot be widened there)", async () => {
    await mount({ width: 355 })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-expand]")).toBeNull()
  })

  test("the remembered choice persists through the real session-map store and collapses back", async () => {
    const { createRoot } = await import("solid-js")
    const stub = {
      sessionID: () => undefined,
      messages: () => [],
      parts: () => [],
      revertMessageID: () => undefined,
      historyMore: () => false,
      historyLoading: () => false,
      loadOlder: async () => {},
      reveal: () => {},
      visibleTurn: () => undefined,
    }
    const open = () =>
      createRoot((done) => {
        const map = createSessionMap(stub)
        return { map, done }
      })
    const first = open()
    expect(first.map.wide()).toBe(false)
    first.map.setWide(true)
    expect(first.map.wide()).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    first.done()
    const second = open() // a new controller = a new launch reading the same storage
    expect(second.map.wide()).toBe(true)
    second.map.setWide(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    second.done()
    const third = open()
    expect(third.map.wide()).toBe(false)
    third.done()
  })

  test("at 1280 px the widened pane shows the radial HQ and the sidebar; the 372 px pane shows lanes + sheet", async () => {
    // Row 144 measured the 1280 px window: session panel ~1265 px, Activity pane 372 px, mission section 355 px.
    const pane = widePaneWidth(1280, 1265)
    expect(pane).toBe(896) // 70 % of the window wins over 1100 px and over panel - 280 px (985)
    const section = pane - WIDE_PANE.inset
    expect(section).toBeGreaterThanOrEqual(761)
    expect(missionStageWidth(section)).toBeGreaterThanOrEqual(540)

    await mount({ width: section, ids: ["m-doc-4p"] })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-control]")!.dataset.missionLayout).toBe("sidebar")
    expect(q("[data-mission-hq]")!.dataset.missionHq).toBe("radial")
    expect(q("[data-mission-side]")!.hasAttribute("inert")).toBe(false)
    expect(q("[data-mission-dock]")).toBeNull()
    dispose()
    document.body.innerHTML = ""

    await mount({ width: 372 - WIDE_PANE.inset, ids: ["m-doc-4p"] })
    await until(() => !!q("[data-mission-hq]"))
    expect(q("[data-mission-control]")!.dataset.missionLayout).toBe("sheet")
    expect(q("[data-mission-hq]")!.dataset.missionHq).toBe("lanes")
  })

  test("the Activity pane's CSS carries the same rule as widePaneWidth, only while mission control is shown", async () => {
    const view = await Bun.file(new URL("../map/session-map-view.tsx", import.meta.url).pathname).text()
    const { max, window, chat } = WIDE_PANE
    expect(view).toContain(`@[900px]:w-[min(${max}px,${window * 100}vw,calc(100%-${chat}px))]": wide()`)
    expect(view).toContain(`"w-[min(372px,100%)] @[900px]:w-[372px]": !wide()`)
    expect(view).toContain("const wide = () => props.map.wide() && missionShown()")
    expect(view).toContain("<SwarmAgents swarm={props.swarm} missions={missionMount()} />")
  })
})
