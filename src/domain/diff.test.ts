import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import fixture from "./__fixtures__/opencode-models-2026-12-03.json" with { type: "json" }
import { computeCatalogDiff } from "./diff.ts"
import { decodeOpenCodeModelsResponse, type OpenCodeModel } from "./model.ts"

const cloneModels = (models: ReadonlyArray<OpenCodeModel>): Array<OpenCodeModel> =>
  structuredClone(models) as Array<OpenCodeModel>

describe("Catalog Diff Engine", () => {
  it.effect("returns no events when two snapshots are identical (even with reordered model arrays)", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)
      const reversed = [...parsed.data].reverse()

      const events = computeCatalogDiff(parsed.data, reversed)
      assert.deepStrictEqual(events, [])
    }))

  it.effect("detects ModelAdded, ModelRemoved, and ModelReappeared", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)
      const base = cloneModels(parsed.data.slice(0, 3))
      const first = base[0]!
      const second = base[1]!
      const third = base[2]!
      const brandNew: OpenCodeModel = {
        ...cloneModels([first])[0]!,
        id: "new-model-x",
        name: "New Model X"
      }
      const returning: OpenCodeModel = {
        ...cloneModels([first])[0]!,
        id: "returning-model-y",
        name: "Returning Model Y"
      }

      // Remove `second`, keep `first` and `third`, add `brandNew` and `returning` (seen in earlier history)
      const next = [first, third, brandNew, returning]
      const events = computeCatalogDiff(base, next, {
        previouslySeenIds: new Set([first.id, second.id, third.id, "returning-model-y"])
      })

      assert.deepStrictEqual(
        events.map((e) => [e._tag, e.modelId]),
        [
          ["ModelRemoved", second.id],
          ["ModelAdded", "new-model-x"],
          ["ModelReappeared", "returning-model-y"]
        ]
      )
    }))

  it.effect("detects PriceChanged (increase & decrease across text, cache, overrides, audio, multipliers)", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)
      const deepseek = parsed.data.find((m) => m.id === "deepseek-v4.1-flash")!
      const argon = parsed.data.find((m) => m.id === "gemini-4-argon")!
      const prev = cloneModels([deepseek, argon])
      const next = cloneModels([deepseek, argon])

      // Decrease input price, increase output price, remove multipliers on deepseek
      next[0] = {
        ...next[0]!,
        cost: {
          ...next[0]!.cost,
          text: {
            ...next[0]!.cost.text,
            input: {
              ...next[0]!.cost.text.input,
              price: 0.1
            },
            output: {
              ...next[0]!.cost.text.output,
              price: 0.9
            }
          }
        }
      }
      delete (next[0]!.cost as { multipliers?: unknown }).multipliers

      // Change audio price on argon
      next[1] = {
        ...next[1]!,
        cost: {
          ...next[1]!.cost,
          audio: {
            input: { price: 3.5 }
          }
        }
      }

      const events = computeCatalogDiff(prev, next)
      const priceEvents = events.filter((e) => e._tag === "PriceChanged")

      assert.strictEqual(priceEvents.length, 4)
      assert.deepStrictEqual(
        priceEvents.map((e) => ({ modelId: e.modelId, field: e.field, direction: e.direction })),
        [
          { modelId: "deepseek-v4.1-flash", field: "multipliers", direction: "changed" },
          { modelId: "deepseek-v4.1-flash", field: "text.input.price", direction: "decrease" },
          { modelId: "deepseek-v4.1-flash", field: "text.output.price", direction: "increase" },
          { modelId: "gemini-4-argon", field: "audio.input.price", direction: "decrease" }
        ]
      )
    }))

  it.effect("detects QuotaChanged, PolicyChanged, LimitsChanged, CapabilitiesChanged, and SilentModelUpdated", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)
      const glm = parsed.data.find((m) => m.id === "glm-5.4")!
      const prev = cloneModels([glm])
      const next = cloneModels([glm])

      next[0] = {
        ...next[0]!,
        canonical_id: "zhipuai/glm-5.4-1203",
        last_updated: "2026-12-04",
        limit: {
          ...next[0]!.limit,
          context: 2_000_000
        },
        capabilities: {
          ...next[0]!.capabilities,
          structured_output: false
        },
        go: {
          ...next[0]!.go,
          monthly_usage: { go: 25, "go-plus": 60, "go-teams": 20 },
          zdr: false,
          training: true
        }
      }

      const events = computeCatalogDiff(prev, next)
      const tags = events.map((e) => e._tag)

      assert.isTrue(tags.includes("QuotaChanged"))
      assert.isTrue(tags.includes("PolicyChanged"))
      assert.isTrue(tags.includes("LimitsChanged"))
      assert.isTrue(tags.includes("CapabilitiesChanged"))
      assert.isTrue(tags.includes("SilentModelUpdated"))
    }))
})
