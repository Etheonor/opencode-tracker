import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect } from "effect"
import fixture from "../domain/__fixtures__/opencode-models-2026-12-03.json" with { type: "json" }
import type { ChangeEvent } from "../domain/diff.ts"
import { decodeOpenCodeModelsResponse } from "../domain/model.ts"
import { getEffectiveTextPricingAt } from "../domain/pricing.ts"
import type { CatalogModelEntryDto } from "./api-schemas.ts"
import {
  type CatalogFilterState,
  defaultCatalogFilterState,
  filterAndSortModels,
  formatEventLabel,
  formatEventSummary,
  formatMultiplierSchedules,
  formatPrice,
  formatQuota,
  formatTokens
} from "./filters.ts"

const buildEntries = (instantIso: string) =>
  Effect.gen(function*() {
    const parsed = yield* decodeOpenCodeModelsResponse(fixture)
    const instant = DateTime.makeUnsafe(instantIso)
    return parsed.data.map(
      (model): CatalogModelEntryDto => ({
        model,
        pricingStatus: getEffectiveTextPricingAt(model, instant),
        latestEvent: null
      })
    )
  })

describe("Web catalog filters & formatters", () => {
  it.effect("filters by search, type, and boolean toggles (Peak x2, Free, ZDR, No Training, Featured, Open Weights)", () =>
    Effect.gen(function*() {
      const entries = yield* buildEntries("2026-12-03T02:00:00Z")

      // Search by id / name / family / canonical_id
      const beamMatches = filterAndSortModels(entries, {
        ...defaultCatalogFilterState,
        search: "reflection/beam"
      })
      assert.strictEqual(beamMatches.length, 1)
      assert.strictEqual(beamMatches[0]?.model.id, "beam-contributor")

      // Peak x2 active filter (02:00 UTC Thu -> DeepSeek models)
      const peakMatches = filterAndSortModels(entries, {
        ...defaultCatalogFilterState,
        peakOnly: true
      })
      assert.strictEqual(peakMatches.length, 2)
      assert.isTrue(peakMatches.every((e) => e.pricingStatus.isPeak))

      // Free / Contributor filter
      const freeMatches = filterAndSortModels(entries, {
        ...defaultCatalogFilterState,
        freeOnly: true
      })
      assert.isTrue(freeMatches.some((e) => e.model.id === "beam-contributor"))
      assert.isTrue(freeMatches.every((e) => e.model.go.monthly_usage === null || e.model.cost.text.input.price === 0))

      // Embedding type filter
      const embeddings = filterAndSortModels(entries, {
        ...defaultCatalogFilterState,
        typeFilter: "embedding"
      })
      assert.strictEqual(embeddings.length, 3)

      // Combined ZDR + No Training + Featured + Open Weights
      const strictPrivacy: CatalogFilterState = {
        ...defaultCatalogFilterState,
        zdrOnly: true,
        noTrainingOnly: true,
        featuredOnly: true,
        openWeightsOnly: true
      }
      const strictResults = filterAndSortModels(entries, strictPrivacy)
      assert.isTrue(strictResults.length > 0)
      assert.isTrue(
        strictResults.every(
          (e) => e.model.go.zdr && !e.model.go.training && e.model.go.featured && e.model.open_weights
        )
      )
    }))

  it.effect("sorts models by inputPrice, outputPrice, context, and goQuota", () =>
    Effect.gen(function*() {
      const entries = yield* buildEntries("2026-12-03T12:00:00Z")

      const byInputAsc = filterAndSortModels(entries, {
        ...defaultCatalogFilterState,
        sortBy: "inputPrice",
        sortDir: "asc"
      })
      assert.strictEqual(byInputAsc[0]?.pricingStatus.effectiveInputPrice, 0)

      const byOutputDesc = filterAndSortModels(entries, {
        ...defaultCatalogFilterState,
        sortBy: "outputPrice",
        sortDir: "desc"
      })
      assert.isTrue(
        (byOutputDesc[0]?.pricingStatus.effectiveOutputPrice ?? 0) >=
          (byOutputDesc[1]?.pricingStatus.effectiveOutputPrice ?? 0)
      )

      const byContextDesc = filterAndSortModels(entries, {
        ...defaultCatalogFilterState,
        sortBy: "context",
        sortDir: "desc"
      })
      assert.isTrue(
        (byContextDesc[0]?.model.limit.context ?? 0) >= (byContextDesc[1]?.model.limit.context ?? 0)
      )

      // Null quotas sort last when sorting ascending/descending cleanly
      const byGoQuotaDesc = filterAndSortModels(entries, {
        ...defaultCatalogFilterState,
        sortBy: "goQuota",
        sortDir: "desc"
      })
      assert.strictEqual(byGoQuotaDesc[0]?.model.go.monthly_usage?.go, 200)
    }))

  it("formats prices, token counts, quotas, and changelog summaries cleanly", () => {
    assert.strictEqual(formatPrice(0), "Free")
    assert.strictEqual(formatPrice(0.15), "$0.15")
    assert.strictEqual(formatPrice(0.0028), "$0.0028")
    assert.strictEqual(formatPrice(4), "$4.00")

    assert.strictEqual(formatTokens(1_000_000), "1M")
    assert.strictEqual(formatTokens(1_048_576), "1.05M")
    assert.strictEqual(formatTokens(384_000), "384K")
    assert.strictEqual(formatTokens(512), "512")

    assert.strictEqual(formatQuota(null), "Unlimited")
    assert.strictEqual(formatQuota(100), "100")

    const events: ReadonlyArray<ChangeEvent> = [
      { _tag: "ModelAdded", modelId: "m1", modelName: "Model 1", family: "glm" },
      { _tag: "ModelRemoved", modelId: "m2", modelName: "Model 2", family: null },
      { _tag: "ModelReappeared", modelId: "m3", modelName: "Model 3", family: "qwen" },
      {
        _tag: "PriceChanged",
        modelId: "m1",
        modelName: "Model 1",
        field: "text.input.price",
        direction: "decrease",
        before: 1.4,
        after: 1.1
      },
      {
        _tag: "QuotaChanged",
        modelId: "m1",
        modelName: "Model 1",
        tier: "go",
        before: 15,
        after: 30
      },
      {
        _tag: "PolicyChanged",
        modelId: "m1",
        modelName: "Model 1",
        field: "zdr",
        before: true,
        after: false
      },
      {
        _tag: "LimitsChanged",
        modelId: "m1",
        modelName: "Model 1",
        field: "context",
        before: 128000,
        after: 1000000
      },
      {
        _tag: "CapabilitiesChanged",
        modelId: "m1",
        modelName: "Model 1",
        field: "modalities",
        before: {},
        after: {}
      },
      {
        _tag: "SilentModelUpdated",
        modelId: "m1",
        modelName: "Model 1",
        field: "canonical_id",
        before: "a/1",
        after: "a/2"
      }
    ]

    const summaries = events.map(formatEventSummary)
    assert.strictEqual(summaries[0], "Added to Go catalog (family: glm)")
    assert.strictEqual(summaries[3], "Input price: $1.40 → $1.10")
    assert.strictEqual(summaries[4], "Go monthly quota: 15 → 30")
    assert.strictEqual(summaries[5], "ZDR: Yes → No")
    assert.strictEqual(summaries[6], "Context limit: 128K → 1M")
    assert.strictEqual(summaries[7], "Modalities updated")
    assert.strictEqual(summaries[8], "Canonical ID: a/1 → a/2")

    assert.strictEqual(
      formatEventSummary({
        _tag: "QuotaChanged",
        modelId: "m1",
        modelName: "Model 1",
        tier: "go-plus",
        before: null,
        after: 60
      }),
      "Go Plus monthly quota: Unlimited → 60"
    )
  })

  it("formats event type badges into readable spaced labels", () => {
    const cases: ReadonlyArray<readonly [ChangeEvent["_tag"], string]> = [
      ["ModelAdded", "Model Added"],
      ["ModelRemoved", "Model Removed"],
      ["ModelReappeared", "Model Reappeared"],
      ["PriceChanged", "Price Changed"],
      ["QuotaChanged", "Quota Changed"],
      ["PolicyChanged", "Policy Changed"],
      ["LimitsChanged", "Limits Changed"],
      ["CapabilitiesChanged", "Capabilities Changed"],
      ["SilentModelUpdated", "Silent Update"]
    ]

    for (const [tag, expected] of cases) {
      assert.strictEqual(formatEventLabel(tag), expected)
    }
  })

  it("formats CapabilitiesChanged and structured PriceChanged diffs into readable summaries", () => {
    const grokModalitiesEvent: ChangeEvent = {
      _tag: "CapabilitiesChanged",
      modelId: "grok-4.7",
      modelName: "Grok 4.7",
      field: "modalities",
      before: { input: ["text", "image/jpeg", "image/png"], output: ["text"] },
      after: { input: ["text", "image/jpeg", "image/png", "image/webp"], output: ["text"] }
    }
    assert.strictEqual(formatEventSummary(grokModalitiesEvent), "Input modalities: +image/webp")

    const bothDirectionsEvent: ChangeEvent = {
      _tag: "CapabilitiesChanged",
      modelId: "m1",
      modelName: "Model 1",
      field: "modalities",
      before: { input: ["text", "audio"], output: ["text"] },
      after: { input: ["text", "image/webp"], output: ["text", "image"] }
    }
    assert.strictEqual(
      formatEventSummary(bothDirectionsEvent),
      "Input modalities: +image/webp, -audio · Output modalities: +image"
    )

    const apiArrayEvent: ChangeEvent = {
      _tag: "CapabilitiesChanged",
      modelId: "m1",
      modelName: "Model 1",
      field: "api",
      before: ["openai-completions"],
      after: ["openai-completions", "openai-responses"]
    }
    assert.strictEqual(formatEventSummary(apiArrayEvent), "APIs: +openai-responses")

    const nestedCapabilitiesEvent: ChangeEvent = {
      _tag: "CapabilitiesChanged",
      modelId: "m1",
      modelName: "Model 1",
      field: "capabilities",
      before: { reasoning: { enabled: false }, tool_call: false },
      after: { reasoning: { enabled: true }, tool_call: true }
    }
    assert.strictEqual(
      formatEventSummary(nestedCapabilitiesEvent),
      "Reasoning: No → Yes · Tool calling: No → Yes"
    )

    const openWeightsEvent: ChangeEvent = {
      _tag: "CapabilitiesChanged",
      modelId: "m1",
      modelName: "Model 1",
      field: "open_weights",
      before: false,
      after: true
    }
    assert.strictEqual(formatEventSummary(openWeightsEvent), "Open weights: No → Yes")

    const multiplierPriceEvent: ChangeEvent = {
      _tag: "PriceChanged",
      modelId: "m1",
      modelName: "Model 1",
      field: "multipliers",
      direction: "changed",
      before: null,
      after: [
        {
          factor: 2,
          when: {
            utc_days: { in: ["mon", "tue", "wed", "thu", "fri"] },
            utc_hours: { gte: "01:00", lt: "04:00" }
          }
        }
      ]
    }
    assert.strictEqual(
      formatEventSummary(multiplierPriceEvent),
      "Peak multipliers: None → x2 · Mon-Fri 01:00-04:00 UTC"
    )
  })

  it.effect("formats Peak multiplier schedules into human-readable UTC windows", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)
      const deepseek = parsed.data.find((m) => m.id === "deepseek-v4.1-flash")!
      const glm = parsed.data.find((m) => m.id === "glm-5.4")!

      assert.deepStrictEqual(formatMultiplierSchedules(deepseek.cost.multipliers), [
        "x2 · Mon-Fri 01:00-04:00, 06:00-10:00 UTC"
      ])
      assert.deepStrictEqual(formatMultiplierSchedules(glm.cost.multipliers), [])
      assert.deepStrictEqual(
        formatMultiplierSchedules([
          {
            factor: 1.5,
            when: {
              utc_days: { in: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] },
              utc_hours: { gte: "12:00", lt: "14:00" }
            }
          }
        ]),
        ["x1.5 · Daily 12:00-14:00 UTC"]
      )
    }))
})
