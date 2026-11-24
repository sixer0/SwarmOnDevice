/**
 * Swarm 1.3.7 group G row G-C1: handler signatures of the 7 data tools.
 *
 * A handler gets the arguments after its closed schema passed (typed input) and a context, and returns the typed
 * output or throws `DataToolError` (codes.ts). The extension wrapper (G-9a) turns the output into `okResult` and an
 * error into the mission envelope. Every handler here is a stub that throws `DataNotImplementedError`. The owner row
 * named in `DATA_HANDLER_OWNERS` writes its handler in its own new file with this signature; the wiring row (G-9a)
 * binds the real handlers in place of `DATA_HANDLERS`, so this file keeps a single writer.
 */
import type { MissionLog } from "../mission/tool-result.ts"
import type { HostToolSession } from "../tool-table.ts"
import type { DataToolName } from "../../data-store/constants.ts"
import type { DataToolIO } from "../../data-store/types.ts"

/**
 * What every data handler receives besides its input. Rows that need more (the mission store, the query broker of
 * G-6b1, the session root) add members here by a file request to this module.
 * @internal test seam
 */
export interface DataToolContext {
  tool: DataToolName
  session: HostToolSession
  log: MissionLog
  correlationId: string
}

export type DataToolHandler<N extends DataToolName> = (input: DataToolIO[N]["input"], ctx: DataToolContext) => Promise<DataToolIO[N]["output"]>

type DataToolHandlers = { [N in DataToolName]: DataToolHandler<N> }

/** Thrown by a stub until its owner row lands. Not a refusal code: the host reports it as INTERNAL_ERROR. */
/** @internal test seam */
export class DataNotImplementedError extends Error {
  readonly tool: DataToolName
  readonly owner: string
  constructor(tool: DataToolName, owner: string) {
    super(`${tool} is not implemented yet (owner ${owner})`)
    this.name = "DataNotImplementedError"
    this.tool = tool
    this.owner = owner
  }
}

/** The owner row of each handler (register section 1). */
/** @internal test seam */
export const DATA_HANDLER_OWNERS: Readonly<Record<DataToolName, string>> = {
  studio_data_open: "G-1c",
  studio_data_import: "G-3a",
  studio_data_concept: "G-2c",
  studio_data_migrate: "G-4a",
  studio_data_upsert: "G-5a",
  studio_data_query: "G-6c",
  studio_data_check: "G-8",
}

function stub<N extends DataToolName>(tool: N): DataToolHandler<N> {
  return async () => {
    throw new DataNotImplementedError(tool, DATA_HANDLER_OWNERS[tool])
  }
}

const dataOpen: DataToolHandler<"studio_data_open"> = stub("studio_data_open")
const dataImport: DataToolHandler<"studio_data_import"> = stub("studio_data_import")
const dataConcept: DataToolHandler<"studio_data_concept"> = stub("studio_data_concept")
const dataMigrate: DataToolHandler<"studio_data_migrate"> = stub("studio_data_migrate")
const dataUpsert: DataToolHandler<"studio_data_upsert"> = stub("studio_data_upsert")
const dataQuery: DataToolHandler<"studio_data_query"> = stub("studio_data_query")
const dataCheck: DataToolHandler<"studio_data_check"> = stub("studio_data_check")

/** @internal test seam */
export const DATA_HANDLERS: DataToolHandlers = {
  studio_data_open: dataOpen,
  studio_data_import: dataImport,
  studio_data_concept: dataConcept,
  studio_data_migrate: dataMigrate,
  studio_data_upsert: dataUpsert,
  studio_data_query: dataQuery,
  studio_data_check: dataCheck,
}
