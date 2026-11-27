// Swarm 1.3.7 row 77 (spec A section 1.3): enterprise-mission is registered as a built-in skill. Pins: the registry
// returns it by name as a built-in with its text, the description is present, at most 600 characters and holds
// "Load it when", the name is reserved, and the triggers stay inside the limits (10 entries, 40 characters per keyword)
// without missionTypes (design-spec owns the design trigger).
import { describe, expect } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { Effect, Layer } from "effect"
import {
  ENTERPRISE_MISSION_SKILL_DESCRIPTION,
  ENTERPRISE_MISSION_SKILL_NAME,
  ENTERPRISE_MISSION_SKILL_TRIGGERS,
  RESERVED_SKILL_NAMES,
  Skill,
} from "../../src/skill"
import { provideTmpdirInstance, testInstanceStoreLayer } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  Layer.mergeAll(LayerNode.compile(Skill.node), LayerNode.compile(CrossSpawnSpawner.node), testInstanceStoreLayer),
)
const FILE = path.join(import.meta.dir, "..", "..", "src", "skill", "enterprise-mission.md")

describe("rel137 row 77: enterprise-mission registry", () => {
  it.live("the registry returns the skill by name as a built-in with the file text", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
      const skill = yield* Skill.Service
      const info = yield* skill.get("enterprise-mission")
      expect(info?.name).toBe("enterprise-mission")
      expect(info?.location).toBe("<built-in>")
      expect(info?.content).toBe(readFileSync(FILE, "utf8"))
      expect(info?.description).toBe(ENTERPRISE_MISSION_SKILL_DESCRIPTION)
      }),
    ),
  )

  it.live("the skill is listed among the available skills", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
      const skill = yield* Skill.Service
      const names = (yield* skill.available()).map((s) => s.name)
      expect(names).toContain("enterprise-mission")
      }),
    ),
  )

  describe("constants", () => {
    const description = ENTERPRISE_MISSION_SKILL_DESCRIPTION
    it.live("description is present, at most 600 characters and says when to load it", () =>
      Effect.sync(() => {
        expect(description.length).toBeGreaterThan(0)
        expect(description.length).toBeLessThanOrEqual(600)
        expect(description).toContain("Load it when")
      }),
    )

    it.live("the name is reserved", () =>
      Effect.sync(() => {
        expect(ENTERPRISE_MISSION_SKILL_NAME).toBe("enterprise-mission")
        expect(RESERVED_SKILL_NAMES.has("enterprise-mission")).toBe(true)
      }),
    )

    it.live("triggers: keywords inside the limits, no mission types, no files", () =>
      Effect.sync(() => {
        const t = ENTERPRISE_MISSION_SKILL_TRIGGERS
        expect(t.keywords).toContain("enterprise mission")
        expect(t.keywords.length).toBeLessThanOrEqual(10)
        for (const keyword of t.keywords) expect(keyword.length).toBeLessThanOrEqual(40)
        expect(t.files).toEqual([])
        expect(t.missionTypes).toEqual([])
      }),
    )
  })
})
