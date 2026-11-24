/**
 * Swarm 1.3.7 group G row G-3a: the import path and the bounded read of the import file (spec G 3.2 line 126;
 * register rev 2 section 5 row 19; security R-G3 path traversal, R-G4 hostile files).
 *
 * Path rule (R-G3), in this order, nothing read before every check passed:
 *  1. Lexical, no file system: the rules of the vendored `checkPathLexical` (NUL, UNC and device paths, alternate data
 *     streams, reserved device names, segments ending in a dot or space; restated in `lexicalImportPath` because the
 *     vendored module does not load under Node's strip-only mode). A relative `path` is joined to the mission's project
 *     folder (never to the process working folder), as `downloadDir` does (safety.ts, 1.3.3 row 69).
 *  2. Inside the session root lexically (`fileRoot`), as `resolveAllowedPath` (safety.ts:200) does.
 *  3. No link anywhere below the root: the real path must equal the lexical path under the real root, so a link,
 *     wherever it points (outside or inside), is refused. Links above the root (macOS `/var` -> `/private/var`) are
 *     the root's own and allowed.
 *  4. `lstat` says regular file; open `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`; `fstat` of the open file must be the same
 *     file (dev, ino) and still regular, so a swap between the checks or a FIFO is never read (register-delta.ts:36).
 *  5. Size from `fstat` before reading: above `IMPORT_FILE_MAX_BYTES` refused `DATA_IMPORT_TOO_LARGE`; the read itself
 *     stops at the cap plus one byte, so a file that grows during the read is refused too.
 *
 * Refusals: `PATH_OUTSIDE_ROOT` (StoreError, existing code; `details.reason` `lexical | outside | link`), `NOT_FOUND`
 * (StoreError, existing code), `DATA_IMPORT_FORMAT` with `reason: not-a-file`, `DATA_IMPORT_TOO_LARGE`.
 * Messages name the path the agent sent; they never quote file content.
 */
import { createHash } from "node:crypto"
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs"
import path from "node:path"
import { StoreError } from "../store/errors.ts"
import { DataToolError } from "./codes.ts"
import { IMPORT_FILE_MAX_BYTES } from "./constants.ts"

const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0)
const CHUNK = 1 << 20

interface ImportFileRef {
  /** Absolute path that was read (no link on it below the root). */
  absolute: string
  /** Path relative to the project folder when inside it (POSIX separators), else the absolute path. */
  recorded: string
}

interface ImportFileBytes extends ImportFileRef {
  bytes: Uint8Array
  sha256: string
  size: number
}

const isWin = process.platform === "win32"
const norm = (p: string) => (isWin ? p.toLowerCase() : p)

function inside(child: string, root: string): boolean {
  const rel = path.relative(norm(root), norm(child))
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))
}

function outside(raw: string, reason: "lexical" | "outside" | "link", message: string): StoreError {
  return new StoreError("PATH_OUTSIDE_ROOT", message, { path: String(raw).slice(0, 200), reason })
}

/** Windows reserved device names, any extension, case-insensitive (same list as the vendored safety.ts). */
const DEVICE_NAME_RE = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i

/**
 * Step 1, the rules of the vendored `checkPathLexical` (`VS/mcp/safety.ts`), restated here because that module uses
 * TypeScript parameter properties, which Node's strip-only mode refuses, and the data store runs under Node too.
 * No file system call. Returns the resolved absolute path; throws the reason text.
 */
/** @internal test seam */
export function lexicalImportPath(raw: string): string {
  if (raw.includes("\u0000")) throw new Error("the path holds a NUL byte")
  if (/^[\\/]{2}/.test(raw) || /^\\\?\?\\/.test(raw)) throw new Error("UNC and device paths are refused; use a local path inside the session folder")
  if (!path.isAbsolute(raw)) throw new Error("the path must be absolute")
  const body = /^[A-Za-z]:/.test(raw) ? raw.slice(2) : raw
  if (body.includes(":")) throw new Error('the path holds ":" outside a drive letter (alternate data streams are refused)')
  for (const seg of body.split(/[\\/]+/)) {
    if (seg === "" || seg === "." || seg === "..") continue
    if (/[. ]$/.test(seg)) throw new Error("a path segment ends in a dot or a space")
    if (DEVICE_NAME_RE.test(seg.trim())) throw new Error("a Windows reserved device name is refused")
  }
  return path.resolve(raw)
}

/** Steps 1-3: the absolute path to read, or a refusal. Reads metadata only (realpath, lstat). */
export function resolveImportPath(raw: string, projectDir: string, fileRoot: string): ImportFileRef {
  if (typeof raw !== "string" || raw.length === 0) throw outside(String(raw), "lexical", "path is required: a file inside the session folder.")
  const joined = path.isAbsolute(raw) ? raw : path.join(projectDir, raw)
  let lexical: string
  try {
    lexical = lexicalImportPath(joined)
  } catch (e) {
    throw outside(raw, "lexical", `the import path is refused: ${(e as Error).message}`)
  }
  const root = path.resolve(fileRoot)
  if (!inside(lexical, root)) throw outside(raw, "outside", `the import path is outside the session folder (${root}); copy the file into the project folder first.`)
  let realRoot: string
  try {
    realRoot = realpathSync(root)
  } catch {
    throw outside(raw, "outside", "the session folder does not exist.")
  }
  const expected = path.join(realRoot, path.relative(root, lexical))
  let real: string
  try {
    real = realpathSync(lexical)
  } catch (e) {
    const code = (e as { code?: string }).code
    // a dangling link is still a link: refuse it as one
    const st = lstatSync(lexical, { throwIfNoEntry: false })
    if (st?.isSymbolicLink()) throw outside(raw, "link", "the import path is a symbolic link; import the real file.")
    throw new StoreError("NOT_FOUND", `${code ?? "ENOENT"}: the import file ${raw} does not exist`, { path: String(raw).slice(0, 200) })
  }
  if (norm(real) !== norm(expected)) {
    if (!inside(real, realRoot)) throw outside(raw, "outside", "the import path resolves outside the session folder through a link.")
    throw outside(raw, "link", "the import path goes through a symbolic link; import the real file.")
  }
  const realProject = (() => {
    try {
      return realpathSync(projectDir)
    } catch {
      return projectDir
    }
  })()
  const recorded = inside(real, realProject) ? path.relative(realProject, real).split(path.sep).join("/") : real
  return { absolute: real, recorded }
}

/** Steps 4-5: open without following a link, same file as checked, regular, within the size cap; sha256 of the bytes. */
export function readImportFile(ref: ImportFileRef, raw: string, maxBytes: number = IMPORT_FILE_MAX_BYTES): ImportFileBytes {
  const notFile = () => new DataToolError("DATA_IMPORT_FORMAT", `${raw} is not a regular file; import a CSV, Markdown or JSON file.`, { reason: "not-a-file" })
  const pre = lstatSync(ref.absolute, { throwIfNoEntry: false })
  if (!pre) throw new StoreError("NOT_FOUND", `ENOENT: the import file ${raw} does not exist`, { path: String(raw).slice(0, 200) })
  if (pre.isSymbolicLink()) throw outside(raw, "link", "the import path is a symbolic link; import the real file.")
  if (!pre.isFile()) throw notFile()
  if (pre.size > maxBytes) throw new DataToolError("DATA_IMPORT_TOO_LARGE", `the file is ${pre.size} bytes, above the import limit of ${maxBytes} bytes; split it.`, { limit: "file", max: maxBytes, bytes: pre.size })
  let fd: number
  try {
    fd = openSync(ref.absolute, OPEN_FLAGS)
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === "ELOOP" || code === "EMLINK") throw outside(raw, "link", "the import path is a symbolic link; import the real file.")
    if (code === "ENOENT") throw new StoreError("NOT_FOUND", `ENOENT: the import file ${raw} does not exist`, { path: String(raw).slice(0, 200) })
    throw e
  }
  try {
    const st = fstatSync(fd)
    if (st.dev !== pre.dev || st.ino !== pre.ino) throw outside(raw, "link", "the import file changed while it was checked; try again.")
    if (!st.isFile()) throw notFile()
    if (st.size > maxBytes) throw new DataToolError("DATA_IMPORT_TOO_LARGE", `the file is ${st.size} bytes, above the import limit of ${maxBytes} bytes; split it.`, { limit: "file", max: maxBytes, bytes: st.size })
    const parts: Buffer[] = []
    let total = 0
    for (;;) {
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, maxBytes + 1 - total))
      const n = readSync(fd, buf, 0, buf.length, null)
      if (n === 0) break
      total += n
      parts.push(n === buf.length ? buf : buf.subarray(0, n))
      if (total > maxBytes) throw new DataToolError("DATA_IMPORT_TOO_LARGE", `the file grew above the import limit of ${maxBytes} bytes while it was read.`, { limit: "file", max: maxBytes })
    }
    const bytes = Buffer.concat(parts, total)
    return { ...ref, bytes, sha256: createHash("sha256").update(bytes).digest("hex"), size: total }
  } finally {
    closeSync(fd)
  }
}
