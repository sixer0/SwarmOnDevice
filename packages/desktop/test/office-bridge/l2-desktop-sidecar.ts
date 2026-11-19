// 1.3.5 F-14 (C57): an L2 sidecar in desktop mode. `opencode serve` holds no desktop nonce, so serve-mode L2 cannot
// exercise CS-2 (the Office result route is bridge-only). This launcher starts the same server the desktop sidecar
// starts: the opencode `node.ts` module through the desktop's own `listenWithNonce` (sidecar-start.ts), which sets
// DesktopNonce before Server.listen. Run by l2-harness `startSidecar({ desktopNonce })` with cwd packages/opencode.
//
// The nonce arrives on stdin as one JSON object (`{ hostname, port, password, desktopNonce }`), never through argv or
// the environment, as in production where it travels only in the in-memory start message. Test values only.
import { listenWithNonce, parseSidecarCommand } from "../../src/main/sidecar-start"
import * as server from "../../../opencode/src/node"

const input = JSON.parse(await Bun.stdin.text()) as Record<string, unknown>
const command = parseSidecarCommand({ type: "start", userDataPath: "", ...input })
if (!command || command.type !== "start") throw new Error("l2-desktop-sidecar: bad start input")
const listener = await listenWithNonce(command, server)
console.log(`l2 desktop sidecar listening on http://${command.hostname}:${command.port}`)

const stop = async () => {
  await Promise.resolve(listener.stop()).catch(() => {})
  process.exit(0)
}
process.on("SIGTERM", () => void stop())
process.on("SIGINT", () => void stop())
