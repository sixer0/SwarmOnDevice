// 1.3.8 row 78.1 (H138-08, spec DATA P-10, rule set P10-K; U15 PD-2): the path spans of a register carried by rehome
// into a group G = R/<group>. Only the spans change: the `roots:` entries, the path cell of the `## Sources` rows that
// DS `parseRegister` accepts (DS/src/mcp-host/mission/register-delta.ts, mirrored here because OC cannot import DS;
// parity test P10-12) and the `<path>` of a digest's first line. An R-relative path into the group (`<group>/x`)
// becomes `x` (K2); every other span stays as written, and one that resolves only in the origin is reported (K4),
// because the register format cannot point outside the project. Text outside the spans is kept byte for byte.

import { lstat } from "node:fs/promises"
import path from "node:path"

/** Mirror of DS `REGISTER_FILE_READ_MAX_BYTES` (register-delta.ts:32), equality-tested; a larger file is not rewritten. */
export const REGISTER_FILE_READ_MAX_BYTES = 1_048_576

export type RegisterTextKind = "sources" | "digest"
interface RegisterPathContext {
  missionId: string
  group: string
  /** `dirname(to) === from`: G is the origin's direct child, so `<group>/x` in R is `x` in G (K2). */
  groupPrefix: boolean
  /** An entry exists at G/p, reached through real folders (K3). */
  inGroup(p: string): boolean
  /** An entry exists at R/p, reached through real folders (K4). */
  inOrigin(p: string): boolean
}
interface RegisterRewrite {
  text: string
  changed: number
  originOnly: { line: number; path: string }[]
}
/** @internal test seam (P10-12 parity with DS `parseRegister`) */
export interface RegisterSpan {
  line: number
  /** Offset of the span in `text`. */
  start: number
  path: string
  kind: "root" | "source" | "digest"
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/
const SHA_RE = /^[0-9a-f]{64}$/
const SEPARATOR_CELL = /^:?-+:?$/
const DIGEST_FIRST = /^source: (\S+) sha256: [0-9a-f]{64}\s*$/

/** Same test as DS `isPlainRelPath`. */
function plain(p: string) {
  if (p === "" || p.includes("\\") || p.includes("\u0000") || p.startsWith("/") || path.isAbsolute(p)) return false
  return p.split("/").every((s) => s !== "" && s !== "." && s !== "..")
}

const lead = (s: string) => s.length - s.trimStart().length

/**
 * The spans DS reads: walks lines the way `parseRegister` does (`split(/\r?\n/)` + `trim`; splitting on "\n" and
 * trimming gives the same lines and numbers) and keeps the offset of each path in the original text.
 * @internal test seam
 */
export function registerSpans(text: string, kind: RegisterTextKind): RegisterSpan[] {
  const spans: RegisterSpan[] = []
  if (kind === "digest") {
    const first = text.split("\n", 1)[0]!
    const match = DIGEST_FIRST.exec(first)
    if (match) spans.push({ line: 1, start: "source: ".length, path: match[1]!, kind: "digest" })
    return spans
  }
  const ids = new Set<string>()
  const paths = new Set<string>()
  let section: "none" | "sources" | "other" = "none"
  let rootsSeen = false
  let offset = 0
  text.split("\n").forEach((raw, i) => {
    const at = offset
    offset += raw.length + 1
    const line = raw.trim()
    const pad = at + lead(raw)
    if (line.startsWith("## ")) {
      section = line.slice(3).trim().toLowerCase() === "sources" ? "sources" : "other"
      return
    }
    if (section === "none" && !rootsSeen && /^roots:/i.test(line)) {
      rootsSeen = true
      let cursor = pad + line.indexOf(":") + 1
      for (const piece of line.slice(line.indexOf(":") + 1).split(",")) {
        const p = piece.trim()
        if (p !== "") spans.push({ line: i + 1, start: cursor + lead(piece), path: p, kind: "root" })
        cursor += piece.length + 1
      }
      return
    }
    if (section !== "sources" || line === "" || !line.startsWith("|")) return
    const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|")
    const trimmed = cells.map((c) => c.trim())
    if (trimmed[0] === "id" && trimmed[1] === "path") return
    if (trimmed.every((c) => SEPARATOR_CELL.test(c))) return
    const [id, p, hex] = trimmed
    if (trimmed.length !== 7 || !ID_RE.test(id!) || !plain(p!) || !SHA_RE.test(hex!)) return
    if (ids.has(id!.toLowerCase()) || paths.has(p!)) return
    ids.add(id!.toLowerCase())
    paths.add(p!)
    spans.push({ line: i + 1, start: pad + 1 + cells[0]!.length + 1 + lead(cells[1]!), path: p!, kind: "source" })
  })
  return spans
}

/**
 * @internal test seam (the carry calls it through `rewriteRegisterBytes`)
 * Rule set P10-K, first match per span: K0 not plain, K1 under `docs/<missionId>/` or `docs/00_register/` -> kept;
 * K2 `<group>/rest` with G the origin's child -> `rest` (not when `rest` is already another Sources row's path, which
 * would make that row a duplicate); K3 in G -> kept; K4 only in R -> kept and reported; K5 -> kept.
 */
export function rewriteRegisterPaths(text: string, kind: RegisterTextKind, ctx: RegisterPathContext): RegisterRewrite {
  const spans = registerSpans(text, kind)
  const taken = new Set(spans.filter((s) => s.kind === "source").map((s) => s.path))
  const prefix = `${ctx.group}/`
  const out: string[] = []
  const originOnly: RegisterRewrite["originOnly"] = []
  let cursor = 0
  let changed = 0
  for (const span of spans) {
    const p = span.path
    if (!plain(p) || p.startsWith(`docs/${ctx.missionId}/`) || p.startsWith("docs/00_register/")) continue
    const rest = ctx.groupPrefix && p.startsWith(prefix) ? p.slice(prefix.length) : ""
    if (rest && plain(rest) && !(span.kind === "source" && taken.has(rest))) {
      out.push(text.slice(cursor, span.start), rest)
      cursor = span.start + p.length
      if (span.kind === "source") taken.add(rest)
      changed++
      continue
    }
    if (ctx.inGroup(p)) continue
    if (ctx.inOrigin(p)) originOnly.push({ line: span.line, path: p })
  }
  out.push(text.slice(cursor))
  return { text: changed ? out.join("") : text, changed, originOnly }
}

/**
 * Bytes in, bytes out: the rewrite runs only on text that is valid UTF-8 (decode + encode gives the same bytes), and an
 * unchanged file comes back as the same buffer. `exists` answers K3/K4 from an async pre-pass: the paths that reach K3
 * are collected with a dry run, checked once each (at most `limit` per carry), then the real run reads the answers.
 */
export async function rewriteRegisterBytes(
  bytes: Buffer,
  kind: RegisterTextKind,
  ctx: Omit<RegisterPathContext, "inGroup" | "inOrigin">,
  check: RegisterPathCheck,
) {
  const text = bytes.toString("utf8")
  if (!Buffer.from(text, "utf8").equals(bytes)) return { bytes, changed: 0, originOnly: [] as RegisterRewrite["originOnly"] }
  const asked = new Set<string>()
  rewriteRegisterPaths(text, kind, { ...ctx, inGroup: (p) => (asked.add(p), false), inOrigin: () => false })
  for (const p of asked) await check.add(p)
  const result = rewriteRegisterPaths(text, kind, { ...ctx, inGroup: (p) => check.inGroup(p), inOrigin: (p) => check.inOrigin(p) })
  return { bytes: result.changed ? Buffer.from(result.text, "utf8") : bytes, changed: result.changed, originOnly: result.originOnly }
}

/** An entry at root/p whose every folder on the way is a real folder (lstat, no link followed); a link is not an entry. */
async function realEntry(root: string, p: string) {
  let current = root
  for (const segment of p.split("/")) {
    const stat = await lstat(current).catch(() => undefined)
    if (!stat?.isDirectory() || stat.isSymbolicLink()) return false
    current = path.join(current, segment)
  }
  const stat = await lstat(current).catch(() => undefined)
  return !!stat && !stat.isSymbolicLink()
}

/** The existence answers of one carry, under G and R; distinct paths past `limit` stay unchecked (neither K3 nor K4). */
export class RegisterPathCheck {
  private readonly group = new Map<string, boolean>()
  private readonly origin = new Map<string, boolean>()
  /** Distinct paths that were past the cap. */
  readonly unchecked = new Set<string>()
  constructor(
    private readonly groupRoot: string,
    private readonly originRoot: string,
    private readonly limit: number,
  ) {}
  async add(p: string) {
    if (this.group.has(p) || this.unchecked.has(p)) return
    if (this.group.size >= this.limit) return void this.unchecked.add(p)
    const inGroup = await realEntry(this.groupRoot, p)
    this.group.set(p, inGroup)
    this.origin.set(p, !inGroup && (await realEntry(this.originRoot, p)))
  }
  inGroup(p: string) {
    return this.group.get(p) === true
  }
  inOrigin(p: string) {
    return this.origin.get(p) === true
  }
}
