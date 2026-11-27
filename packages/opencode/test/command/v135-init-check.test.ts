// Swarm 1.3.5 row IN-5 (decisions U21, C71; U20 binding): the similarity rules of the /init check
// (src/command/init-check.ts). Red at base: the module does not exist. Synthetic inputs only.
import { describe, expect, test } from "bun:test"
import { InitBlock } from "../../src/command/init-block"
import { InitCheck } from "../../src/command/init-check"

const START = "<!-- swarm:init:start v1 -->"
const END = "<!-- swarm:init:end -->"
const stamped = (before: string | undefined, after: string) => {
  const result = InitBlock.checkWrite(before, after)
  if (!result.ok) throw new Error(result.message)
  return result.text
}

describe("normalise and keywords", () => {
  test("marks, case, links and punctuation go; letters of any script stay", () => {
    expect(InitCheck.normalize("## Run `bun test` -- ONE file!")).toBe("run bun test one file")
    expect(InitCheck.normalize("- [x] See [the guide](https://example.test/g) now.")).toBe("see the guide now")
    expect(InitCheck.normalize("3. Gunakan bahasa Indonesia baku.")).toBe("gunakan bahasa indonesia baku")
    expect(InitCheck.normalize("ｂｕｎ　ｔｅｓｔ")).toBe("bun test")
  })

  test("keywords drop short words, stop words and negations", () => {
    expect([...InitCheck.keywords("Do not run the full suite in CI")].sort()).toEqual(["full", "run", "suite"])
    expect([...InitCheck.keywords("Jangan pakai kamu untuk pembaca")].sort()).toEqual(["kamu", "pakai", "pembaca"])
  })
})

describe("R1 same line (drop)", () => {
  test("equal after normalising, with 2+ keywords", () => {
    expect(InitCheck.similar("- Run tests with `bun test`.", "Run tests with bun test")).toBe("R1")
    // One keyword is not enough to call two lines the same.
    expect(InitCheck.similar("- Tests.", "tests")).toBeUndefined()
  })

  test("Jaccard >= 0.8 with 3+ keywords on each side", () => {
    // {run, single, test, file, bun} vs {run, single, test, file, bun, only}: 5/6 = 0.83
    expect(InitCheck.similar("Run a single test file with bun", "Only run a single test file with bun")).toBe("R1")
  })
})

describe("C1 conflict (report)", () => {
  test("same topic, only one side negated", () => {
    expect(InitCheck.similar("Commit messages use English imperative mood", "Commit messages never use English imperative mood")).toBe("C1")
  })

  test("both name a language for replies and they differ", () => {
    expect(InitCheck.similar("Reply in Indonesian.", "Always answer the person in English.")).toBe("C1")
    // A language named without a reply or text topic is not a language rule.
    expect(InitCheck.similar("The Indonesian client", "English summary file")).toBeUndefined()
  })
})

describe("R2 similar line (report)", () => {
  test("3+ shared keywords and Jaccard >= 0.5, below R1", () => {
    // {studio, documents, follow, datum, house, style} vs {studio, documents, follow, datum, rules}: 4/7 = 0.57
    expect(InitCheck.similar("Studio documents follow datum house style", "Studio documents follow datum rules")).toBe("R2")
  })

  test("unrelated lines are not similar", () => {
    expect(InitCheck.similar("Use pnpm for installs", "The API lives in packages/server")).toBeUndefined()
  })
})

describe("R3 same topic heading (report)", () => {
  test("equal headings or keyword Jaccard >= 0.5", () => {
    expect(InitCheck.sameTopic("### Language and style", "## Language")).toBe(true)
    expect(InitCheck.sameTopic("## Testing", "# testing")).toBe(true)
    expect(InitCheck.sameTopic("## Studio and Mission Control", "## Testing")).toBe(false)
  })

  test("headings are only compared with headings and are never dropped", () => {
    const findings = InitCheck.compare({
      own: [{ text: "## Testing", where: "block", heading: true, kind: "block" }],
      person: [{ text: "Testing", where: "AGENTS.md line 1" }, { text: "## Testing", where: "AGENTS.md line 3", heading: true }],
      keys: [],
    })
    expect(findings.map((item) => [item.rule, item.action, item.person.where])).toEqual([["R3", "report", "AGENTS.md line 3"]])
  })
})

describe("R4 same memory key (report)", () => {
  test("a note the person wrote or edited with an init key is reported as kept", () => {
    const input = InitCheck.collect(undefined, [
      { id: "n1", text: "[swarm-init L2-infra] my own map of the networking domains", source: "user", kind: "init" },
      { id: "n2", text: "[swarm-init L1] stages to library areas", source: "agent", kind: "init" },
    ])
    expect(input.keys).toEqual([{ key: "L2-infra", where: "memory note n1" }])
    const findings = InitCheck.compare(input)
    expect(findings.filter((item) => item.rule === "R4").map((item) => item.person.text)).toEqual(["[swarm-init L2-infra]"])
    expect(findings.every((item) => item.action === "report")).toBe(true)
  })
})

describe("collect: whose line is whose", () => {
  const person = "# Persona\nReply in English.\nRun tests with bun test.\n"
  const block = [START, "## Swarm (managed by /init)", "Run tests with bun test.", "Kept: always cite the file.", "Reply in Indonesian.", END].join("\n")
  const file = stamped(person, person + "\n" + block + "\n")

  test("outside text and kept lines are the person's; the rest of the block is /init's", () => {
    const input = InitCheck.collect({ name: "AGENTS.md", text: file }, [], ["Kept: always cite the file."])
    expect(input.own.map((item) => item.text)).toEqual(["## Swarm (managed by /init)", "Run tests with bun test.", "Reply in Indonesian."])
    expect(input.person.map((item) => item.where)).toEqual([
      "AGENTS.md line 1",
      "AGENTS.md line 2",
      "AGENTS.md line 3",
      "AGENTS.md line 8 (the person's line in the block)",
    ])
    const findings = InitCheck.compare(input)
    expect(findings.map((item) => [item.rule, item.action, item.own?.text])).toEqual([
      ["R1", "drop", "Run tests with bun test."],
      ["C1", "report", "Reply in Indonesian."],
    ])
  })

  test("a block the person edited by hand is all theirs: nothing is dropped", () => {
    const edited = file.replace("Reply in Indonesian.", "Reply in Indonesian, please.")
    expect(InitBlock.split(edited)?.edited).toBe(true)
    const input = InitCheck.collect({ name: "AGENTS.md", text: edited }, [])
    expect(input.own).toEqual([])
    expect(InitCheck.compare(input).filter((item) => item.action === "drop")).toEqual([])
  })

  test("F-20: after a G6-allowed write the person's lines in the block are still theirs, so none is dropped", () => {
    const persona = "# Team\n\nAlways answer in Indonesian.\n"
    const run1 = stamped(persona, persona + "\n" + [START, "- Use bun test.", END].join("\n") + "\n")
    // The person repeats an outside rule inside the block by hand; a later write keeps it (G6) and adds a line.
    const handEdited = run1.replace("- Use bun test.", "- Use bun test.\n- Always answer in Indonesian.")
    const run2 = stamped(handEdited, persona + "\n" + [START, "- Use bun test.", "- Always answer in Indonesian.", "- Added.", END].join("\n") + "\n")
    expect(InitBlock.split(run2)?.edited).toBe(true)
    const input = InitCheck.collect({ name: "AGENTS.md", text: run2 }, [])
    expect(input.own).toEqual([])
    expect(InitCheck.compare(input).filter((item) => item.action === "drop")).toEqual([])
  })

  test("a file without a block is all the person's", () => {
    const input = InitCheck.collect({ name: "SWARM.md", text: person }, [])
    expect(input.own).toEqual([])
    expect(input.person).toHaveLength(3)
  })

  test("notes: person notes are compared, ordinary agent notes and index entries are left out, init body lines can drop", () => {
    const input = InitCheck.collect(undefined, [
      { id: "u1", text: "Library: networking cards first, then the assurance chain", source: "user", body: "NET | kartu 04_KNOWLEDGE-CARDS/NET/a.md" },
      { id: "a1", text: "Run tests with bun test", source: "agent" },
      { id: "i1", text: "2026-11-19 m | done | triggers: a | docs/m/r.md", source: "agent", kind: "index", missionId: "m" } as never,
      { id: "a2", text: "[swarm-init L2-infra] infra domains", source: "agent", kind: "init", body: "NET | kartu 04_KNOWLEDGE-CARDS/NET/a.md\nRF | kartu 04_KNOWLEDGE-CARDS/RF/b.md" },
    ])
    expect(input.person.map((item) => item.where)).toEqual(["memory note u1", "memory note u1 (body)"])
    expect(input.own.map((item) => [item.kind, item.text])).toEqual([
      ["note-line", "infra domains"],
      ["note-body", "NET | kartu 04_KNOWLEDGE-CARDS/NET/a.md"],
      ["note-body", "RF | kartu 04_KNOWLEDGE-CARDS/RF/b.md"],
    ])
    const findings = InitCheck.compare(input)
    expect(findings.map((item) => [item.rule, item.action, item.own?.text])).toEqual([
      ["R1", "drop", "NET | kartu 04_KNOWLEDGE-CARDS/NET/a.md"],
    ])
  })

  test("a note's own line is reported, never dropped", () => {
    const findings = InitCheck.compare(
      InitCheck.collect(undefined, [
        { id: "u1", text: "Networking fiber radio domains map", source: "user" },
        { id: "a1", text: "[swarm-init L2-infra] Networking fiber radio domains map", source: "agent", kind: "init" },
      ]),
    )
    expect(findings.map((item) => [item.rule, item.action])).toEqual([["R1", "report"]])
  })
})

describe("apply: only /init's dropped lines go", () => {
  test("the person's bytes and every other line stay; the guard accepts the write", () => {
    const person = "# Persona\r\nReply in English.  \r\nRun tests with bun test.\r\n"
    const block = [START, "## Swarm (managed by /init)", "Run tests with bun test.", "Studio is ready (checked 2026-11-19).", END].join("\n")
    const before = stamped(person, person + "\n" + block + "\n")
    const split = InitBlock.split(before)!
    const findings = InitCheck.compare(InitCheck.collect({ name: "AGENTS.md", text: before }, []))
    const body = InitCheck.apply(split.body, findings)
    expect(body).toBe("## Swarm (managed by /init)\nStudio is ready (checked 2026-11-19).\n")
    const after = stamped(before, split.before + START + "\n" + body + END + split.after)
    expect(after.startsWith(person)).toBe(true)
    expect(InitBlock.split(after)?.before).toBe(split.before)
    expect(InitBlock.split(after)?.after).toBe(split.after)
    // A report finding or a note finding never removes a block line.
    expect(InitCheck.apply("a\nb\n", [{ rule: "R2", action: "report", own: { text: "a", where: "", kind: "block" }, person: { text: "a", where: "" }, proposal: "" }])).toBe("a\nb\n")
    expect(InitCheck.apply("a\nb\n", [{ rule: "R1", action: "drop", own: { text: "a", where: "", kind: "note-body" }, person: { text: "a", where: "" }, proposal: "" }])).toBe("a\nb\n")
  })
})

describe("render", () => {
  test("Drop lines are exact; Report items carry a proposal; an empty list says so", () => {
    const findings: InitCheck.Finding[] = [
      { rule: "R1", action: "drop", own: { text: "Run tests with bun test.", where: "AGENTS.md line 6 (/init's block)", kind: "block" }, person: { text: "Run tests with bun test.", where: "AGENTS.md line 3" }, proposal: "x" },
      { rule: "C1", action: "report", own: { text: "Reply in Indonesian.", where: "AGENTS.md line 7 (/init's block)", kind: "block" }, person: { text: "Reply in English.", where: "AGENTS.md line 2" }, proposal: "The lines disagree." },
    ]
    const text = InitCheck.render(findings, ["File: AGENTS.md"])
    expect(text).toContain("Drop (1):")
    expect(text).toContain("\n- Run tests with bun test.\n")
    expect(text).toContain("Report (1): for the person to decide.")
    expect(text).toContain("- C1: AGENTS.md line 7 (/init's block) \"Reply in Indonesian.\" / AGENTS.md line 2 \"Reply in English.\"")
    expect(text).toContain("Proposal: The lines disagree.")
    expect(InitCheck.render([], [])).toContain("Drop (0)")
  })
})
