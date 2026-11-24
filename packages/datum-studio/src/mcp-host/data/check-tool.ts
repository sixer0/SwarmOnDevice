/**
 * Swarm 1.3.7 group G row G-8: the tool side of `studio_data_check`: its closed input schema, the handler factory
 * with the `DataToolHandler` signature of handlers.ts (G-9a binds it in place of the stub; this row does not register
 * the tool), and the result builder.
 *
 * R-G6: glossary cells (terms, RUMAH) and prose places come from the document, which may hold pasted source text. The
 * handler returns findings neutralised (`neutralizeDeep`); `dataCheckResult` prints codes, counts, register keys and
 * refs in the open and the finding details only inside `<data-tak-tepercaya>`, marked untrusted in
 * `structuredContent`.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { neutralizeDeep, neutralizeMarkers, untrustedBlock, untrustedFields } from "../../../vendor/scripts/studio/mcp/tool-kit"
import { DATA_FINDING_CODES } from "../../data-store/codes.ts"
import type { DataCheckOutput } from "../../data-store/types.ts"
import { checkData, CHECK_DOCUMENT_ID_MAX, type DataCheckDeps } from "./check.ts"
import type { DataToolHandler } from "./handlers.ts"

const DATA_CHECK_TOOL = "studio_data_check" as const

/** Closed input schema (spec 3.9: `mission`, `documentId`, optional `row`). */
export const DATA_CHECK_INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    mission: { type: "string", minLength: 1 },
    documentId: { type: "string", minLength: 1, maxLength: CHECK_DOCUMENT_ID_MAX },
    row: { type: "string", minLength: 1 },
  },
  required: ["mission", "documentId"],
  additionalProperties: false,
}

/** Findings neutralised (R-G6): a document text can never close or open the untrusted fence. */
/** @internal test seam */
export function fenceCheckOutput(out: DataCheckOutput): DataCheckOutput {
  return { ...out, findings: neutralizeDeep(out.findings) as DataCheckOutput["findings"] }
}

/** The handler G-9a binds. */
function dataCheckHandler(deps: DataCheckDeps): DataToolHandler<"studio_data_check"> {
  return async (input) => fenceCheckOutput(await checkData(input, deps))
}

/** The tool result: verdict, counts and run id in the open; finding messages and details only inside the fence. */
export function dataCheckResult(raw: DataCheckOutput): CallToolResult {
  const out = fenceCheckOutput(raw)
  const nonZero = DATA_FINDING_CODES.filter((c) => out.counts[c] > 0).map((c) => `${c} ${out.counts[c]}`)
  const head = [
    `${DATA_CHECK_TOOL}: ${out.sentence}`,
    `document: ${out.documentId} rev ${out.revisionNo}; verdict: ${out.verdict}; findings: ${nonZero.length > 0 ? nonZero.join(", ") : "none"}`,
    ...(out.runId ? [`checkRun: ${out.runId}`] : []),
  ].map((l) => neutralizeMarkers(l))
  const body = out.findings.map((f) => JSON.stringify(f)).join("\n")
  return {
    content: [{ type: "text", text: out.findings.length > 0 ? `${head.join("\n")}\n${untrustedBlock(body, { sumber: "dokumen-studio" })}` : head.join("\n") }],
    structuredContent: { ok: true, tool: DATA_CHECK_TOOL, ...(neutralizeDeep(out) as Record<string, unknown>), ...untrustedFields(["findings"]) },
  }
}
