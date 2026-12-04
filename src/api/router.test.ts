import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import fixture from "../domain/__fixtures__/opencode-models-2026-12-03.json" with { type: "json" }
import { decodeOpenCodeModelsResponse, type OpenCodeModel } from "../domain/model.ts"
import { OpenCodeClient } from "../services/opencode-client.ts"
import { SyncCatalog } from "../services/sync-catalog.ts"
import { TrackerRepository } from "../services/tracker-repo.ts"
import { handleApiRequest } from "./router.ts"

const makeTestLayer = (upstreamModels?: ReadonlyArray<OpenCodeModel>) => {
  const fakeHttpLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(
            JSON.stringify(
              upstreamModels ? { object: "list", data: upstreamModels } : fixture
            ),
            {
              status: 200,
              headers: { "content-type": "application/json" }
            }
          )
        )
      )
    )
  )

  return SyncCatalog.layer.pipe(
    Layer.provideMerge(OpenCodeClient.layerWithoutHttp.pipe(Layer.provide(fakeHttpLayer))),
    Layer.provideMerge(TrackerRepository.layerInMemory)
  )
}

describe("API router", () => {
  it.effect("serves /api/health using Clock/DateTime and /api/models with live peak-hours status", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)

      yield* Effect.gen(function*() {
        // 02:00 UTC Thursday -> deepseek peak x2 active
        yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T02:00:00Z")))

        const healthRes = yield* handleApiRequest(new Request("https://tracker.local/api/health"))
        assert.strictEqual(healthRes.status, 200)
        const healthBody = (yield* Effect.promise(() => healthRes.json())) as {
          status: string
          timestamp: string
        }
        assert.strictEqual(healthBody.status, "ok")
        assert.strictEqual(healthBody.timestamp, "2026-12-03T02:00:00.000Z")

        // Empty DB returns empty catalog
        const emptyModelsRes = yield* handleApiRequest(new Request("https://tracker.local/api/models"))
        assert.strictEqual(emptyModelsRes.status, 200)
        const emptyModelsBody = (yield* Effect.promise(() => emptyModelsRes.json())) as {
          snapshot: unknown
          models: Array<unknown>
        }
        assert.isNull(emptyModelsBody.snapshot)
        assert.deepStrictEqual(emptyModelsBody.models, [])

        // Seed via SyncCatalog
        const sync = yield* SyncCatalog
        yield* sync.syncPayload(parsed)

        const peakModelsRes = yield* handleApiRequest(new Request("https://tracker.local/api/models"))
        assert.strictEqual(peakModelsRes.status, 200)
        const peakBody = (yield* Effect.promise(() => peakModelsRes.json())) as {
          snapshot: { modelCount: number }
          models: Array<{
            model: { id: string }
            pricingStatus: { isPeak: boolean; factor: number }
          }>
        }
        assert.strictEqual(peakBody.snapshot.modelCount, 37)
        const deepseekPeak = peakBody.models.find((m) => m.model.id === "deepseek-v4.1-flash")
        assert.isTrue(deepseekPeak?.pricingStatus.isPeak)
        assert.strictEqual(deepseekPeak?.pricingStatus.factor, 2)

        const statsPeakRes = yield* handleApiRequest(new Request("https://tracker.local/api/stats"))
        const statsPeak = (yield* Effect.promise(() => statsPeakRes.json())) as {
          peakActiveModelsCount: number
        }
        assert.strictEqual(statsPeak.peakActiveModelsCount, 2)

        // Advance to 12:00 UTC -> outside peak window
        yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T12:00:00Z")))
        const offPeakModelsRes = yield* handleApiRequest(new Request("https://tracker.local/api/models"))
        const offPeakBody = (yield* Effect.promise(() => offPeakModelsRes.json())) as {
          models: Array<{
            model: { id: string }
            pricingStatus: { isPeak: boolean; factor: number }
          }>
        }
        const deepseekOffPeak = offPeakBody.models.find((m) => m.model.id === "deepseek-v4.1-flash")
        assert.isFalse(deepseekOffPeak?.pricingStatus.isPeak)
        assert.strictEqual(deepseekOffPeak?.pricingStatus.factor, 1)
      }).pipe(Effect.provide(makeTestLayer()))
    }))

  it.effect("serves /api/models/:id, /api/changelog filters, /api/dev/sync gating, and 404s", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)
      const firstTwo = parsed.data.slice(0, 2)
      const modified = structuredClone(firstTwo) as Array<OpenCodeModel>
      modified[0] = {
        ...modified[0]!,
        cost: {
          ...modified[0]!.cost,
          text: {
            ...modified[0]!.cost.text,
            input: { ...modified[0]!.cost.text.input, price: 0.99 }
          }
        }
      }

      yield* Effect.gen(function*() {
        yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T09:00:00Z")))

        // Forbidden when enableDevEndpoints is false
        const forbiddenSync = yield* handleApiRequest(
          new Request("https://tracker.local/api/dev/sync", { method: "POST" }),
          { enableDevEndpoints: false }
        )
        assert.strictEqual(forbiddenSync.status, 403)

        // Seed initial snapshot via /api/dev/sync with explicit payload
        const sync1 = yield* handleApiRequest(
          new Request("https://tracker.local/api/dev/sync", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ object: "list", data: firstTwo })
          }),
          { enableDevEndpoints: true }
        )
        assert.strictEqual(sync1.status, 200)

        // Second snapshot 1h later with modified price via /api/dev/sync
        yield* TestClock.adjust("1 hour")
        const sync2 = yield* handleApiRequest(
          new Request("https://tracker.local/api/dev/sync", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ object: "list", data: modified })
          }),
          { enableDevEndpoints: true }
        )
        assert.strictEqual(sync2.status, 200)

        // Empty body /api/dev/sync pulls from upstream OpenCodeClient
        yield* TestClock.adjust("1 hour")
        const syncUpstream = yield* handleApiRequest(
          new Request("https://tracker.local/api/dev/sync", { method: "POST" }),
          { enableDevEndpoints: true }
        )
        assert.strictEqual(syncUpstream.status, 200)

        // /api/models/:id
        const detailRes = yield* handleApiRequest(
          new Request(`https://tracker.local/api/models/${encodeURIComponent(firstTwo[0]!.id)}`)
        )
        assert.strictEqual(detailRes.status, 200)
        const detailBody = (yield* Effect.promise(() => detailRes.json())) as {
          model: { id: string }
          isActive: boolean
          history: Array<unknown>
          events: Array<unknown>
        }
        assert.strictEqual(detailBody.model.id, firstTwo[0]!.id)
        assert.isTrue(detailBody.isActive)
        assert.strictEqual(detailBody.history.length, 3)

        // /api/models/:id unknown -> 404
        const notFoundModel = yield* handleApiRequest(
          new Request("https://tracker.local/api/models/does-not-exist")
        )
        assert.strictEqual(notFoundModel.status, 404)

        // /api/changelog filtered by type=PriceChanged
        const changelogRes = yield* handleApiRequest(
          new Request("https://tracker.local/api/changelog?type=PriceChanged&limit=10")
        )
        assert.strictEqual(changelogRes.status, 200)
        const changelogBody = (yield* Effect.promise(() => changelogRes.json())) as {
          events: Array<{ event: { _tag: string } }>
        }
        assert.isTrue(changelogBody.events.length >= 1)
        assert.isTrue(changelogBody.events.every((e) => e.event._tag === "PriceChanged"))

        // Unknown route -> 404
        const unknownRoute = yield* handleApiRequest(new Request("https://tracker.local/api/nope"))
        assert.strictEqual(unknownRoute.status, 404)
      }).pipe(Effect.provide(makeTestLayer()))
    }))

  it.effect("auto-bootstraps the first snapshot on GET /api/models when autoSyncIfEmpty is enabled", () =>
    Effect.gen(function*() {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T12:00:00Z")))

      const res = yield* handleApiRequest(
        new Request("https://tracker.local/api/models"),
        { autoSyncIfEmpty: true }
      )
      assert.strictEqual(res.status, 200)
      const body = (yield* Effect.promise(() => res.json())) as {
        snapshot: { modelCount: number } | null
        models: Array<unknown>
      }
      assert.isNotNull(body.snapshot)
      assert.strictEqual(body.snapshot?.modelCount, 37)
      assert.strictEqual(body.models.length, 37)
    }).pipe(Effect.provide(makeTestLayer())))
})
