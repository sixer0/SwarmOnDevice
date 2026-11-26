// 1.3.5 row 22 (T-03, AC-T03-1..3): the final report lists every object created or changed, by id.
// Skill text only. The system prompt line in session/prompt/gsp-workflow.txt is a pinned spec (system.test.ts) and is
// not touched; this file checks that it still reads as before.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { Skill } from "../../src/skill"

const MC = Skill.MISSION_CONTROL_SKILL_CONTENT
const WF = Skill.SWARM_WORKFLOW_SKILL_CONTENT

// register 10.3, verbatim except the tool name: the skill names callable, prefixed tools (row13-mc3, mission-control-skill
// tests), so "studio_mission_list" is written datum-studio_studio_mission_list (row 22 decision, see 22_t03_report_sentence.md)
const T03_SENTENCE =
  'The final report and your last message list every object you created or changed in this task, each with its id: missions (draft ones too), rows, decisions, documents with revision, rendered files, skill drafts and memory entries; before writing "none", check datum-studio_studio_mission_list and your own tool calls.'
const PINNED_S8 =
  'write the final report, and write its mission index entry with the remember tool: kind "index", missionId, and text "YYYY-MM-DD <mission-id> | <outcome> | triggers: k1, k2 | docs/<mission-id>/10_report/report.md" (one line, at most 300 characters).'
const T03_WORKFLOW =
  "the files and Studio objects created or changed (missions including drafts, documents, skill drafts), each by id"

describe("T-03 final report lists created objects", () => {
  test("AC-T03-1: mission-control section 8 carries the sentence on the pinned line, before Close in one call", () => {
    const s8 = MC.slice(MC.indexOf("## 8. Pause and close"), MC.indexOf("## Refusals"))
    expect(MC.split(T03_SENTENCE).length - 1).toBe(1)
    const line = s8.split("\n").find((l) => l.includes(PINNED_S8))
    expect(line).toBeDefined()
    expect(line!.indexOf(T03_SENTENCE)).toBeGreaterThan(line!.indexOf(PINNED_S8))
    expect(s8.indexOf(T03_SENTENCE)).toBeLessThan(s8.indexOf("Close in one call"))
  })

  test("AC-T03-2: swarm-workflow section 7 item 2 names Studio objects by id", () => {
    const close = WF.slice(WF.indexOf("## 7. Close"), WF.indexOf("## docs/ folder"))
    const item2 = close.split("\n").find((l) => l.startsWith("2. Write docs/<task>/10_report/report.md"))
    expect(item2).toBeDefined()
    expect(item2).toContain(T03_WORKFLOW)
    expect(item2).not.toContain("the decisions made on their behalf, the files created or changed,")
  })

  test("AC-T03-3: the pinned system-prompt line is unchanged; caps and privacy guard hold", () => {
    const prompt = readFileSync(path.join(import.meta.dir, "../../src/session/prompt/gsp-workflow.txt"), "utf8")
    expect(prompt).toContain("which files you created or changed")
    expect(prompt).not.toContain("Studio objects")
    // 1.3.7 row 149 (moved in row 116): +2 pointer lines to studio://skema/mission, 177 -> 179 (cap 180).
    expect(MC.replace(/\n$/, "").split("\n").length).toBe(179)
    expect(Buffer.byteLength(MC)).toBeLessThanOrEqual(24_354) // row 99 (O6)
    expect(WF.split("\n").length).toBeLessThanOrEqual(150)
    for (const text of [MC, WF]) expect(/ses_[0-9a-f]/i.test(text)).toBe(false)
  })
})
