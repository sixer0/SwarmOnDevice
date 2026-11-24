// Swarm 1.3.7 G-10c (spec G §7, acceptance 8, register §6). The Mission Control data line: one <p> next to the status
// and drift lines (no new pane), `data-mission-data-line`, `role="status"`, i18n `session.mission.line.data` in en and id;
// shown only when `studio_mission_get` carried a readable `data` summary (G-10a, desktop wire G-10b); open conflicts
// use the warning colour. Run by rel137-g10c-data-line.test.ts in its own process (Solid JSX through the app's babel
// preset, the language context replaced with `mock.module`), like rel1210-p3c-drift-line.render.ts. Synthetic fixtures.
import { plugin } from "bun"
import { afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { createComponent, render } from "solid-js/web"
import { dict as en } from "@/i18n/en"
import { dict as id } from "@/i18n/id"
import { fixture } from "./mission-deliverables.fixture"
import { missionDataLine, type MissionGetWire, type MissionListItemWire } from "./mission-model"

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

type Params = Record<string, string | number | boolean>
const lang = { table: en as Record<string, string>, locale: "en", intl: "en-US" }
const fill = (text: string, params: Params = {}) =>
  text.replace(/\{\{(\w+)\}\}/g, (_: string, name: string) => String(params[name] ?? ""))
const real = await import("@/context/language")
mock.module("@/context/language", () => ({
  ...real,
  useLanguage: () => ({
    t: (key: string, params?: Params) => fill(lang.table[key] ?? key, params),
    plural: (key: string, count: number, params?: Params) => {
      const category = new Intl.PluralRules(lang.intl).select(count)
      return fill(lang.table[`${key}.${category}`] ?? lang.table[`${key}.other`] ?? `${key}.other`, { ...params, count })
    },
    locale: () => lang.locale,
    intl: () => lang.intl,
  }),
}))
const realPlatform = await import("@/context/platform")
mock.module("@/context/platform", () => ({ ...realPlatform, usePlatform: () => ({ platform: "web" }) }))

const { MissionControl } = await import(new URL("./mission-control.tsx", import.meta.url).pathname)
const { createMissionControl } = await import(new URL("./mission-poll.ts", import.meta.url).pathname)
const RENDER_SES = ["ses_g10c0001"]
const WARNING = "text-v2-state-fg-warning"
const FULL = { sources: 3, entities: 4, rows: 1420, concepts: 9, openConflicts: 12, unmappedColumns: 2 }

// An approved mission (status line shown, so the panel's line block is mounted) carrying the given `data`.
function approved(missionId: string, data?: unknown): MissionGetWire {
  const wire = fixture()
  return {
    ...wire,
    mission: { ...wire.mission, id: missionId, title: "syn137 g10c kajian", status: "approved" },
    derived: {
      ...wire.derived,
      approval: { decision: "U1", by: "user", autonomous: false, label: "approved (decision by: user)" },
    },
    requests: [],
    ...(data === undefined ? {} : { data: data as MissionGetWire["data"] }),
  }
}
const WIRES: Record<string, () => MissionGetWire> = {
  "m-g10c-full": () => approved("m-g10c-full", FULL),
  "m-g10c-calm": () => approved("m-g10c-calm", { ...FULL, openConflicts: 0 }),
  "m-g10c-none": () => approved("m-g10c-none"),
  "m-g10c-unavailable": () => approved("m-g10c-unavailable", { unavailable: true }),
  "m-g10c-bad": () => approved("m-g10c-bad", { ...FULL, rows: "1420" }),
}
const item = (wire: MissionGetWire): MissionListItemWire => ({
  id: wire.mission.id,
  title: wire.mission.title,
  type: wire.mission.type,
  status: wire.mission.status,
  progress: wire.derived.progress,
  openRequests: [],
  updatedAt: "t1",
})
const source = (missionId: string) => ({
  list: async () => ({ ok: true as const, data: { items: [item(WIRES[missionId]!())] } }),
  get: async (input: { mission: string }) => ({ ok: true as const, data: WIRES[input.mission]!() }),
})
const writer = {
  answer: async () => ({ ok: true as const, data: { decision: "U1", released: [] } }),
  instruct: async () => ({ ok: true as const, data: { seq: 1 } }),
}

let dispose = () => {}
afterEach(() => {
  dispose()
  dispose = () => {}
  document.body.innerHTML = ""
  Object.assign(lang, { table: en, locale: "en", intl: "en-US" })
})

async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting for the DOM")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
const q = (sel: string) => document.querySelector<HTMLElement>(sel)
async function mount(missionId: string, locale: "en" | "id" = "en") {
  Object.assign(lang, locale === "en" ? { table: en, locale: "en", intl: "en-US" } : { table: id, locale: "id", intl: "id-ID" })
  const host = document.createElement("div")
  document.body.append(host)
  dispose = render(() => {
    const control = createMissionControl({
      source: source(missionId),
      directory: () => "/repo",
      sessions: () => RENDER_SES,
      lang: () => locale,
      watching: () => true,
      mapOpen: () => true,
    })
    return createComponent(MissionControl, { control, writer, prompt: async () => {}, width: 1280 })
  }, host)
  await until(() => !!q("[data-mission-hq]") && !!q("[data-mission-status-line]"))
}
function oneLine() {
  const lines = document.querySelectorAll<HTMLElement>("[data-mission-data-line]")
  expect(lines.length).toBe(1)
  const line = lines[0]!
  expect(line.tagName).toBe("P") // one line, not a panel
  expect(line.children.length).toBe(0)
  expect(line.getAttribute("role")).toBe("status")
  expect(line.parentElement).toBe(q("[data-mission-status-line]")!.parentElement) // with the other lines
  return line
}
const statusCount = () => q("[data-mission-status-line]")!.parentElement!.querySelectorAll('[role="status"]').length

describe("G-10c acceptance 8: one data line with a database, none without", () => {
  test("with a database (en): one line, numbers grouped for en-US, concepts and unmapped columns not shown", async () => {
    await mount("m-g10c-full")
    const line = oneLine()
    expect(line.textContent).toBe(
      fill(en["session.mission.line.data"], { sources: 3, entities: 4, rows: "1,420", openConflicts: 12 }),
    )
    expect(line.textContent).toBe("Project data - sources: 3, entities: 4, rows: 1,420, open conflicts: 12")
  })
  test("with a database (id): the spec sentence, numbers grouped for id-ID", async () => {
    await mount("m-g10c-full", "id")
    expect(oneLine().textContent).toBe("Data proyek: 3 sumber, 4 entitas, 1.420 baris, 12 konflik terbuka")
  })
  test("without a database (no `data` on the wire): no line", async () => {
    await mount("m-g10c-none")
    expect(q("[data-mission-data-line]")).toBeNull()
  })
  test("the line adds exactly one status element and nothing else", async () => {
    await mount("m-g10c-none")
    const without = statusCount()
    dispose()
    document.body.innerHTML = ""
    await mount("m-g10c-full")
    expect(statusCount()).toBe(without + 1)
  })
  test("host could not read the database (`{unavailable}`): no line, no error text", async () => {
    await mount("m-g10c-unavailable")
    expect(q("[data-mission-data-line]")).toBeNull()
    expect(q("[data-mission-read-failed]")).toBeNull()
  })
  test("a malformed summary (rows not a number): no line", async () => {
    await mount("m-g10c-bad")
    expect(q("[data-mission-data-line]")).toBeNull()
  })
})

describe("G-10c: open conflicts use the warning colour", () => {
  test("openConflicts > 0: warning colour, en and id", async () => {
    for (const locale of ["en", "id"] as const) {
      await mount("m-g10c-full", locale)
      expect(oneLine().className.includes(WARNING)).toBe(true)
      dispose()
      document.body.innerHTML = ""
    }
  })
  test("openConflicts = 0: the faint colour, not the warning colour", async () => {
    await mount("m-g10c-calm")
    const line = oneLine()
    expect(line.className.includes(WARNING)).toBe(false)
    expect(line.className.includes("text-v2-text-text-faint")).toBe(true)
    expect(line.textContent).toBe("Project data - sources: 3, entities: 4, rows: 1,420, open conflicts: 0")
  })
})

describe("G-10c model: missionDataLine", () => {
  test("absent, null, unavailable, negative, fractional and missing fields give null", () => {
    expect(missionDataLine(undefined)).toBeNull()
    expect(missionDataLine(null)).toBeNull()
    expect(missionDataLine({ unavailable: true })).toBeNull()
    expect(missionDataLine({ ...FULL, unavailable: false })).toBeNull()
    expect(missionDataLine({ ...FULL, sources: -1 })).toBeNull()
    expect(missionDataLine({ ...FULL, entities: 1.5 })).toBeNull()
    expect(missionDataLine({ sources: 1, entities: 1, rows: 1 })).toBeNull()
  })
  test("a full summary keeps the four shown counts and the warning flag", () => {
    expect(missionDataLine(FULL)).toEqual({ sources: 3, entities: 4, rows: 1420, openConflicts: 12, warning: true })
    expect(missionDataLine({ ...FULL, openConflicts: 0 })?.warning).toBe(false)
  })
  test("i18n: en and id both carry the key with the same four placeholders", () => {
    const names = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort()
    expect(names(en["session.mission.line.data"])).toEqual(["entities", "openConflicts", "rows", "sources"])
    expect(names(id["session.mission.line.data"])).toEqual(names(en["session.mission.line.data"]))
  })
})
