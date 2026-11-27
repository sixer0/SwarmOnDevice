// 1.3.5 row IN-1 (spec 05 §2.2-2.3; U20, C68): the block /init keeps in the project's instruction file.
//
// /init strengthens the person's instructions and never replaces them. Everything it writes sits between
// `<!-- swarm:init:start v1 sha256=<16 hex> -->` and `<!-- swarm:init:end -->`; everything outside is the person's. The
// model cannot be trusted to keep that promise, so every agent write path (write, edit, apply_patch) runs `guard` on the
// file's text before and after the write. It is not tied to the /init turn: the rules only constrain writes that change
// a block, so they are safe in every session.
//
// A marker counts only as a whole line (surrounding spaces and a CR allowed): a marker quoted inside a sentence, as the
// /init template and the docs do, is plain text. Line endings are compared byte for byte outside the block; the checksum
// is taken over the body with LF endings and trailing spaces removed per line, so a CRLF file stamps the same value.
import { createHash } from "node:crypto"

const START_PREFIX = "<!-- swarm:init:start"
const END_PREFIX = "<!-- swarm:init:end"

/** @internal test seam */
export const INIT_BLOCK_VERSION = 1
/** @internal test seam */
export const INIT_BLOCK_END = "<!-- swarm:init:end -->"
/** Body bytes (UTF-8) between the two marker lines. @internal test seam */
export const INIT_BLOCK_MAX_BYTES = 6144
/** The start marker as the guard stamps it. @internal test seam */
export const INIT_BLOCK_START = (sha: string) => `${START_PREFIX} v${INIT_BLOCK_VERSION} sha256=${sha} -->`

/** @internal test seam */
export type Code =
  | "INIT_BLOCK_MALFORMED"
  | "INIT_BLOCK_TOO_LARGE"
  | "INIT_BLOCK_NOT_APPENDED"
  | "INIT_BLOCK_OUTSIDE_CHANGED"
  | "INIT_BLOCK_USER_LINES"

/** @internal test seam */
export type Result = { ok: true; text: string } | { ok: false; code: Code; message: string; lines?: string[] }

type Line = { at: number; to: number; next: number; text: string }
type Block = {
  prefix: string
  suffix: string
  body: string
  startAt: number
  startTo: number
  sha: string | undefined
}
type Parsed = { kind: "none" } | { kind: "malformed"; why: string } | { kind: "block"; block: Block }

function lines(text: string) {
  const out: Line[] = []
  let at = 0
  while (true) {
    const nl = text.indexOf("\n", at)
    const to = nl === -1 ? text.length : nl
    const raw = text.slice(at, to)
    out.push({ at, to: raw.endsWith("\r") ? to - 1 : to, next: nl === -1 ? text.length : nl + 1, text: raw.trim() })
    if (nl === -1) return out
    at = nl + 1
  }
}

function parse(text: string): Parsed {
  const all = lines(text)
  const starts = all.filter((line) => line.text.startsWith(START_PREFIX))
  const ends = all.filter((line) => line.text.startsWith(END_PREFIX))
  if (starts.length === 0 && ends.length === 0) return { kind: "none" }
  if (starts.length !== 1 || ends.length !== 1)
    return { kind: "malformed", why: `found ${starts.length} start and ${ends.length} end marker lines; exactly one of each is allowed` }
  const [start, end] = [starts[0], ends[0]]
  if (end.at < start.at) return { kind: "malformed", why: "the end marker comes before the start marker" }
  if (!start.text.endsWith("-->") || end.text !== INIT_BLOCK_END)
    return { kind: "malformed", why: `a marker line is not complete; use "${START_PREFIX} v${INIT_BLOCK_VERSION} -->" and "${INIT_BLOCK_END}"` }
  const sha = /\ssha256=([0-9a-f]{16})\s/.exec(start.text)?.[1]
  return {
    kind: "block",
    block: {
      prefix: text.slice(0, start.at),
      suffix: text.slice(end.to),
      body: text.slice(start.next, end.at),
      startAt: start.at,
      startTo: start.to,
      sha,
    },
  }
}

const normalized = (body: string) =>
  body
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, ""))

/** First 16 hex of sha256 over the body (LF endings, trailing spaces removed per line). @internal test seam */
export function checksum(body: string) {
  return createHash("sha256").update(normalized(body).join("\n")).digest("hex").slice(0, 16)
}

/** True when the block's checksum is missing or does not match: the person edited inside it. @internal test seam */
export function editedByPerson(block: Pick<Block, "body" | "sha">) {
  return block.sha === undefined || block.sha !== checksum(block.body)
}

const stamp = (text: string, block: Block) =>
  text.slice(0, block.startAt) + INIT_BLOCK_START(checksum(block.body)) + text.slice(block.startTo)

const refuse = (code: Code, message: string, list?: string[]): Result => ({ ok: false, code, message, ...(list ? { lines: list } : {}) })

const PERSON =
  "The person can still change the file by hand. Text outside the block belongs to the person and must stay as it is, byte for byte."

/**
 * Rules G1-G9 of spec 05 §2.3. `before` is the file's current text (undefined when it does not exist), `after` the text
 * about to be written, both without a BOM. Returns the text to write (with the checksum stamped when the block changed
 * and the person had not edited it) or the refusal. The tools call it through `guard`.
 * @internal test seam
 */
export function checkWrite(before: string | undefined, after: string): Result {
  const a = parse(after)
  const b = before === undefined ? ({ kind: "none" } as const) : parse(before)
  if (a.kind === "none" && b.kind === "none") return { ok: true, text: after }
  // G1: either side broken. A broken file is the person's to repair; nothing is guessed.
  const broken = (side: string, why: string) =>
    refuse(
      "INIT_BLOCK_MALFORMED",
      `${side} has broken /init block markers: ${why}. Nothing was written. Write one block, or ask the person to repair the markers. ${PERSON}`,
    )
  if (a.kind === "malformed") return broken("The new text", a.why)
  if (b.kind === "malformed") return broken("The file", b.why)

  if (a.kind === "block") {
    const block = a.block
    // G8: the block is unchanged; an ordinary write. The old start line is kept, so an identical block stays byte-identical
    // and a block the person edited is not restamped as Swarm's.
    if (b.kind === "block" && b.block.body === block.body) {
      const old = before!.slice(b.block.startAt, b.block.startTo)
      return { ok: true, text: after.slice(0, block.startAt) + old + after.slice(block.startTo) }
    }
    // G2
    const size = Buffer.byteLength(block.body, "utf8")
    if (size > INIT_BLOCK_MAX_BYTES)
      return refuse(
        "INIT_BLOCK_TOO_LARGE",
        `The /init block holds ${size} bytes; at most ${INIT_BLOCK_MAX_BYTES} are allowed between the markers. Nothing was written. Shorten it; detail belongs in memory notes.`,
      )
    if (b.kind === "none") {
      // G3 (new file) and G4 (existing file without a block): the block goes at the end, and the old bytes stay an exact
      // prefix of the new text.
      const tail = ["", "\n", "\r\n"].includes(block.suffix)
      const head =
        before === undefined ||
        (block.prefix.startsWith(before) && ["", "\n", "\n\n", "\r\n", "\r\n\r\n"].includes(block.prefix.slice(before.length)))
      if (!tail || !head)
        return refuse(
          "INIT_BLOCK_NOT_APPENDED",
          before === undefined
            ? "A new file may hold the /init block only at its end. Nothing was written. Put the block last."
            : `The /init block must be appended at the end of the existing file, with every old byte unchanged before it. Nothing was written. Write the file's current text exactly, then a blank line, then the block. ${PERSON}`,
        )
      return { ok: true, text: stamp(after, block) }
    }
    // G5
    if (block.prefix !== b.block.prefix || block.suffix !== b.block.suffix)
      return refuse(
        "INIT_BLOCK_OUTSIDE_CHANGED",
        `This write changes text outside the /init block. Nothing was written. Change only the lines between the markers, and make any other change in a separate write. ${PERSON}`,
      )
    // G6
    if (editedByPerson(b.block)) {
      const kept = new Set(normalized(block.body))
      const missing = normalized(b.block.body).filter((line) => line.trim() !== "" && !kept.has(line))
      if (missing.length)
        return refuse(
          "INIT_BLOCK_USER_LINES",
          `The person edited the /init block, and this write drops ${missing.length} of their line(s). Nothing was written. Keep every one of them as it is, add your lines, and propose any change to theirs in your reply instead. Missing:\n${missing
            .slice(0, 10)
            .map((line) => `- ${line}`)
            .join("\n")}`,
          missing.slice(0, 10),
        )
      // 1.3.5 row F-20 (U20, C68): never restamp a block the person edited as Swarm's. The old start line (a stale or
      // missing checksum) is kept, so the block stays theirs and G6 holds on every later write, not only this one, until
      // the person removes the block or the checksum by hand. The stamp below is reached only for Swarm's own block.
      const old = before!.slice(b.block.startAt, b.block.startTo)
      return { ok: true, text: after.slice(0, block.startAt) + old + after.slice(block.startTo) }
    }
    return { ok: true, text: stamp(after, block) }
  }

  // G7: the block is removed. Only Swarm's own, unedited block, and only with the outside text unchanged.
  if (b.kind !== "block") return { ok: true, text: after }
  const removed = b.block
  if (editedByPerson(removed))
    return refuse(
      "INIT_BLOCK_USER_LINES",
      `The person edited the /init block; only the person removes it. Nothing was written. ${PERSON}`,
    )
  const heads = [removed.prefix, removed.prefix.replace(/(\r?\n){1,2}$/, "")]
  const tails = [removed.suffix, removed.suffix.replace(/^\r?\n/, "")]
  if (!heads.some((head) => tails.some((tail) => head + tail === after)))
    return refuse(
      "INIT_BLOCK_OUTSIDE_CHANGED",
      `This write removes the /init block and also changes text outside it. Nothing was written. ${PERSON}`,
    )
  return { ok: true, text: after }
}

/** What the tools call: the text to write, or an Error naming the refusal. */
export function guard(before: string | undefined, after: string, label: string) {
  const result = checkWrite(before, after)
  if (result.ok) return result.text
  throw new Error(`${result.code}: ${label}: ${result.message}`)
}

/** G10: a file holding a block is not run through the project formatter, which could rewrite the person's bytes. */
export function holds(text: string) {
  return parse(text).kind === "block"
}

/**
 * 1.3.5 row IN-5 (U21): the file split into the person's text and /init's block, read only (the init_check tool).
 * `outside` is the text before and after the block; `edited` is true when the person changed the block by hand.
 * Undefined when the file has no block or its markers are broken.
 */
export function split(text: string) {
  const parsed = parse(text)
  if (parsed.kind !== "block") return undefined
  const { prefix, suffix, body } = parsed.block
  return { before: prefix, after: suffix, body, edited: editedByPerson(parsed.block) }
}

export * as InitBlock from "./init-block"
