// Swarm 1.3.9 row 138 (R4, CONSENT B7, reconciliation C-13 and 8.4): the historical-data (backfill) record and its proof
// are written only by datum-studio's studio_data_backfill, so the person's answer and the proof of their typed words cannot
// be "fixed" with an editor tool. The file tools refuse to write, create or delete these names; the check runs in
// `Reach.missionRootRefusal`, which write, edit and apply_patch all call before any prompt, so it holds with autonomous mode
// on or off and for every agent and subagent. Shell writes are not covered here (reconciliation S3, deferred).
import fs from "node:fs"
import path from "node:path"
import { PathSpelling } from "./path-spelling"

/** The four protected names of C-13, relative to the project folder (`.backfill*.json.*.tmp` is a glob). */
/** @internal test seam */
export const BACKFILL_PROTECTED_RELS = [
  "docs/00_register/backfill.json",
  "docs/00_register/backfill.proof.json",
  "docs/00_register/.backfill*.json.*.tmp",
  "docs/00_register/backfill.json.bak",
] as const

/** Reconciliation 8.4, verbatim. */
/** @internal test seam */
export const BACKFILL_FILE_DENY_TEXT =
  "docs/00_register/backfill.json and backfill.proof.json are written only by studio_data_backfill; only the person changes them, by hand"

// APFS and NTFS are case-insensitive by default: `Docs/00_Register/Backfill.json` opens the record. Row 109c (ISSUE-106-1):
// APFS also folds compatibility forms (U+017F long s -> s, U+FB01 -> fi, U+FB05/U+FB06 -> st, U+212A Kelvin -> k), so a
// name folds with NFKC and then lower case. Measured on APFS over every non-ASCII code point against each 1-3 character
// piece of the protected names: those five are the only ones that land, and NFKC + toLowerCase matches all five, so no
// extra step is needed (NTFS's upcase table maps U+017F to S, also covered).
const foldCase = process.platform === "darwin" || process.platform === "win32"
const fold = (name: string) => (foldCase ? name.normalize("NFKC").toLowerCase() : name.normalize("NFC"))
const MAX_LINKS = 40

/**
 * Row 109c (ISSUE-106-2): Win32 opens `name.`, `name ` (trailing dots and spaces), `name::$DATA` and `name:<stream>` as
 * `name`. Stripped on every platform, because the check cannot see the volume's file system (FAT, exFAT, NTFS and SMB
 * volumes also mount on macOS and Linux) and no tool needs these spellings.
 */
function win32Name(name: string) {
  let out = name
  for (let before = ""; before !== out; ) {
    before = out
    out = out.replace(/:.*$/s, "").replace(/[. ]+$/, "")
  }
  return out === "" ? name : out
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * Row 109c (ISSUE-106-2): the 8.3 short names Windows can give `long`: `<stem>~<n>[.<ext>]`, the part before the dot at most
 * 8 characters, where `<stem>` is a start of the first six characters of the name (leading dots, spaces, `*` and every
 * dot but the last dropped) or its first two plus four hex digits, and `<ext>` is the first three characters after the
 * last dot. Case-insensitive, like the short names themselves.
 */
function shortNames(long: string) {
  const bare = long.replace(/^\.+/, "").replace(/[* ]/g, "")
  const dot = bare.lastIndexOf(".")
  const ext = dot > 0 ? bare.slice(dot + 1, dot + 4) : ""
  const basis = (dot > 0 ? bare.slice(0, dot) : bare).replace(/\./g, "").slice(0, 6)
  const starts = Array.from(basis, (_, i) => escape(basis.slice(0, i + 1)))
  const stem = `(?:${starts.join("|")}|${escape(basis.slice(0, 2))}[0-9a-f]{4})`
  return new RegExp(`^(?=[^.]{1,8}(?:\\.|$))${stem}~\\d+${ext ? `\\.${escape(ext)}` : ""}$`, "i")
}

/**
 * One name of a protected path: the name itself (a `*` matches any run), or one of its 8.3 short names. Row 109r
 * (ISSUE-106R-4): both the folded name as spelled and its Win32 form are judged, because the strip can turn a temp name
 * with a colon (`.backfill:x.json.1.2.tmp`, its own file on macOS and Linux) into a name the glob no longer matches.
 */
function nameMatcher(part: string) {
  const glob = new RegExp(`^${fold(part).split("*").map(escape).join(".*")}$`, "s")
  const short = shortNames(part)
  return (name: string) => {
    const folded = fold(name)
    return [folded, win32Name(folded)].some((form) => glob.test(form) || short.test(form))
  }
}

// Row 109c (code review ISSUE 10): the matcher is built from BACKFILL_PROTECTED_RELS, the one list of protected names.
// datum-studio's temp names are `.<name>.<pid>.<hex>.tmp` for the record, the proof and the .bak (`backfill-record.ts`).
const PROTECTED = BACKFILL_PROTECTED_RELS.map((rel) => rel.split("/").map(nameMatcher))

/** The last names of a tidied absolute path are one of the protected relative paths, whatever the project root. */
function protectedSpelling(file: string) {
  const names = file.split(/[\\/]/).filter((name) => name !== "")
  return PROTECTED.some(
    (parts) => names.length >= parts.length && names.slice(-parts.length).every((name, i) => parts[i](name)),
  )
}

/** Where `file` really lands: every link followed, a missing tail kept, a dangling link followed to its target. */
function landing(file: string, depth = 0): string | undefined {
  if (depth > MAX_LINKS) return undefined
  try {
    return fs.realpathSync.native(file)
  } catch {}
  const parent = path.dirname(file)
  if (parent === file) return file
  let link: string | undefined
  try {
    link = fs.readlinkSync(file)
  } catch {}
  if (link !== undefined) return landing(path.resolve(parent, link), depth + 1)
  const base = landing(parent, depth + 1)
  return base && path.join(base, path.basename(file))
}

/**
 * A file tool may not write, create or delete `file` (as given, relative to `directory`): the name as given, with `~` or
 * `$HOME` expanded (`PathSpelling.expand`) and `..` and duplicate slashes tidied, or where it really lands after every link,
 * is one of the protected names, case folded on a case-insensitive disk. A link loop is judged by the given name alone.
 */
/** @internal test seam */
export function protectedFile(file: string, directory: string): boolean {
  const spelled = PathSpelling.expand(file, PathSpelling.homes())
  const names = spelled.certain ? spelled.names : [file]
  return names.some((name) => {
    const given = path.resolve(directory, name)
    if (protectedSpelling(given)) return true
    const real = landing(given)
    return real !== undefined && protectedSpelling(real)
  })
}

/** The refusal a file tool fails with, before anything is asked. */
class BackfillFileRefused extends Error {
  constructor() {
    super(`This write is not allowed. ${BACKFILL_FILE_DENY_TEXT}`)
    this.name = "BackfillFileRefused"
  }
}

/** The refusal for a tool call whose files (written or taken away) include a protected name, or undefined. */
export function backfillFileRefusal(files: readonly string[], directory: string): BackfillFileRefused | undefined {
  return files.some((file) => protectedFile(file, directory)) ? new BackfillFileRefused() : undefined
}

export * as BackfillFiles from "./backfill-files"
