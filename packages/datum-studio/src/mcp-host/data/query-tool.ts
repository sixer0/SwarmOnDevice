/**
 * Swarm 1.3.7 group G row G-6c: the tool side of `studio_data_query`: its closed input schema, the handler factory
 * with the `DataToolHandler` signature of handlers.ts (G-9a binds it in place of the stub), and the result builder
 * with the R-G6 fence (spec G 3 common rules: "source cell values come back inside the untrusted fence",
 * `UNTRUSTED_TAG` and `neutralizeDeep` of the vendored tool kit).
 *
 * R-G6 (crawled content as instructions): every returned cell and column name is source text. The handler returns
 * them neutralised (`neutralizeDeep`: a text cannot open or close the fence), and `dataQueryResult` puts them in the
 * text only inside `<data-tak-tepercaya>` with the notice line, and marks `columns` and `rows` as untrusted fields in
 * `structuredContent`. Ids, counts, the token and the `data-log:` line stay outside the block.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { neutralizeDeep, neutralizeMarkers, untrustedBlock, untrustedFields } from "../../../vendor/scripts/studio/mcp/tool-kit"
import type { DataQueryOutput } from "../../data-store/types.ts"
import type { DataToolHandler } from "./handlers.ts"
import { queryData, type DataQueryDeps } from "./query.ts"

const DATA_QUERY_TOOL = "studio_data_query" as const

/** Closed input schema (spec 3.7; caps checked again by `checkQueryInput`, which also enforces "exactly one source"). */
export const DATA_QUERY_INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    mission: { type: "string", minLength: 1 },
    row: { type: "string", minLength: 1 },
    sql: { type: "string", minLength: 1, maxLength: 20_000 },
    view: { type: "string", pattern: "^v_[a-z][a-z0-9_]*$" },
    queryId: { type: "string", pattern: "^Q-[0-9]{4}$" },
    params: { type: "array", maxItems: 50, items: { type: ["string", "number", "null"] } },
    limit: { type: "integer", minimum: 1, maximum: 1_000 },
    save: { type: "object", properties: { purpose: { type: "string" } }, required: ["purpose"], additionalProperties: false },
  },
  required: ["mission"],
  additionalProperties: false,
}

/** Columns and rows neutralised (R-G6): a cell can never close or open the untrusted fence. */
function fenceQueryOutput(out: DataQueryOutput): DataQueryOutput {
  return { ...out, columns: neutralizeDeep(out.columns) as string[], rows: neutralizeDeep(out.rows) as unknown[][] }
}

/** The handler G-9a binds: the core, then the fence on the returned cells. */
/** @internal test seam */
export function dataQueryHandler(deps: DataQueryDeps): DataToolHandler<"studio_data_query"> {
  return async (input) => fenceQueryOutput(await queryData(input, deps))
}

/** The tool result: ids, counts, token and log line in the open; columns and rows only inside the fence. */
export function dataQueryResult(raw: DataQueryOutput): CallToolResult {
  const out = fenceQueryOutput(raw)
  const head = [
    `${DATA_QUERY_TOOL}: ${out.sentence}`,
    `rows: ${out.rowCount} (shown ${out.rows.length}${out.truncated ? ", truncated" : ""}${out.truncatedCells ? `, ${out.truncatedCells} cells cut` : ""}); columns: ${out.columns.length}; schemaVersion: ${out.schemaVersion}`,
    `resultSha256: ${out.resultSha256}`,
    ...(out.queryId ? [`queryId: ${out.queryId}`] : []),
    ...(out.runId ? [`runId: ${out.runId}`] : []),
    ...(out.evidence ? [`evidence: ${out.evidence}`] : []),
    ...(out.registerEntry ? [`registerEntry: ${JSON.stringify(out.registerEntry)}`] : []),
    ...(out.dataLog ? [out.dataLog] : []),
  ].map((l) => neutralizeMarkers(l))
  const body = [JSON.stringify(out.columns), ...out.rows.map((r) => JSON.stringify(r))].join("\n")
  return {
    content: [{ type: "text", text: `${head.join("\n")}\n${untrustedBlock(body, { sumber: "data-proyek" })}` }],
    structuredContent: { ok: true, tool: DATA_QUERY_TOOL, ...(neutralizeDeep(out) as Record<string, unknown>), ...untrustedFields(["columns", "rows"]) },
  }
}
