/**
 * Swarm 1.3.7 group G row G-C1: handler signatures of the 7 data tools.
 *
 * A handler gets the arguments after its closed schema passed (typed input) and a context, and returns the typed
 * output or throws `DataToolError` (codes.ts). The extension wrapper (G-9a) turns the output into `okResult` and an
 * error into the mission envelope. 1.3.7 G-V5E (G4-3): the G-C1 stub table (`DATA_HANDLERS`, `DATA_HANDLER_OWNERS`,
 * `DataNotImplementedError`) is gone; the extension registers the real handlers, so only the signatures stay.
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
