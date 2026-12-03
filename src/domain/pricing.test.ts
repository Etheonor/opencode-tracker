import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"
import fixture from "./__fixtures__/opencode-models-2026-12-03.json" with { type: "json" }
import { decodeOpenCodeModelsResponse } from "./model.ts"
import { getCurrentPricingStatus, getEffectiveTextPricingAt } from "./pricing.ts"

const loadFixtureModel = (id: string) =>
  Effect.gen(function*() {
    const response = yield* decodeOpenCodeModelsResponse(fixture)
    const found = response.data.find((m) => m.id === id)
    if (!found) {
      throw new Error(`Fixture model not found: ${id}`)
    }
    return found
  })

describe("Peak Hours & Effective Pricing engine", () => {
  it.effect("tracks weekday UTC peak multiplier windows deterministically with TestClock", () =>
    Effect.gen(function*() {
      const deepseek = yield* loadFixtureModel("deepseek-v4.1-flash")

      // Thu 2026-12-03T00:59:59Z — 1 second before first peak window (01:00..04:00 UTC)
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T00:59:59Z")))
      const beforePeak = yield* getCurrentPricingStatus(deepseek)
      assert.isFalse(beforePeak.isPeak)
      assert.strictEqual(beforePeak.factor, 1)
      assert.strictEqual(beforePeak.effectiveInputPrice, 0.15)
      assert.strictEqual(beforePeak.effectiveOutputPrice, 0.6)

      // 01:00:00Z — inside first peak window
      yield* TestClock.adjust("1 second")
      const firstPeakStart = yield* getCurrentPricingStatus(deepseek)
      assert.isTrue(firstPeakStart.isPeak)
      assert.strictEqual(firstPeakStart.factor, 2)
      assert.strictEqual(firstPeakStart.effectiveInputPrice, 0.3)
      assert.strictEqual(firstPeakStart.effectiveOutputPrice, 1.2)

      // 04:00:00Z — exclusive upper bound (lt: "04:00")
      yield* TestClock.adjust("3 hours")
      const betweenPeaks = yield* getCurrentPricingStatus(deepseek)
      assert.isFalse(betweenPeaks.isPeak)
      assert.strictEqual(betweenPeaks.factor, 1)

      // 06:00:00Z — second peak window (06:00..10:00 UTC)
      yield* TestClock.adjust("2 hours")
      const secondPeakStart = yield* getCurrentPricingStatus(deepseek)
      assert.isTrue(secondPeakStart.isPeak)
      assert.strictEqual(secondPeakStart.factor, 2)
      assert.strictEqual(secondPeakStart.effectiveInputPrice, 0.3)
      assert.strictEqual(secondPeakStart.effectiveOutputPrice, 1.2)

      // 10:00:00Z — outside peak again
      yield* TestClock.adjust("4 hours")
      const afterSecondPeak = yield* getCurrentPricingStatus(deepseek)
      assert.isFalse(afterSecondPeak.isPeak)
      assert.strictEqual(afterSecondPeak.factor, 1)

      // Sat 2026-12-05T02:00:00Z — weekend excluded even inside 01:00..04:00 UTC
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-05T02:00:00Z")))
      const weekend = yield* getCurrentPricingStatus(deepseek)
      assert.isFalse(weekend.isPeak)
      assert.strictEqual(weekend.factor, 1)
      assert.strictEqual(weekend.effectiveInputPrice, 0.15)
    }))

  it.effect("returns factor 1 and hasMultipliers false for flat-priced models", () =>
    Effect.gen(function*() {
      const glm = yield* loadFixtureModel("glm-5.4")
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T02:30:00Z")))

      const status = yield* getCurrentPricingStatus(glm)
      assert.isFalse(status.hasMultipliers)
      assert.isFalse(status.isPeak)
      assert.strictEqual(status.factor, 1)
      assert.strictEqual(status.effectiveInputPrice, 1.4)
      assert.strictEqual(status.effectiveOutputPrice, 4.4)
    }))

  it.effect("applies long-context overrides when contextTokens exceeds threshold", () =>
    Effect.gen(function*() {
      const grok = yield* loadFixtureModel("grok-4.7")
      const instant = DateTime.makeUnsafe("2026-12-03T12:00:00Z")

      const standard = getEffectiveTextPricingAt(grok, instant, 100_000)
      assert.strictEqual(standard.effectiveInputPrice, 2)
      assert.strictEqual(standard.effectiveOutputPrice, 6)
      assert.strictEqual(standard.effectiveCacheReadPrice, 0.5)

      const longContext = getEffectiveTextPricingAt(grok, instant, 250_000)
      assert.strictEqual(longContext.effectiveInputPrice, 4)
      assert.strictEqual(longContext.effectiveOutputPrice, 12)
      assert.strictEqual(longContext.effectiveCacheReadPrice, 1)
    }))
})
