// 1.3.5 row IN-5 (U21, C71; U20 binding): the check that ends /init. It compares what /init wrote (its managed block
// and its `init` memory notes) with the person's own content (text outside the block, lines the person kept inside it,
// notes the person wrote) and finds duplicate or similar topics.
//
// U20: the person's content is never changed. The only change the check allows is dropping a line of /init's own text
// that repeats the person's line (the person's wording wins); everything else is reported with a short proposal and
// waits for the person's yes. The rules are plain code so they are the same on every run and testable; the read-only
// `init-check` subagent runs them through the `init_check` tool and adds what code cannot see.
//
// "Similar", concretely (each rule is one test group in test/command/v135-init-check.test.ts):
//   normalise  NFKC, lowercase, link text kept, list/heading/quote marks and every non-letter non-digit removed.
//   keywords   words of 3+ characters after normalising, minus a short English and Indonesian stop list and the
//              negation words (those are read on their own by C1).
//   R1 same line     (drop)   both or neither negated, and the normalised texts are equal with 2+ keywords, or the
//                             Jaccard of the keyword sets is >= 0.8 with 3+ keywords on each side.
//   C1 conflict      (report) the lines share 3+ keywords with Jaccard >= 0.4 and only one of them is negated; or both
//                             name a language for replies or text and they name different ones.
//   R2 similar line  (report) 3+ shared keywords and Jaccard >= 0.5.
//   R3 same topic    (report) two headings with equal normalised text, or Jaccard >= 0.5 of their keywords.
//   R4 same key      (report) a note the person wrote or edited holds an init key (`[swarm-init <key>]`): /init kept it.
// A line gets at most one finding, in the order R1, C1, R2. Headings are only compared with headings (R3), so a section
// title is never dropped. An init note's body lines are library pointers that share their structure words, so they
// are checked for R1 only.
import { ProjectMemory } from "@opencode-ai/schema/project-memory"
import { InitBlock } from "./init-block"

/** The subagent that runs the check at the end of /init. Read by agent.ts and the tool registry. */
export const AGENT = "init-check"

/** @internal test seam */
export type Rule = "R1" | "R2" | "R3" | "R4" | "C1"
/** A piece of text and where it is, in words the person can find (`AGENTS.md line 4`, `memory note <id>`). @internal test seam */
export type TextUnit = { text: string; where: string; heading?: boolean }
/** /init's own text: a block line, an init note's line or one line of its body. @internal test seam */
export type Own = TextUnit & { kind: "block" | "note-line" | "note-body"; key?: string; id?: string }
/** @internal test seam */
export type Finding = { rule: Rule; action: "drop" | "report"; own?: Own; person: TextUnit; proposal: string }
/** @internal test seam */
export type Input = { own: Own[]; person: TextUnit[]; keys: { key: string; where: string }[] }

const STOP = new Set(
  (
    "the and for with that this from into are was were has have had use used all any each its our your you they them " +
    "then than when what which who how can will should must may but also only more most such these those there here " +
    "about over under per via yang dan untuk dengan ini itu dari pada atau oleh akan bila jika kalau juga saja agar " +
    "supaya dalam para setiap tiap ada adalah harus boleh sudah belum lalu serta kami kita saya anda"
  ).split(" "),
)
const NEGATION = new Set(["not", "never", "no", "dont", "don", "without", "avoid", "jangan", "tidak", "bukan", "tanpa", "tak"])
const LANGUAGE: Record<string, "id" | "en"> = { indonesian: "id", indonesia: "id", english: "en", inggris: "en" }
const LANGUAGE_TOPIC = new Set(["language", "bahasa", "reply", "replies", "answer", "write", "balas", "balasan", "jawab", "tulis", "text", "teks"])

/** @internal test seam */
export function normalize(line: string) {
  return line
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|[-*+>]|\d+[.)])\s+(\[[ x]\]\s+)?/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

const words = (line: string) => normalize(line).split(" ").filter((word) => word.length > 0)

/** @internal test seam */
export function keywords(line: string) {
  return new Set(words(line).filter((word) => word.length >= 3 && !STOP.has(word) && !NEGATION.has(word)))
}

const negated = (line: string) => words(line).some((word) => NEGATION.has(word))

function languages(line: string) {
  const all = words(line)
  if (!all.some((word) => LANGUAGE_TOPIC.has(word))) return undefined
  const named = new Set(all.flatMap((word) => (LANGUAGE[word] ? [LANGUAGE[word]] : [])))
  return named.size === 1 ? [...named][0] : undefined
}

function overlap(a: Set<string>, b: Set<string>) {
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  const union = a.size + b.size - shared
  return { shared, jaccard: union === 0 ? 0 : shared / union }
}

const PROPOSAL: Record<Rule, string> = {
  R1: "Dropped from /init's text; the person's line stays as it is.",
  C1: "The lines disagree and the person's line holds. Propose removing /init's line; change the person's line only if they say yes.",
  R2: "Keep the person's line. Propose merging /init's line into it or removing it, if the person agrees.",
  R3: "The same topic sits in two places. Propose moving /init's lines under the person's heading, or keeping both.",
  R4: "The person's version of this note is kept; /init did not replace it. Propose comparing it with the current library map.",
}

/** The rule a pair of lines meets, in the order R1, C1, R2; undefined when they are not similar. @internal test seam */
export function similar(own: string, person: string): "R1" | "C1" | "R2" | undefined {
  const [a, b] = [keywords(own), keywords(person)]
  const { shared, jaccard } = overlap(a, b)
  const [na, nb] = [normalize(own), normalize(person)]
  const flipped = negated(own) !== negated(person)
  if (!flipped && ((na === nb && a.size >= 2) || (a.size >= 3 && b.size >= 3 && jaccard >= 0.8))) return "R1"
  if (flipped && shared >= 3 && jaccard >= 0.4) return "C1"
  const [la, lb] = [languages(own), languages(person)]
  if (la && lb && la !== lb) return "C1"
  if (shared >= 3 && jaccard >= 0.5) return "R2"
  return undefined
}

/** R3 for two headings. @internal test seam */
export function sameTopic(own: string, person: string) {
  const [a, b] = [keywords(own), keywords(person)]
  if (a.size === 0 || b.size === 0) return false
  return normalize(own) === normalize(person) || overlap(a, b).jaccard >= 0.5
}

const RANK = { R1: 0, C1: 1, R2: 2 } as const

/** Every finding for the input; the person's content is only read. */
export function compare(input: Input): Finding[] {
  const out: Finding[] = []
  for (const own of input.own) {
    if (own.heading) {
      const person = input.person.find((item) => item.heading && sameTopic(own.text, item.text))
      if (person) out.push({ rule: "R3", action: "report", own, person, proposal: PROPOSAL.R3 })
      continue
    }
    let best: { rule: "R1" | "C1" | "R2"; person: TextUnit } | undefined
    for (const person of input.person) {
      if (person.heading) continue
      const found = similar(own.text, person.text)
      const rule = own.kind === "note-body" && found !== "R1" ? undefined : found
      if (rule && (!best || RANK[rule] < RANK[best.rule])) best = { rule, person }
      if (best?.rule === "R1") break
    }
    if (!best) continue
    // Only a block line or a note's body line can be dropped; a note's own line is the note, so it is reported.
    const drop = best.rule === "R1" && own.kind !== "note-line"
    out.push({
      rule: best.rule,
      action: drop ? "drop" : "report",
      own,
      person: best.person,
      proposal: drop ? PROPOSAL.R1 : best.rule === "R1" ? PROPOSAL.R2 : PROPOSAL[best.rule],
    })
  }
  for (const key of input.keys)
    out.push({ rule: "R4", action: "report", person: { text: `[swarm-init ${key.key}]`, where: key.where }, proposal: PROPOSAL.R4 })
  return out
}

/**
 * The block body without the dropped lines: what the /init session writes back after the check. Only lines the check
 * marked `drop` go, and only as whole lines; every other byte stays. @internal test seam
 */
export function apply(body: string, findings: readonly Finding[]) {
  const drop = new Set(findings.filter((item) => item.action === "drop" && item.own?.kind === "block").map((item) => item.own!.text))
  return body
    .split("\n")
    .filter((line) => !drop.has(line.replace(/\r$/, "").trim()))
    .join("\n")
}

type Note = Pick<ProjectMemory.Item, "id" | "text" | "source" | "kind" | "body" | "rolledInto">

const MARKER = /^<!-- swarm:init:(start|end)\b/
const lineUnits = (text: string, first: number, where: (line: number) => string) =>
  text.split("\n").flatMap((raw, i) => {
    const line = raw.replace(/\r$/, "").trim()
    if (!line || MARKER.test(line)) return []
    return [{ text: line, where: where(first + i), heading: /^#{1,6}\s/.test(line) || undefined }]
  })

/**
 * The check's input from the instruction file and the memory notes. `kept` are the lines of the person that /init kept
 * inside its block (step 2 of the template); a block the person edited by hand is all theirs. Ordinary notes written by
 * an agent are neither the person's nor /init's and are left out. @internal test seam
 */
export function collect(file: { name: string; text: string } | undefined, notes: readonly Note[], kept: readonly string[] = []): Input {
  const own: Own[] = []
  const person: TextUnit[] = []
  const keys: Input["keys"] = []
  const split = file ? InitBlock.split(file.text) : undefined
  if (file && split) {
    const name = file.name
    const startLine = split.before.split("\n").length
    const endLine = startLine + split.body.split("\n").length
    person.push(...lineUnits(split.before, 1, (n) => `${name} line ${n}`))
    person.push(...lineUnits(split.after, endLine, (n) => `${name} line ${n}`))
    const keptSet = new Set(kept.map(normalize).filter(Boolean))
    for (const unit of lineUnits(split.body, startLine + 1, (n) => `${name} line ${n}`)) {
      if (split.edited || keptSet.has(normalize(unit.text)))
        person.push({ ...unit, where: `${unit.where} (the person's line in the block)` })
      else own.push({ ...unit, where: `${unit.where} (/init's block)`, kind: "block" })
    }
  } else if (file) person.push(...lineUnits(file.text, 1, (n) => `${file.name} line ${n}`))
  for (const note of notes) {
    if (note.rolledInto !== undefined || note.kind === "index" || note.kind === "index_rollup") continue
    const key = ProjectMemory.INIT_TEXT_PATTERN.exec(note.text)?.[1]
    const where = `memory note ${note.id}`
    const body = (note.body ?? "").split("\n").map((line) => line.trim()).filter(Boolean)
    if (note.source === "user") {
      if (key) keys.push({ key, where })
      person.push({ text: note.text, where }, ...body.map((text) => ({ text, where: `${where} (body)` })))
      continue
    }
    if (note.kind !== "init") continue
    const line = note.text.replace(/^\[swarm-init [^\]]+\]\s*/, "")
    own.push({ text: line, where: `${where} [swarm-init ${key ?? "?"}]`, kind: "note-line", key, id: note.id })
    own.push(...body.map((text) => ({ text, where: `${where} [swarm-init ${key ?? "?"}] body`, kind: "note-body" as const, key, id: note.id })))
  }
  return { own, person, keys }
}

const REPORT_MAX = 10
const quote = (text: string) => `"${text.length > 160 ? text.slice(0, 157) + "..." : text}"`

/** The tool's answer: Drop lines first (exact text, so the session can remove them), then the Report items. */
export function render(findings: readonly Finding[], head: string[]) {
  const drop = findings.filter((item) => item.action === "drop")
  const report = findings.filter((item) => item.action === "report")
  const lines = [...head, "", `Drop (${drop.length}): /init's own lines that repeat the person's. Remove exactly these lines; nothing else changes.`]
  for (const item of drop)
    lines.push(`- ${item.own!.text}`, `  R1, ${item.own!.where}; the person's line: ${item.person.where} ${quote(item.person.text)}`)
  lines.push("", `Report (${report.length}): for the person to decide. Change nothing of theirs without their yes.`)
  for (const item of report.slice(0, REPORT_MAX))
    lines.push(
      `- ${item.rule}: ${item.own ? `${item.own.where} ${quote(item.own.text)} / ` : ""}${item.person.where} ${quote(item.person.text)}`,
      `  Proposal: ${item.proposal}`,
    )
  if (report.length > REPORT_MAX) lines.push(`- and ${report.length - REPORT_MAX} more of the same kinds.`)
  return lines.join("\n")
}

export * as InitCheck from "./init-check"
