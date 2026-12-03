import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit } from "effect"
import fixture from "./__fixtures__/opencode-models-2026-12-03.json" with { type: "json" }
import {
  decodeOpenCodeModelsResponse,
  encodeOpenCodeModelsResponse
} from "./model.ts"

describe("OpenCode Go domain Schema", () => {
  it.effect("decodes all 37 real OpenCode Go models including multipliers, overrides, audio, and contributor tiers", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)

      assert.strictEqual(parsed.object, "list")
      assert.strictEqual(parsed.data.length, 37)

      const byId = new Map(parsed.data.map((m) => [m.id, m]))

      const deepseekFlash = byId.get("deepseek-v4.1-flash")
      assert.isDefined(deepseekFlash)
      assert.strictEqual(deepseekFlash.cost.multipliers?.length, 1)
      assert.strictEqual(deepseekFlash.cost.multipliers?.[0]?.factor, 2)
      assert.deepStrictEqual(deepseekFlash.go.monthly_usage, {
        go: 100,
        "go-plus": 200,
        "go-teams": 105
      })

      const grok = byId.get("grok-4.7")
      assert.isDefined(grok)
      assert.strictEqual(grok.cost.text.input.overrides?.[0]?.when.context?.gt, 200_000)
      assert.strictEqual(grok.cost.text.input.overrides?.[0]?.price, 4)

      const haiku = byId.get("claude-haiku-5-5")
      assert.isDefined(haiku)
      assert.strictEqual(haiku.cost.text.input.cache?.write, 0.125)

      const argon = byId.get("gemini-4-argon")
      assert.isDefined(argon)
      assert.strictEqual(argon.cost.audio?.input?.price, 4)

      const qwen4Max = byId.get("qwen4-max")
      assert.isDefined(qwen4Max)
      assert.deepStrictEqual(qwen4Max.cost.text.input.cache?.write, {
        "5m": 1.875,
        "1h": 3
      })

      const beam = byId.get("beam-contributor")
      assert.isDefined(beam)
      assert.isNull(beam.go.monthly_usage)
      assert.isTrue(beam.go.training)
      assert.isFalse(beam.go.zdr)
      assert.isTrue(beam.go.limited_regions)

      const embedding = byId.get("text-embedding-3-small")
      assert.isDefined(embedding)
      assert.strictEqual(embedding.type, "embedding")
      assert.isUndefined(embedding.knowledge)
    }))

  it.effect("fails cleanly in the Effect error channel on invalid payloads", () =>
    Effect.gen(function*() {
      const missingIdExit = yield* decodeOpenCodeModelsResponse({
        object: "list",
        data: [{ name: "Broken" }]
      }).pipe(Effect.exit)

      assert.isTrue(Exit.isFailure(missingIdExit))

      const wrongGoTypeExit = yield* decodeOpenCodeModelsResponse({
        object: "list",
        data: [
          {
            ...fixture.data[0],
            go: {
              ...fixture.data[0]?.go,
              zdr: "yes"
            }
          }
        ]
      }).pipe(Effect.exit)

      assert.isTrue(Exit.isFailure(wrongGoTypeExit))
    }))

  it.effect("round-trips encoded payload back through decoder", () =>
    Effect.gen(function*() {
      const decoded = yield* decodeOpenCodeModelsResponse(fixture)
      const encoded = yield* encodeOpenCodeModelsResponse(decoded)
      const redecoded = yield* decodeOpenCodeModelsResponse(encoded)

      assert.deepStrictEqual(redecoded, decoded)
    }))
})
