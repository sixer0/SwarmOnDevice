// Swarm 1.3.7 IP-4 (C50, request row 80b): wiring pin for the useMissionAlerts mount in pages/session.tsx. Without
// `source` the map-closed done notice keeps no final-file path (row 80 behaviour); row 80b's own tests cover the hook
// with a source, this pin covers that the page passes one.
import { describe, expect, test } from "bun:test"
import path from "node:path"

const SESSION_TSX = path.join(import.meta.dir, "../../session.tsx")

describe("IP-4: session page mounts useMissionAlerts with the mission source", () => {
  test("the useMissionAlerts call passes source: missionSourceOf(platform)", async () => {
    const text = await Bun.file(SESSION_TSX).text()
    const start = text.indexOf("useMissionAlerts({")
    expect(start).toBeGreaterThan(-1)
    // the call's own argument object: up to the first line that closes it at the mount's indent
    const call = text.slice(start, text.indexOf("\n    })", start))
    expect(call).toContain("source: missionSourceOf(platform),")
    expect(text).toContain('import { createMissionControl, missionSessionsOf, missionSourceOf } from "@/pages/session/swarm/mission-poll"')
  })
})
