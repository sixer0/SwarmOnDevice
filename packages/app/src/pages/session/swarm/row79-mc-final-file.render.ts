// Swarm 1.3.7 row 79, render half (B9, SD 3.9 A-05). Run by row79-mc-final-file.test.ts in a child process (browser
// conditions + Solid JSX transform), the row72-mc8-open-preview.render.ts pattern.
import { plugin } from "bun"
import { afterEach, describe, expect, test } from "bun:test"
import { createRequire } from "node:module"
import { createComponent, render } from "solid-js/web"
import { dict as en } from "@/i18n/en"
import { dict as id } from "@/i18n/id"
import { buildMission } from "./mission-model"
import { DIR79, FINAL_PDF, fixture79, fixture79Legacy, LEGACY_DIR, LEGACY_PDF, NEW_DIR } from "./row79-mc-final-file.fixture"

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

const { MissionFinalFileLineView } = await import("./mission-deliverables")

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ""
})

function mount(input: { legacy?: boolean; bridge?: boolean; reveal?: boolean; table?: Record<string, string>; empty?: boolean } = {}) {
  const host = document.createElement("div")
  document.body.append(host)
  const wire = input.legacy ? fixture79Legacy() : fixture79()
  if (input.empty) wire.deliverables = []
  const mission = buildMission(wire, "en", new Set())
  const table = input.table ?? en
  const t = (key: string, params?: Record<string, string | number>) =>
    ((table as Record<string, string>)[key] ?? key).replace(/{{\s*(\w+)\s*}}/g, (_, name: string) => String(params?.[name] ?? ""))
  const system: string[] = []
  const revealed: string[] = []
  dispose = render(
    () =>
      createComponent(MissionFinalFileLineView, {
        mission,
        directory: DIR79,
        t,
        os: "macos",
        openSystem: input.bridge === false ? undefined : (abs: string) => system.push(abs),
        revealFile: input.reveal === false ? undefined : (abs: string) => revealed.push(abs),
      }),
    host,
  )
  return { host, system, revealed, line: () => host.querySelector<HTMLElement>("[data-mission-final-file]") }
}

describe("1.3.7 row 79 final-file line (DOM)", () => {
  test("one line, not a panel: the name and the whole revision label", () => {
    const ui = mount()
    const line = ui.line()!
    expect(line.tagName).toBe("P")
    expect(ui.host.querySelectorAll("section, ul, details").length).toBe(0)
    expect(line.dataset.missionFinalFile).toBe(`${NEW_DIR}/${FINAL_PDF}`)
    expect(line.dataset.format).toBe("PDF")
    expect(line.textContent).toBe(`Final file: ${FINAL_PDF} (Rev A.110)`)
  })

  test("Indonesian text", () => {
    const ui = mount({ table: id as Record<string, string> })
    expect(ui.line()!.textContent).toBe(`Berkas final: ${FINAL_PDF} (Rev A.110)`)
  })

  test("a click opens the absolute path through the desktop bridge; the folder button reveals it", () => {
    const ui = mount()
    ui.line()!.querySelector<HTMLButtonElement>("[data-mission-final-file-open]")!.click()
    expect(ui.system).toEqual([`${DIR79}/${NEW_DIR}/${FINAL_PDF}`])
    const reveal = ui.line()!.querySelector<HTMLButtonElement>("[data-mission-final-file-reveal]")!
    expect(reveal.getAttribute("aria-label")).toBe(en["session.header.reveal.finder"])
    reveal.click()
    expect(ui.revealed).toEqual([`${DIR79}/${NEW_DIR}/${FINAL_PDF}`])
  })

  test("legacy deliverables/<m> copy opens the same way", () => {
    const ui = mount({ legacy: true })
    expect(ui.line()!.textContent).toBe(`Final file: ${LEGACY_PDF} (Rev B.020)`)
    ui.line()!.querySelector<HTMLButtonElement>("[data-mission-final-file-open]")!.click()
    expect(ui.system).toEqual([`${DIR79}/${LEGACY_DIR}/${LEGACY_PDF}`])
  })

  test("no bridge (web) and no reveal: plain text, no buttons", () => {
    const ui = mount({ bridge: false, reveal: false })
    expect(ui.line()!.textContent).toBe(`Final file: ${FINAL_PDF} (Rev A.110)`)
    expect(ui.line()!.querySelectorAll("button").length).toBe(0)
  })

  test("no final file: nothing renders", () => {
    const ui = mount({ empty: true })
    expect(ui.line()).toBeNull()
    expect(ui.host.textContent).toBe("")
  })
})
