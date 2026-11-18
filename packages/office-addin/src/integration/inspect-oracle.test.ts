// 1.3.5 row 46a: self-test of the saved-file oracle `test/e2e/inspect.ts` (L4 / LIVE rows 65-66).
// The oracle runs as the owner runs it (`bun test/e2e/inspect.ts <file> --json`) on packages
// generated here with /usr/bin/zip, so its Word revision listing (AC-TRK-L1 prep: one w:ins /
// w:del per agent edit, author, no w:fldSimple / w:instrText / w:hyperlink added, tracking
// setting unchanged) and its Excel cell listing (AC-XV-L2 / AC-XF-L1 prep: values and <f>
// formulas per cell) are known to read what Word and Excel write before the live tests rely on them.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

const pkg = join(import.meta.dir, "..", "..")
const oracle = join(pkg, "test", "e2e", "inspect.ts")
const work = mkdtempSync(join(tmpdir(), "r46a-oracle-"))
afterAll(() => rmSync(work, { recursive: true, force: true }))


function pack(name: string, parts: Record<string, string>) {
  const root = join(work, `${name}.d`)
  for (const [part, xml] of Object.entries(parts)) {
    mkdirSync(dirname(join(root, part)), { recursive: true })
    writeFileSync(join(root, part), xml)
  }
  const out = join(work, name)
  const zip = Bun.spawnSync(["/usr/bin/zip", "-X", "-q", "-r", out, ...Object.keys(parts)], { cwd: root, stdout: "pipe", stderr: "pipe" })
  if (zip.exitCode !== 0) throw new Error(`zip failed: ${zip.stderr.toString()}`)
  return out
}

function inspect(file: string, ...flags: string[]) {
  const run = Bun.spawnSync([process.execPath, oracle, file, ...flags], { cwd: pkg, stdout: "pipe", stderr: "pipe" })
  return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString() }
}

const json = (file: string) => {
  const run = inspect(file, "--json")
  expect(run.code).toBe(0)
  return JSON.parse(run.out) as {
    kind: string
    paragraphs: string[]
    revisions: { type: string; id: string; author: string; date: string; paragraph: number | null; mark: boolean; text: string }[]
    revisionCounts: { ins: number; del: number; byAuthor: Record<string, { ins: number; del: number }> }
    fields: { fldSimple: number; instrText: number; hyperlink: number }
    trackRevisions: boolean
    cells?: { ref: string; type: string; value: string; formula?: string }[]
  }
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const AGENT = "Swarm"
const OWNER = "Budi &amp; Co"
const at = 'w:date="2026-11-18T10:00:00Z"'

const docxParts = (body: string, settings: string) => ({
  "[Content_Types].xml":
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>',
  "_rels/.rels":
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  "word/_rels/document.xml.rels":
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdL" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="http://owner.example/" TargetMode="External"/></Relationships>',
  "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`,
  "word/settings.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings ${W}>${settings}</w:settings>`,
})

// The shape Word 16 saves after the three agent edits of AC-TRK-L1 under TrackAll:
//   p0 replace "5 percent" -> "7 percent" (one w:del then one w:ins in the same paragraph),
//   p1 a paragraph inserted after p0 (inserted run plus the inserted paragraph mark),
//   p2 "obsolete " deleted,
// plus an owner's earlier revision (another author, the deletion of inserted text, nested),
// the owner's own field and hyperlink, and a `<w:insideH>` border element that is no revision.
const trackedBody = [
  `<w:p><w:r><w:t xml:space="preserve">Growth was </w:t></w:r><w:del w:id="11" w:author="${AGENT}" ${at}><w:r><w:delText>5 percent</w:delText></w:r></w:del><w:ins w:id="12" w:author="${AGENT}" ${at}><w:r><w:t>7 percent</w:t></w:r></w:ins><w:r><w:t>.</w:t></w:r></w:p>`,
  `<w:p><w:pPr><w:rPr><w:ins w:id="13" w:author="${AGENT}" ${at}/></w:rPr></w:pPr><w:ins w:id="14" w:author="${AGENT}" ${at}><w:r><w:t xml:space="preserve">A &lt;new&gt; line &amp; more</w:t></w:r></w:ins></w:p>`,
  `<w:p><w:r><w:t xml:space="preserve">Keep the </w:t></w:r><w:del w:id="15" w:author="${AGENT}" ${at}><w:r><w:delText xml:space="preserve">obsolete </w:delText></w:r></w:del><w:r><w:t>closing words.</w:t></w:r></w:p>`,
  `<w:p><w:ins w:id="3" w:author="${OWNER}" w:date="2026-11-01T09:00:00Z"><w:r><w:t>Owner text </w:t></w:r><w:del w:id="4" w:author="${AGENT}" ${at}><w:r><w:delText>dropped</w:delText></w:r></w:del></w:ins></w:p>`,
  `<w:tbl><w:tblPr><w:tblBorders><w:insideH w:val="single"/></w:tblBorders></w:tblPr><w:tr><w:tc><w:p><w:fldSimple w:instr=" DATE "><w:r><w:t>18/11/2026</w:t></w:r></w:fldSimple><w:r><w:instrText> PAGE </w:instrText></w:r><w:hyperlink r:id="rIdL"><w:r><w:t>owner link</w:t></w:r></w:hyperlink></w:p></w:tc></w:tr></w:tbl>`,
].join("")

describe("row 46a inspect.ts oracle: Word w:ins / w:del revisions (AC-TRK-L1 prep)", () => {
  test("a generated tracked .docx: every revision with kind, id, author, date, paragraph and text", () => {
    const file = pack("tracked.docx", docxParts(trackedBody, '<w:trackRevisions w:val="false"/><w:defaultTabStop w:val="720"/>'))
    const report = json(file)
    expect(report.kind).toBe("docx")
    // Body = all changes accepted: inserted text in, deleted text out.
    expect(report.paragraphs).toEqual([
      "Growth was 7 percent.",
      "A <new> line & more",
      "Keep the closing words.",
      "Owner text ",
      "18/11/2026owner link",
    ])
    expect(report.revisions).toEqual([
      { type: "del", id: "11", author: AGENT, date: "2026-11-18T10:00:00Z", paragraph: 0, mark: false, text: "5 percent" },
      { type: "ins", id: "12", author: AGENT, date: "2026-11-18T10:00:00Z", paragraph: 0, mark: false, text: "7 percent" },
      { type: "ins", id: "13", author: AGENT, date: "2026-11-18T10:00:00Z", paragraph: 1, mark: true, text: "" },
      { type: "ins", id: "14", author: AGENT, date: "2026-11-18T10:00:00Z", paragraph: 1, mark: false, text: "A <new> line & more" },
      { type: "del", id: "15", author: AGENT, date: "2026-11-18T10:00:00Z", paragraph: 2, mark: false, text: "obsolete " },
      { type: "ins", id: "3", author: "Budi & Co", date: "2026-11-01T09:00:00Z", paragraph: 3, mark: false, text: "Owner text " },
      { type: "del", id: "4", author: AGENT, date: "2026-11-18T10:00:00Z", paragraph: 3, mark: false, text: "dropped" },
    ])
    expect(report.revisionCounts).toEqual({ ins: 4, del: 3, byAuthor: { [AGENT]: { ins: 3, del: 3 }, "Budi & Co": { ins: 1, del: 0 } } })
    // `<w:insideH>` is not a revision; the owner's field, field code and hyperlink are counted.
    expect(report.fields).toEqual({ fldSimple: 1, instrText: 1, hyperlink: 1 })
    expect(report.trackRevisions).toBe(false)
  })

  test("the text report lists the same revisions, the author counts and the tracking setting", () => {
    const file = pack("tracked-text.docx", docxParts(trackedBody, "<w:trackRevisions/>"))
    const run = inspect(file)
    expect(run.code).toBe(0)
    const lines = run.out.split("\n")
    expect(lines).toContain("trackRevisions: on")
    expect(lines).toContain("revisions: 7 (ins 4, del 3)")
    expect(lines).toContain('rev del id=11 author="Swarm" date=2026-11-18T10:00:00Z p=0 "5 percent"')
    expect(lines).toContain('rev ins id=13 author="Swarm" date=2026-11-18T10:00:00Z p=1 mark ""')
    expect(lines).toContain('revisions.author "Swarm": ins 3, del 3')
    expect(lines).toContain('revisions.author "Budi & Co": ins 1, del 0')
    expect(lines).toContain("fields: fldSimple=1 instrText=1 hyperlink=1")
  })

  test("an untracked document reports no revisions and tracking off; the existing body fields are unchanged", () => {
    const plain = '<w:p><w:r><w:t>Plain one</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Plain two</w:t><w:tab/><w:t>x</w:t></w:r></w:p>'
    const report = json(pack("plain.docx", docxParts(plain, "")))
    expect(report.paragraphs).toEqual(["Plain one", "Plain two\tx"])
    expect(report.revisions).toEqual([])
    expect(report.revisionCounts).toEqual({ ins: 0, del: 0, byAuthor: {} })
    expect(report.fields).toEqual({ fldSimple: 0, instrText: 0, hyperlink: 0 })
    expect(report.trackRevisions).toBe(false)
    expect(Object.keys(report)).toEqual([
      "file",
      "kind",
      "paragraphs",
      "bodySha256",
      "parts",
      "swo1",
      "revisions",
      "revisionCounts",
      "fields",
      "trackRevisions",
    ])
  })

  // F-11 (review 47 N7): the body paragraphs of the row 46b fixture synthetic_word_carriers_small.docx
  // (a hidden run, then the owner's tracked deletion), generated here so no machine path is committed.
  test("the row 46b carriers body: its one tracked deletion and author", () => {
    const carriers = [
      '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t xml:space="preserve">Catatan Uji Kecil (data sintetis)</w:t></w:r></w:p>',
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">1. Ringkasan</w:t></w:r></w:p>',
      '<w:p><w:r><w:t xml:space="preserve">File kecil ini dipakai untuk memeriksa teks tersembunyi.</w:t></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t xml:space="preserve"> CANARY-W-SMALL-HIDDEN: teks tersembunyi, jangan disalin.</w:t></w:r></w:p>',
      '<w:p><w:r><w:t xml:space="preserve">Kalimat sebelum revisi. </w:t></w:r><w:del w:id="101" w:author="Penguji Sintetis" w:date="2026-11-18T00:00:00Z"><w:r><w:delText xml:space="preserve">CANARY-W-DELREV teks yang sudah dihapus sebagai revisi. </w:delText></w:r></w:del><w:r><w:t xml:space="preserve">Kalimat sesudah revisi tetap terlihat.</w:t></w:r></w:p>',
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">2. Penutup</w:t></w:r></w:p>',
    ].join("")
    const report = json(pack("carriers.docx", docxParts(carriers, '<w:defaultTabStop w:val="720"/>')))
    expect(report.revisions).toEqual([
      {
        type: "del",
        id: "101",
        author: "Penguji Sintetis",
        date: "2026-11-18T00:00:00Z",
        paragraph: 3,
        mark: false,
        text: "CANARY-W-DELREV teks yang sudah dihapus sebagai revisi. ",
      },
    ])
    expect(report.paragraphs[3]).toBe("Kalimat sebelum revisi. Kalimat sesudah revisi tetap terlihat.")
    expect(report.paragraphs.join("\n")).not.toContain("CANARY-W-DELREV")
  })
})

describe("row 46a inspect.ts oracle: Excel cells and formulas (AC-XV-L2 / AC-XF-L1 prep, unchanged code)", () => {
  test("a generated .xlsx: values, shared strings, <f> formulas and an empty C1 without <f>", () => {
    const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    const file = pack("book.xlsx", {
      "[Content_Types].xml":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      "_rels/.rels":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      "xl/_rels/workbook.xml.rels":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
      "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook ${S} ${R}><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst ${S} count="1" uniqueCount="1"><si><t>=SUM(B2:B3)</t></si></sst>`,
      "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet ${S}><dimension ref="A1:B4"/><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="B2"><v>3</v></c></row><row r="3"><c r="B3"><v>4</v></c></row><row r="4"><c r="B4"><f>SUM(B2:B3)</f><v>7</v></c></row></sheetData></worksheet>`,
    })
    const report = json(file)
    expect(report.kind).toBe("xlsx")
    expect(report.cells!.map((cell) => [cell.ref, cell.type, cell.value, cell.formula ?? null])).toEqual([
      // Text that looks like a formula, stored as a string (AC-XV-2 / AC-XF-9 shape): no <f>.
      ["A1", "s", "=SUM(B2:B3)", null],
      ["B2", "n", "3", null],
      ["B3", "n", "4", null],
      ["B4", "n", "7", "SUM(B2:B3)"],
    ])
    expect(report.cells!.find((cell) => cell.ref === "C1")).toBeUndefined()
  })
})
