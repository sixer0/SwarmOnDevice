// 1.3.7 TM-1b: fixture rows declare `05_implementation/<id>.md` (PV-09 wants a checkable path), and the done gate
// (B2) wants that file to exist, non-empty, written after the row started. Call this after the row is running and
// before it is set to done. Resolves under the project dir, as the gate does for `docs/<mission>/NN_<folder>/<file>`.
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"

export function writeRowOutput(project: string, mission: string, id: string, rel = `05_implementation/${id}.md`): string {
  const file = path.join(project, "docs", mission, rel)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `# Row ${id}\n\nFixture output, written after the row started.\n`)
  return file
}
