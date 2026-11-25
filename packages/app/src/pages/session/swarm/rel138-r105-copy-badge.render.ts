// Swarm 1.3.8 row 105, render half. Run by rel138-r105-copy-badge.test.ts in a child process (browser conditions +
// Solid JSX transform), the row72-mc8-open-preview.render.ts pattern.
import { plugin } from "bun"
import { afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { createComponent, render } from "solid-js/web"
import { dict as en } from "@/i18n/en"
import { dict as id } from "@/i18n/id"
import type { ProjectFileWire } from "./mission-model"
import { DIR72, DOCX_D, HTML_D, M72, PDF_C, PDF_D } from "./row72-mc8-open-preview.fixture"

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

let table: Record<string, string> = en
const translate = (key: string, params?: Record<string, string | number>) =>
  (table[key] ?? key).replace(/{{\s*(\w+)\s*}}/g, (_, name: string) => String(params?.[name] ?? ""))
mock.module("@/context/language", () => ({ useLanguage: () => ({ t: translate }) }))

const { MissionDeliverableLinks } = await import("./mission-deliverables")
const { deliverableLinks } = await import("./mission-deliverables-model")

const copy = (name: string, format: string, extra: Partial<ProjectFileWire> = {}): ProjectFileWire => ({
  path: `deliverables/${M72}/${name}`,
  absolutePath: `${DIR72}/deliverables/${M72}/${name}`,
  format,
  docRev: "D",
  revisionNo: 256,
  sha256: "a".repeat(64),
  latest: true,
  present: true,
  ...extra,
})

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ""
  table = en
})

function mount(files: ProjectFileWire[]) {
  const host = document.createElement("div")
  document.body.append(host)
  dispose = render(
    () =>
      createComponent(MissionDeliverableLinks, {
        links: deliverableLinks(files, DIR72),
        mission: M72,
        t: translate as never,
        openSystem: () => {},
        previewFile: () => {},
      }),
    host,
  )
  const link = (name: string) => host.querySelector<HTMLElement>(`[data-deliverable-link="deliverables/${M72}/${name}"]`)!
  return { host, link }
}

const FILES = () => [
  copy(PDF_D, "PDF", { changed: true }),
  copy(DOCX_D, "DOCX", { unchecked: true }),
  copy(HTML_D, "HTML"),
  copy(PDF_C, "PDF", { docRev: "C", revisionNo: 201, latest: false, present: false, changed: true }),
]

describe("1.3.8 row 105 copy badge (DOM)", () => {
  test("changed and not-checked badges sit right after the format on the copy's own line", () => {
    const ui = mount(FILES())
    const pdf = ui.link(PDF_D).querySelector<HTMLElement>("[data-deliverable-copy-state]")!
    expect(pdf.dataset.deliverableCopyState).toBe("changed")
    expect(pdf.textContent).toBe("Changed after copy")
    expect(pdf.className).toContain("text-v2-state-fg-warning")
    expect(pdf.previousElementSibling!.textContent).toBe("PDF")
    const docx = ui.link(DOCX_D).querySelector<HTMLElement>("[data-deliverable-copy-state]")!
    expect(docx.dataset.deliverableCopyState).toBe("unchecked")
    expect(docx.textContent).toBe("Not checked")
    expect(docx.className).toContain("text-v2-text-text-muted")
  })

  test("no badge on an intact copy or an absent one; no new pane", () => {
    const ui = mount(FILES())
    expect(ui.link(HTML_D).querySelector("[data-deliverable-copy-state]")).toBeNull()
    expect(ui.host.querySelector("[data-deliverable-link-absent] [data-deliverable-copy-state]")).toBeNull()
    expect(ui.host.querySelectorAll("[data-deliverable-copy-state]").length).toBe(2)
    expect(ui.host.querySelectorAll("section, aside, dialog").length).toBe(0)
  })

  test("all intact: no badge anywhere", () => {
    const ui = mount([copy(PDF_D, "PDF"), copy(DOCX_D, "DOCX")])
    expect(ui.host.querySelectorAll("[data-deliverable-copy-state]").length).toBe(0)
  })

  test("screen readers hear the state with Open and Preview; Indonesian words", () => {
    table = id
    const ui = mount(FILES())
    const open = ui.link(PDF_D).querySelector<HTMLElement>("[data-deliverable-open]")!
    expect(open.getAttribute("aria-label")).toBe(`${id["session.mission.deliverable.openSystem"]} PDF Rev D.256 Berubah sesudah disalin`)
    expect(ui.link(DOCX_D).querySelector("[data-deliverable-copy-state]")!.textContent).toBe("Belum diperiksa")
    expect(ui.link(HTML_D).querySelector<HTMLElement>("[data-deliverable-open]")!.getAttribute("aria-label")).toBe(
      `${id["session.mission.deliverable.openSystem"]} HTML Rev D.256`,
    )
  })
})
