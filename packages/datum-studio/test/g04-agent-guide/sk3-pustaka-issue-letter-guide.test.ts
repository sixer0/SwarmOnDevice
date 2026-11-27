// Swarm 1.3.5 row SK-3 (spec 04 §2.7 P10, P11, §1.4, §1.6; decisions U12, U16, U17, C55, C59): the Studio agent
// guide and the dokumen-klien recipe name the fifth mark PUSTAKA, the print rule (only PEMASOK and PUSTAKA are
// printed), the [PUBLIC-SOURCE] alias change, the file-name form `Rev C.012`, and the person-only issue letter.
// Values that the code owns (marks, printed marks, the carrier mark, the refusal codes) are read from the code.
// Red at base: none of the PUSTAKA lines and no issue-letter paragraph are in the guide.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { PROVENANCE_MARKS, PRINTED_PROVENANCE_MARKS } from "../../vendor/src/lib/studio/contract/enums"
import { MCP_DOC_RECIPE } from "../../vendor/scripts/studio/mcp/resources"
import { DOC_REV_ISSUE_MARK, docRevIssueContext } from "../../src/mcp-host/mission/doc-rev-issue"
import { nextCall } from "../../src/mcp-host/mission/next-call"

const ROOT = path.join(import.meta.dir, "..", "..")
const GUIDE = readFileSync(path.join(ROOT, "vendor", "docs", "STUDIO-AGENT-GUIDE.md"), "utf8")
const flat = (s: string) => s.replace(/\s+/g, " ")
const section = (from: string, to: string) => {
  const s = GUIDE.indexOf(from)
  return s < 0 ? "" : flat(GUIDE.slice(s, GUIDE.indexOf(to, s + from.length)))
}
const S83 = section("### 8.3 ", "\n### 8.4 ")
const P10 = "Studio prints only PEMASOK and PUSTAKA; the other marks are required as data and not printed."
const P11 = "`[PUBLIC-SOURCE]` is mapped to `PUSTAKA` (since 1.3.5; before, `TERUKUR`)"

describe("SK-3: PUSTAKA in the agent guide (P10, P11)", () => {
  test("both mark lists (source, rail) name every mark of the enum, and P10 follows each, as one unwrapped line", () => {
    const list = PROVENANCE_MARKS.map((m) => `\`${m}\``).join(", ")
    expect(flat(GUIDE)).toContain(`\`provenance\` opsional (${list})`)
    expect(flat(GUIDE)).toContain(`(\`TERUKUR\`, ${PROVENANCE_MARKS.slice(1).map((m) => `\`${m}\``).join(", ")}) menandai provenans`)
    expect(GUIDE.split("\n").filter((l) => l.startsWith(P10))).toHaveLength(2)
    expect([...PRINTED_PROVENANCE_MARKS].sort()).toEqual(["PEMASOK", "PUSTAKA"])
  })

  test("paragraph markers carry [PUSTAKA]; the alias line is P11 verbatim, in the guide and the recipe", () => {
    expect(GUIDE).toContain("`[ASUMSI]`, `[PUSTAKA]`, `[SUMBER: x]`")
    expect(GUIDE).toContain(P11)
    expect(GUIDE).not.toContain("`[PUBLIC-SOURCE]` dipetakan ke `TERUKUR`")
    expect(MCP_DOC_RECIPE).toContain("`[TERUKUR]`, `[PUSTAKA]`, `[SUMBER: x]`")
    expect(MCP_DOC_RECIPE).toContain(P11)
  })
})

describe("SK-3: revision name and issue letter in 8.3 (U14, U17)", () => {
  test("file name form, example with an invented number, old names still accepted", () => {
    expect(S83).toContain("`<Judul> <nomor> Rev <X>.<NNN>.<ext>`")
    expect(S83).toContain("`Laporan Uji Lapangan 012-UJI-KT-XI-2026 Rev C.012.pdf`")
    expect(GUIDE).not.toContain("Rev<X> rev<N>.<ext>")
    expect(GUIDE).not.toContain("Nama final membawa `rev<N>`")
  })

  test("the issue-letter paragraph names the refusal, the carrier the code reads, and the request-time codes", () => {
    const line = docRevIssueContext({ documentId: "<id>", from: "<huruf>", to: "<huruf berikut>" })
    expect(line.startsWith(`${DOC_REV_ISSUE_MARK} document=`)).toBe(true)
    expect(S83).toContain(`\`${line}\``)
    for (const code of ["DOC_REV_PERSON_ONLY", "DOC_REV_NOT_ISSUED", "DOC_REV_LETTER_EXHAUSTED"]) {
      expect(nextCall(code)).not.toBe(nextCall("SK3_NO_SUCH_CODE"))
      expect(S83).toContain(`\`${code}\``)
    }
    expect(S83).toContain("`approve` lalu `decline`")
    expect(S83).toContain("`Rev B.013` mengikuti `Rev A.012`")
    // the guide never tells an agent to answer the request itself
    expect(S83).not.toContain("by: user")
  })
})
