// Oracle for spike S3 and the L4 E2E sessions (test strategy §9.3). Office-independent
// evidence of what a saved .docx/.xlsx contains. Usage, from packages/office-addin:
//
//   bun test/e2e/inspect.ts <file.docx|file.xlsx> [--limit N] [--sheet NAME] [--json]
//
// Word: body paragraphs of word/document.xml (soft breaks <w:br/> shown as "\n" inside a
// paragraph, tabs as "\t"), SHA-256 of the body text (paragraphs joined with "\n"), and
// the text of headers, footers and footnotes. The body is the text with every tracked
// change accepted: inserted runs (<w:t> inside <w:ins>) are in it, deleted runs
// (<w:delText> inside <w:del>) are not.
// Word revisions (1.3.5 row 46a, oracle of AC-TRK-L1): every <w:ins> and <w:del> of the
// body with its w:id, w:author, w:date, body paragraph index and text (inserted <w:t> /
// deleted <w:delText>); a self-closing one inside <w:rPr> is a paragraph-mark revision
// (`mark: true`, empty text). Counts per kind and per author, the counts of <w:fldSimple>,
// <w:instrText> and <w:hyperlink> in the body (T-SEC-43: an agent edit adds none), and the
// document's tracking setting (<w:trackRevisions> in word/settings.xml). Moves
// (<w:moveFrom>/<w:moveTo>) and table-row revisions are not listed.
// Excel: per cell of the active sheet (or --sheet): type (t=), value, formula (<f>),
// style index and number format (numFmtId / formatCode from styles.xml); plus the
// sheet list, selection, dimension and protection.
// Both: the count of "swo1_" across all parts.
// Parts are read with `unzip -p`, so files saved by Office (data descriptors) work.
// The XML is matched with regular expressions tuned to what Word and Excel write
// (prefixed w: for Word, unprefixed SpreadsheetML for Excel); it is not a general parser.

const args = process.argv.slice(2)
const file = args.find((arg, index) => !arg.startsWith("--") && !["--limit", "--sheet"].includes(args[index - 1] ?? ""))
if (!file) {
  console.error("usage: bun test/e2e/inspect.ts <file.docx|file.xlsx> [--limit N] [--sheet NAME] [--json]")
  process.exit(2)
}
const flag = (name: string) => {
  const index = args.indexOf(name)
  return index === -1 ? undefined : args[index + 1]
}
const limit = Number(flag("--limit") ?? 200)
const sheetArg = flag("--sheet")
const asJson = args.includes("--json")

const unzip = (cmd: string[]) => {
  const proc = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" })
  if (proc.exitCode !== 0) return undefined
  return proc.stdout.toString()
}

const partNames = unzip(["/usr/bin/unzip", "-Z1", file])?.split("\n").filter(Boolean)
if (!partNames) {
  console.error(`cannot read zip: ${file}`)
  process.exit(1)
}
const read = (name: string) => (partNames.includes(name) ? (unzip(["/usr/bin/unzip", "-p", file, name]) ?? "") : "")

const decode = (text: string) =>
  text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&")

const attr = (tag: string, name: string) => {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
  return match ? decode(match[1]) : undefined
}

const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex")

const swo1 = partNames.reduce((sum, name) => sum + (read(name).match(/swo1_/g)?.length ?? 0), 0)

// ---------- Word ----------

const wordParagraphs = (xml: string) =>
  [...xml.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)].map((match) =>
    [
      ...(match[1] ?? "")
        .replace(/<w:pPr\b[\s\S]*?<\/w:pPr>/g, "")
        .matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:(?:br|cr)\b[^>]*\/>/g),
    ]
      .map((token) => {
        if (token[1] !== undefined) return decode(token[1])
        if (token[0].startsWith("<w:tab")) return "\t"
        return "\n"
      })
      .join(""),
  )

type Revision = {
  type: "ins" | "del"
  id: string
  author: string
  date: string
  paragraph: number | null
  mark: boolean
  text: string
}

// Start and end offsets of each body paragraph, in the order wordParagraphs lists them.
const paragraphSpans = (xml: string) =>
  [...xml.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }))

// Each kind is scanned on its own, so a deletion nested in an insertion (another author
// deleting inserted text) is listed as both.
const wordRevisions = (xml: string): Revision[] => {
  const spans = paragraphSpans(xml)
  const paragraphAt = (offset: number) => {
    const index = spans.findIndex((span) => offset >= span.start && offset < span.end)
    return index === -1 ? null : index
  }
  const scan = (type: "ins" | "del") =>
    [...xml.matchAll(new RegExp(`<w:${type}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/w:${type}>)`, "g"))].map(
      (match): Revision => {
        const tag = `<w:${type}${match[1]}>`
        const inner = match[2]
        const runs = type === "ins" ? /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g : /<w:delText(?:\s[^>]*)?>([\s\S]*?)<\/w:delText>/g
        return {
          type,
          id: attr(tag, "w:id") ?? "",
          author: attr(tag, "w:author") ?? "",
          date: attr(tag, "w:date") ?? "",
          paragraph: paragraphAt(match.index),
          mark: inner === undefined,
          text: [...(inner ?? "").matchAll(runs)].map((run) => decode(run[1])).join(""),
        }
      },
    )
  return [...scan("ins"), ...scan("del")].sort(
    (a, b) => (a.paragraph ?? Infinity) - (b.paragraph ?? Infinity) || Number(a.id) - Number(b.id),
  )
}

const revisionCounts = (revisions: Revision[]) => ({
  ins: revisions.filter((item) => item.type === "ins").length,
  del: revisions.filter((item) => item.type === "del").length,
  byAuthor: revisions.reduce<Record<string, { ins: number; del: number }>>((all, item) => {
    const entry = (all[item.author] ??= { ins: 0, del: 0 })
    entry[item.type] += 1
    return all
  }, {}),
})

const wordFields = (xml: string) => ({
  fldSimple: xml.match(/<w:fldSimple\b/g)?.length ?? 0,
  instrText: xml.match(/<w:instrText\b/g)?.length ?? 0,
  hyperlink: xml.match(/<w:hyperlink\b/g)?.length ?? 0,
})

// <w:trackRevisions/> on, absent or w:val false/0/off is off.
const trackRevisions = (settings: string) => {
  const tag = /<w:trackRevisions\b[^>]*\/?>/.exec(settings)?.[0]
  if (!tag) return false
  return !["false", "0", "off"].includes(attr(tag, "w:val") ?? "true")
}

const inspectWord = () => {
  const documentXml = read("word/document.xml")
  const body = wordParagraphs(documentXml)
  const bodyText = body.join("\n")
  const others = partNames
    .filter((name) => /^word\/(header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(name))
    .map((name) => ({ part: name, text: wordParagraphs(read(name)).filter(Boolean).join(" | ") }))
  const revisions = wordRevisions(documentXml)
  const counts = revisionCounts(revisions)
  const fields = wordFields(documentXml)
  const tracking = trackRevisions(read("word/settings.xml"))
  if (asJson) {
    console.log(
      JSON.stringify(
        {
          file,
          kind: "docx",
          paragraphs: body,
          bodySha256: sha256(bodyText),
          parts: others,
          swo1,
          revisions,
          revisionCounts: counts,
          fields,
          trackRevisions: tracking,
        },
        null,
        2,
      ),
    )
    return
  }
  console.log(`file: ${file}`)
  console.log("kind: docx")
  console.log(`parts: ${partNames.length}`)
  console.log(`paragraphs: ${body.length}`)
  console.log(`body.chars: ${bodyText.length}`)
  body.slice(0, limit).forEach((text, index) => console.log(`p[${index}] ${JSON.stringify(text)}`))
  if (body.length > limit) console.log(`... ${body.length - limit} more paragraphs (raise --limit)`)
  console.log(`body.sha256: ${sha256(bodyText)}`)
  others.forEach((item) => console.log(`${item.part}: ${JSON.stringify(item.text)}`))
  console.log(`trackRevisions: ${tracking ? "on" : "off"}`)
  console.log(`revisions: ${revisions.length} (ins ${counts.ins}, del ${counts.del})`)
  revisions.forEach((item) =>
    console.log(
      `rev ${item.type} id=${item.id} author=${JSON.stringify(item.author)} date=${item.date || "-"} p=${item.paragraph ?? "-"}${item.mark ? " mark" : ""} ${JSON.stringify(item.text)}`,
    ),
  )
  Object.entries(counts.byAuthor).forEach(([author, count]) =>
    console.log(`revisions.author ${JSON.stringify(author)}: ins ${count.ins}, del ${count.del}`),
  )
  console.log(`fields: fldSimple=${fields.fldSimple} instrText=${fields.instrText} hyperlink=${fields.hyperlink}`)
  console.log(`swo1_count: ${swo1}`)
}

// ---------- Excel ----------

const BUILTIN_FORMATS: Record<string, string> = {
  "0": "General",
  "1": "0",
  "2": "0.00",
  "3": "#,##0",
  "4": "#,##0.00",
  "9": "0%",
  "10": "0.00%",
  "11": "0.00E+00",
  "12": "# ?/?",
  "13": "# ??/??",
  "14": "mm-dd-yy",
  "15": "d-mmm-yy",
  "16": "d-mmm",
  "17": "mmm-yy",
  "18": "h:mm AM/PM",
  "19": "h:mm:ss AM/PM",
  "20": "h:mm",
  "21": "h:mm:ss",
  "22": "m/d/yy h:mm",
  "37": "#,##0 ;(#,##0)",
  "38": "#,##0 ;[Red](#,##0)",
  "39": "#,##0.00;(#,##0.00)",
  "40": "#,##0.00;[Red](#,##0.00)",
  "45": "mm:ss",
  "46": "[h]:mm:ss",
  "47": "mmss.0",
  "48": "##0.0E+0",
  "49": "@",
}

// Text of an <is> or <si> element: all <t> runs, phonetic runs dropped, _xHHHH_ escapes decoded.
const runText = (xml: string) =>
  [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t\/>/g)]
    .map((match) => decode(match[1] ?? ""))
    .join("")
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))

const inspectExcel = () => {
  const workbook = read("xl/workbook.xml")
  const relsXml = read("xl/_rels/workbook.xml.rels")
  const relations = [...relsXml.matchAll(/<Relationship\b[^>]*\/?>/g)].map((match) => ({
    id: attr(match[0], "Id") ?? "",
    type: attr(match[0], "Type") ?? "",
    target: attr(match[0], "Target") ?? "",
  }))
  const resolve = (target: string) => (target.startsWith("/") ? target.slice(1) : `xl/${target}`)
  const relPath = (suffix: string) => {
    const rel = relations.find((item) => item.type.endsWith(suffix))
    return rel ? resolve(rel.target) : ""
  }
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*\/?>/g)].map((match) => {
    const rel = relations.find((item) => item.id === attr(match[0], "r:id"))
    return { name: attr(match[0], "name") ?? "", part: rel ? resolve(rel.target) : "", state: attr(match[0], "state") }
  })
  const activeTab = Number(/<workbookView\b[^>]*\sactiveTab="(\d+)"/.exec(workbook)?.[1] ?? 0)
  const sheet = sheetArg ? sheets.find((item) => item.name === sheetArg) : sheets[activeTab]
  if (!sheet) {
    console.error(`sheet not found: ${sheetArg ?? `activeTab ${activeTab}`}`)
    process.exit(1)
  }
  const shared = [...read(relPath("/sharedStrings")).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((match) =>
    runText(match[1] ?? ""),
  )
  const styles = read(relPath("/styles"))
  const customFormats = Object.fromEntries(
    [...styles.matchAll(/<numFmt\b[^>]*\/?>/g)].map((match) => [attr(match[0], "numFmtId"), attr(match[0], "formatCode")]),
  )
  const xfs = [...(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "").matchAll(/<xf\b[^>]*\/?>/g)].map(
    (match) => attr(match[0], "numFmtId") ?? "0",
  )
  const xml = read(sheet.part)
  const cells = [...xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((match) => {
    const tag = `<c${match[1]}>`
    const inner = match[2] ?? ""
    const type = attr(tag, "t") ?? "n"
    const raw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
    const formulaMatch = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(inner)
    const style = Number(attr(tag, "s") ?? 0)
    const numFmtId = xfs[style] ?? "0"
    const value = (() => {
      if (type === "s") return shared[Number(raw)] ?? ""
      if (type === "inlineStr") return runText(/<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? "")
      if (type === "b") return raw === "1" ? "TRUE" : raw === undefined ? "" : "FALSE"
      return raw === undefined ? "" : decode(raw)
    })()
    return {
      ref: attr(tag, "r") ?? "?",
      type,
      value,
      formula: formulaMatch ? decode(formulaMatch[2] ?? `(shared ${attr(`<f${formulaMatch[1]}>`, "si") ?? ""})`) : undefined,
      style,
      numFmtId,
      numFmt: customFormats[numFmtId] ?? BUILTIN_FORMATS[numFmtId] ?? `builtin ${numFmtId}`,
    }
  })
  const selectionTag = /<selection\b[^>]*\/?>/.exec(xml)?.[0] ?? ""
  const summary = {
    file,
    kind: "xlsx",
    sheets: sheets.map((item) => item.name),
    activeTab,
    sheet: sheet.name,
    dimension: attr(/<dimension\b[^>]*\/?>/.exec(xml)?.[0] ?? "", "ref") ?? "",
    selection: { activeCell: attr(selectionTag, "activeCell") ?? "", sqref: attr(selectionTag, "sqref") ?? "" },
    protected: /<sheetProtection\b[^>]*\ssheet="(1|true)"/.test(xml),
    cellCount: cells.length,
    swo1,
  }
  if (asJson) {
    console.log(JSON.stringify({ ...summary, cells: cells.slice(0, limit) }, null, 2))
    return
  }
  console.log(`file: ${file}`)
  console.log("kind: xlsx")
  console.log(`parts: ${partNames.length}`)
  console.log(`sheets: ${summary.sheets.map((name) => JSON.stringify(name)).join(", ")} (activeTab ${activeTab})`)
  console.log(`sheet: ${JSON.stringify(sheet.name)} dimension=${summary.dimension} protected=${summary.protected}`)
  console.log(`selection: activeCell=${summary.selection.activeCell} sqref=${summary.selection.sqref}`)
  console.log(`cells: ${cells.length}`)
  cells
    .slice(0, limit)
    .forEach((cell) =>
      console.log(
        `${cell.ref}\tt=${cell.type}\tvalue=${JSON.stringify(cell.value)}\tformula=${cell.formula === undefined ? "-" : JSON.stringify(cell.formula)}\ts=${cell.style}\tnumFmtId=${cell.numFmtId}\tnumFmt=${JSON.stringify(cell.numFmt)}`,
      ),
    )
  if (cells.length > limit) console.log(`... ${cells.length - limit} more cells (raise --limit)`)
  console.log(`swo1_count: ${swo1}`)
}

if (partNames.includes("word/document.xml")) inspectWord()
if (partNames.includes("xl/workbook.xml")) inspectExcel()
if (!partNames.includes("word/document.xml") && !partNames.includes("xl/workbook.xml")) {
  console.error(`not a .docx or .xlsx package: ${file}`)
  process.exit(1)
}
