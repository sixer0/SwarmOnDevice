// @ts-nocheck F-5: MCP results and error bodies are free-form JSON.
// Swarm 1.3.5 follow-up F-5 (review backlog N6). Since row 26, every `StructureIntegrityError` answers HTTP 500 with
// code STRUCTURE_INTEGRITY_REFUSED, including the stored-revision reconstruction throws
// (services/structure/snapshot.ts:152,171,199 via submit/pipeline.ts currentSource, and the v1 -> v2 edit refusal in
// revisions/v2/service.ts:194). The register 10.7 hint was written for the D-258 write guard: it tells the agent to
// report `rincian.differingBlocks`, which only the guard sets. For the other throws the cause is the STORED revision,
// not the content just sent, and there is no differingBlocks to report.
// After F-5: the MCP layer keeps the register hint verbatim when details.differingBlocks is present, and gives the
// stored-revision hint (same "do not change content" rule, reports rincian.revisionId) when it is absent.
// At base: hintFor ignores details, so both bodies get the guard hint naming differingBlocks.
import { useStudioEnv } from "../ported/_env"; useStudioEnv();
import { beforeEach, describe, expect, test } from "bun:test";
import { connect, logs, studioMock } from "../ported/mcp/mcp-harness";
import { hintFor, isGenuineFailure } from "../../vendor/scripts/studio/mcp/outcome";

const CODE = "STRUCTURE_INTEGRITY_REFUSED";
const REGISTER_10_7 =
  "tidak ada yang disimpan; isi bukan penyebabnya: jangan ubah atau buang isi untuk menghindarinya; laporkan correlationId dan rincian.differingBlocks";
const env = { STUDIO_AGENT_ID: "cod-f5n6", STUDIO_MCP_TOOLSETS: "write" };
const DOCID = "cmf5n6doc0000000000000001";
const GUARD_DETAILS = {
  origin: "submit chapter",
  documentId: DOCID,
  revisionId: "rev-guard",
  revisionNo: 3,
  expectedSha256: "a".repeat(64),
  actualSha256: "b".repeat(64),
  blockMismatches: [],
  differingBlocks: [{ pid: "p1", address: "F:controlSheet", type: "controlSheet", slotKey: "controlSheet" }],
};
const BASE_DETAILS = { revisionId: "rev-base", revisionNo: 2, expectedSha256: "a".repeat(64), actualSha256: "b".repeat(64), blockMismatches: [] };

beforeEach(() => {
  logs.length = 0;
});

describe("F-5 N6: STRUCTURE_INTEGRITY_REFUSED hint follows the failing side", () => {
  test("hintFor: guard details keep the register 10.7 text; stored-revision details get their own hint", () => {
    expect(hintFor(CODE)).toBe(REGISTER_10_7);
    expect(hintFor(CODE, GUARD_DETAILS)).toBe(REGISTER_10_7);
    for (const d of [BASE_DETAILS, { revisionId: "r", revisionNo: 1 }, { revisionId: "r", schema: null }, null, "x"]) {
      const h = hintFor(CODE, d);
      expect(h, JSON.stringify(d)).not.toContain("differingBlocks");
      expect(h).toContain("rincian.revisionId");
      expect(h).toContain("jangan ubah atau buang isi");
      expect(h).not.toContain("\n");
    }
    // other codes ignore details
    expect(hintFor("BASE_CONFLICT", BASE_DETAILS)).toBe(hintFor("BASE_CONFLICT"));
    expect(isGenuineFailure(CODE, 500)).toBe(true);
  });

  test("through the MCP server: a 500 without differingBlocks prints the stored-revision hint, with it the register hint", async () => {
    for (const [details, guard] of [
      [BASE_DETAILS, false],
      [GUARD_DETAILS, true],
    ] as const) {
      const m = studioMock({
        [`GET /api/studio/documents/${DOCID}`]: () => ({
          status: 500,
          body: { code: CODE, error: "reconstructed snapshot sha256 differs from stored snapshotSha256", details },
        }),
      });
      const { call } = await connect({ fetch: m.f, env });
      const r = await call("studio_edit", { documentId: DOCID, edits: [{ find: "a", replace: "b" }] });
      expect(r.isError).toBe(true);
      expect(r.data.code).toBe(CODE);
      const line = r.text.split("\n").find((l: string) => l.startsWith("petunjuk: "));
      expect(line).toBeDefined();
      if (guard) expect(line).toBe(`petunjuk: ${REGISTER_10_7}`);
      else {
        expect(line).not.toContain("differingBlocks");
        expect(line).toContain("rincian.revisionId");
      }
    }
  });
});
