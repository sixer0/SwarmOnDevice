// Spike S5 (1.3.5 row S5a): the two synthetic probe files for the S5 live check.
// No client content: every string below is a probe marker.
//
//   bun test/spikes/s5/make-probe-files.ts <out-dir>      (from packages/office-addin)
//
// s5-word-probe.docx   (track changes OFF in the file, so AC-S5-3 reads mode "Off" first)
//   P1 "S5-P1 Alpha target paragraph for the tracking probe."          AC-S5-3, AC-S5-4, X-W-UNDO
//   P2 "S5-P2 Bravo base " + tracked insertion "INSERTED-S5 " + tracked deletion
//      "DELETED-S5 " + "end."  (author "S5 Fixture Author")             AC-S5-2 (Current = ...INSERTED-S5 end.)
//   P3 "S5-P3 Charlie visible " + hidden run "HIDDEN-S5 " + "tail " + tracked
//      deletion "DELTEXT-S5 " + "end."                                    AC-S5-6
//   P4 "S5-P4 Delta search text: " + 279-character search string        AC-S5-5
//   P5 "S5-P5 Echo hyperlink target paragraph."                         AC-S5-11 (Word)
// s5-excel-probe.xlsx
//   Probe (visible, active): D1:E2 orig-*, G1:G3 keep-*, I1/K1/L1 empty   AC-S5-7, -8, -10, -11, X-X-FORMULA
//   Second (visible): B2:C3                                              X-X-USED
//   HiddenSheet (hidden): A1 HIDDEN-SHEET-S5                             X-X-USED
//   VeryHiddenSheet (veryHidden): A1 VERYHIDDEN-SHEET-S5                 X-X-USED
//   Names: S5VisibleName = Probe!$D$1, S5HiddenName (hidden="1") = Probe!$G$1   AC-S5-9
//
// Byte-reproducible like test/fixtures/make-fixtures.ts: no docProps, fixed mtime,
// /usr/bin/zip -X -D in a fixed entry order under TZ=UTC; the revision date is fixed.
// Literals shared with probe.js are marked "probe.js" (keep both in step).
import { mkdir, rm, utimes } from "node:fs/promises"
import path from "node:path"

const out = process.argv[2]
if (!out) {
  console.error("usage: bun test/spikes/s5/make-probe-files.ts <out-dir>")
  process.exit(2)
}

const FIXED_TIME = new Date("2026-01-01T00:00:00Z")
const REV_DATE = "2026-01-01T00:00:00Z"
const NS_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
const NS_SS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

const FIXTURE_AUTHOR = "S5 Fixture Author" // probe.js
const SEARCH_BASE = Array.from({ length: 40 }, (_, i) => `s5w${String(i).padStart(3, "0")}`).join(" ") // probe.js

const esc = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

const rels = (items: { id: string; type: string; target: string }[]) =>
  HEAD +
  `<Relationships xmlns="${NS_PKG_REL}">` +
  items.map((i) => `<Relationship Id="${i.id}" Type="${i.type}" Target="${i.target}"/>`).join("") +
  "</Relationships>"

// ---------- Word ----------

const run = (text: string, rPr = "") => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
const ins = (id: number, text: string) =>
  `<w:ins w:id="${id}" w:author="${esc(FIXTURE_AUTHOR)}" w:date="${REV_DATE}">${run(text)}</w:ins>`
const del = (id: number, text: string) =>
  `<w:del w:id="${id}" w:author="${esc(FIXTURE_AUTHOR)}" w:date="${REV_DATE}"><w:r><w:delText xml:space="preserve">${esc(text)}</w:delText></w:r></w:del>`
const para = (...runs: string[]) => `<w:p>${runs.join("")}</w:p>`

const body = [
  para(run("S5-P1 Alpha target paragraph for the tracking probe.")),
  para(run("S5-P2 Bravo base "), ins(1, "INSERTED-S5 "), del(2, "DELETED-S5 "), run("end.")),
  para(run("S5-P3 Charlie visible "), run("HIDDEN-S5 ", "<w:vanish/>"), run("tail "), del(3, "DELTEXT-S5 "), run("end.")),
  para(run(`S5-P4 Delta search text: ${SEARCH_BASE}`)),
  para(run("S5-P5 Echo hyperlink target paragraph.")),
].join("")

const SECT =
  '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>'

const docx = [
  {
    name: "[Content_Types].xml",
    data:
      HEAD +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
      "</Types>",
  },
  { name: "_rels/.rels", data: rels([{ id: "rId1", type: `${NS_REL}/officeDocument`, target: "word/document.xml" }]) },
  {
    name: "word/document.xml",
    data: HEAD + `<w:document xmlns:w="${NS_W}" xmlns:r="${NS_REL}"><w:body>${body}${SECT}</w:body></w:document>`,
  },
  // No <w:trackRevisions/>: tracking is off when the file opens. Hidden text is not shown on screen.
  { name: "word/settings.xml", data: HEAD + `<w:settings xmlns:w="${NS_W}"><w:defaultTabStop w:val="708"/></w:settings>` },
  { name: "word/_rels/document.xml.rels", data: rels([{ id: "rId1", type: `${NS_REL}/settings`, target: "settings.xml" }]) },
]

// ---------- Excel ----------

type Sheet = { name: string; state?: "hidden" | "veryHidden"; cells: [string, string][]; selection?: string }

const sheetXml = (sheet: Sheet, active: boolean) => {
  const rows = new Map<number, [string, string][]>()
  for (const cell of sheet.cells) {
    const row = Number(/\d+$/.exec(cell[0])![0])
    rows.set(row, [...(rows.get(row) ?? []), cell])
  }
  const data = [...rows.entries()]
    .toSorted((a, b) => a[0] - b[0])
    .map(
      ([row, cells]) =>
        `<row r="${row}">` +
        cells.map(([ref, text]) => `<c r="${ref}" t="inlineStr"><is><t>${esc(text)}</t></is></c>`).join("") +
        "</row>",
    )
    .join("")
  const sel = sheet.selection ?? "A1"
  return (
    HEAD +
    `<worksheet xmlns="${NS_SS}" xmlns:r="${NS_REL}">` +
    `<sheetViews><sheetView${active ? ' tabSelected="1"' : ""} workbookViewId="0"><selection activeCell="${sel}" sqref="${sel}"/></sheetView></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    `<sheetData>${data}</sheetData>` +
    '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' +
    "</worksheet>"
  )
}

const SHEETS: Sheet[] = [
  {
    name: "Probe",
    selection: "A10",
    cells: [
      ["A1", "S5 probe sheet"],
      ["D1", "orig-D1"],
      ["E1", "orig-E1"],
      ["G1", "keep-G1"],
      ["D2", "orig-D2"],
      ["E2", "orig-E2"],
      ["G2", "keep-G2"],
      ["G3", "keep-G3"],
    ],
  },
  { name: "Second", cells: [["B2", "second-B2"], ["C2", "second-C2"], ["B3", "second-B3"], ["C3", "second-C3"]] },
  { name: "HiddenSheet", state: "hidden", cells: [["A1", "HIDDEN-SHEET-S5"]] },
  { name: "VeryHiddenSheet", state: "veryHidden", cells: [["A1", "VERYHIDDEN-SHEET-S5"]] },
]

const STYLES =
  HEAD +
  `<styleSheet xmlns="${NS_SS}">` +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>"

const xlsx = [
  {
    name: "[Content_Types].xml",
    data:
      HEAD +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      SHEETS.map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      ).join("") +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      "</Types>",
  },
  { name: "_rels/.rels", data: rels([{ id: "rId1", type: `${NS_REL}/officeDocument`, target: "xl/workbook.xml" }]) },
  {
    name: "xl/workbook.xml",
    data:
      HEAD +
      `<workbook xmlns="${NS_SS}" xmlns:r="${NS_REL}">` +
      '<bookViews><workbookView activeTab="0"/></bookViews><sheets>' +
      SHEETS.map(
        (s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="rId${i + 1}"/>`,
      ).join("") +
      "</sheets><definedNames>" +
      '<definedName name="S5HiddenName" hidden="1">Probe!$G$1</definedName>' +
      '<definedName name="S5VisibleName">Probe!$D$1</definedName>' +
      "</definedNames></workbook>",
  },
  {
    name: "xl/_rels/workbook.xml.rels",
    data: rels([
      ...SHEETS.map((_, i) => ({ id: `rId${i + 1}`, type: `${NS_REL}/worksheet`, target: `worksheets/sheet${i + 1}.xml` })),
      { id: `rId${SHEETS.length + 1}`, type: `${NS_REL}/styles`, target: "styles.xml" },
    ]),
  },
  ...SHEETS.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s, i === 0) })),
  { name: "xl/styles.xml", data: STYLES },
]

const FILES = [
  { file: "s5-word-probe.docx", parts: docx },
  { file: "s5-excel-probe.xlsx", parts: xlsx },
]

const outDir = path.resolve(out)
await mkdir(outDir, { recursive: true })

for (const item of FILES) {
  const stage = path.join(outDir, `.stage-${item.file}`)
  const target = path.join(outDir, item.file)
  await rm(stage, { recursive: true, force: true })
  await rm(target, { force: true })
  for (const part of item.parts) await Bun.write(path.join(stage, part.name), part.data)
  const dirs = [...new Set(item.parts.map((part) => path.dirname(part.name)))]
  for (const name of [...item.parts.map((part) => part.name), ...dirs]) await utimes(path.join(stage, name), FIXED_TIME, FIXED_TIME)
  const proc = Bun.spawnSync(["/usr/bin/zip", "-X", "-D", "-q", target, ...item.parts.map((part) => part.name)], {
    cwd: stage,
    env: { ...process.env, TZ: "UTC" },
    stdout: "pipe",
    stderr: "pipe",
  })
  if (proc.exitCode !== 0) {
    console.error(`zip failed for ${item.file}: ${proc.stderr.toString()}`)
    process.exit(1)
  }
  await rm(stage, { recursive: true, force: true })
  console.log(`${item.file}\t${Bun.file(target).size} bytes\t${item.parts.length} parts`)
}
