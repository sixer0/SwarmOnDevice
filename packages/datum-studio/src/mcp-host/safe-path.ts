/**
 * 1.3.8 row 95 (SR-8, register N-49, K-21): the one definition of the "safe path" character set in Studio.
 *
 * A path is printed in a reply text, or linked from a README, only when every character is in this set: no line break,
 * no `<`, `>`, `[`, `]`, backtick or `|` (vendor rule MCP-D4; 1.3.7 row 66, spec D 3.9). Absolute paths are tested too
 * (POSIX or a drive path), so "REL" in the name is historical (spec DATA 8-3).
 *
 * Before 1.3.8 the same class was written four times (project-copy.ts, deliverables.ts, render-wrapper.ts and the app's
 * mission-alerts.ts). The app copy stays a literal and is held equal to `SAFE_REL_PATH` by a parity test (row 96).
 */

/** The character class itself; private so that no reader can build a third length by hand. */
const SAFE_PATH_CLASS = String.raw`[A-Za-z0-9 _.,()@:/\\-]`

/** A safe path of 1-512 characters (project copy lines, final-file lines, README links). */
export const SAFE_REL_PATH = new RegExp(`^${SAFE_PATH_CLASS}{1,512}$`)

/** The same set for 1-1024 characters: figure paths in the render reply (a shorter cap would hide 513-1024 character paths). */
export const SAFE_PATH_LONG = new RegExp(`^${SAFE_PATH_CLASS}{1,1024}$`)
