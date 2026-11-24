// datum-query utility process entry (G-6b2; decision C85; delta Q 3.4). Forked and killed by main's query broker
// (datum-studio-host/query-broker.ts) with cwd = Res/datum-studio/ and the allow-list env. electron-vite builds it as the
// main input `datum-query` -> out/main/datum-query.js. It only wires `process.parentPort` to the DS function that runs
// one request (open readOnly with the G-6a guards, application_id check, one-statement check, caps, resultSha256),
// loaded through `virtual:datum-query-process` (DS/src/data-store/, G-6b1).
import { runQueryProcess, type QueryParentPortLike } from "./datum-studio-host/query-broker"

const port = process.parentPort as QueryParentPortLike | undefined
if (!port) throw new Error("datum-query parent port unavailable")

void runQueryProcess(port, () => import("virtual:datum-query-process"))
