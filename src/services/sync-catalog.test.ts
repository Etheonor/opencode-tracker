import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import fixture from "../domain/__fixtures__/opencode-models-2026-12-03.json" with { type: "json" }
import { decodeOpenCodeModelsResponse, type OpenCodeModel } from "../domain/model.ts"
import { OpenCodeClient } from "./opencode-client.ts"
import { SyncCatalog } from "./sync-catalog.ts"
import { makeNodeSqliteExecutor, TrackerRepository } from "./tracker-repo.ts"

const migrationSql = readFileSync(join(process.cwd(), "migrations/0001_init.sql"), "utf8")

const cloneModels = (models: ReadonlyArray<OpenCodeModel>): Array<OpenCodeModel> =>
  structuredClone(models) as Array<OpenCodeModel>

describe("SyncCatalog service", () => {
  it.effect("persists baseline, deduplicates unchanged catalogs while updating checkedAt, and records diffs + reappearances", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)
      let currentPayload: { object: "list"; data: Array<OpenCodeModel> } = {
        object: "list",
        data: cloneModels(parsed.data)
      }

      const fakeHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify(currentPayload), {
                status: 200,
                headers: { "content-type": "application/json" }
              })
            )
          )
        )
      )

      const appLayer = SyncCatalog.layer.pipe(
        Layer.provideMerge(OpenCodeClient.layerWithoutHttp.pipe(Layer.provide(fakeHttpLayer))),
        Layer.provideMerge(TrackerRepository.layerInMemory)
      )

      yield* Effect.gen(function*() {
        const sync = yield* SyncCatalog
        const repo = yield* TrackerRepository

        // 1. Baseline sync at 10:00:00Z
        yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T10:00:00Z")))
        const r1 = yield* sync.syncFromUpstream
        assert.strictEqual(r1.status, "saved")
        assert.strictEqual(r1.eventsCount, 0)
        assert.strictEqual(r1.modelCount, 37)

        // 2. Unchanged catalog (reordered array) 1 hour later -> deduplicated, checkedAt updated
        yield* TestClock.adjust("1 hour")
        currentPayload = {
          object: "list",
          data: [...cloneModels(parsed.data)].reverse()
        }
        const r2 = yield* sync.syncFromUpstream
        assert.strictEqual(r2.status, "unchanged")
        assert.strictEqual(r2.eventsCount, 0)

        const statsAfterR2 = yield* repo.getStats
        assert.strictEqual(statsAfterR2.totalSnapshots, 1)
        assert.strictEqual(statsAfterR2.lastCapturedAt, "2026-12-03T10:00:00.000Z")
        assert.strictEqual(statsAfterR2.lastCheckedAt, "2026-12-03T11:00:00.000Z")

        // 3. Price + quota change on first model, and remove second model at 12:00:00Z
        yield* TestClock.adjust("1 hour")
        const models3 = cloneModels(parsed.data)
        const removed = models3[1]!
        models3[0] = {
          ...models3[0]!,
          cost: {
            ...models3[0]!.cost,
            text: {
              ...models3[0]!.cost.text,
              input: { ...models3[0]!.cost.text.input, price: 0.25 }
            }
          },
          go: {
            ...models3[0]!.go,
            monthly_usage: { go: 150, "go-plus": 200, "go-teams": 105 }
          }
        }
        currentPayload = {
          object: "list",
          data: models3.filter((m) => m.id !== removed.id)
        }

        const r3 = yield* sync.syncFromUpstream
        assert.strictEqual(r3.status, "saved")
        assert.strictEqual(r3.eventsCount, 3)

        const eventsAfterR3 = yield* repo.listChangeEvents({})
        assert.deepStrictEqual(
          eventsAfterR3.map((e) => e.event._tag).sort(),
          ["ModelRemoved", "PriceChanged", "QuotaChanged"]
        )

        // 4. Removed model reappears 1 hour later -> ModelReappeared
        yield* TestClock.adjust("1 hour")
        currentPayload = {
          object: "list",
          data: models3
        }
        const r4 = yield* sync.syncFromUpstream
        assert.strictEqual(r4.status, "saved")
        assert.strictEqual(r4.eventsCount, 1)

        const latestEvents = yield* repo.listChangeEvents({ limit: 1 })
        assert.strictEqual(latestEvents[0]?.event._tag, "ModelReappeared")
        assert.strictEqual(latestEvents[0]?.modelId, removed.id)
      }).pipe(Effect.provide(appLayer))
    }))

  it.effect("persists full sync pipeline end-to-end into node:sqlite with 0001_init.sql", () =>
    Effect.gen(function*() {
      const parsed = yield* decodeOpenCodeModelsResponse(fixture)
      const sqliteLayer = Layer.sync(TrackerRepository, () => {
        const db = new DatabaseSync(":memory:")
        db.exec("PRAGMA foreign_keys = ON;")
        db.exec(migrationSql)
        return TrackerRepository.makeSqlService(makeNodeSqliteExecutor(db))
      })

      const fakeHttpLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify(parsed), {
                status: 200,
                headers: { "content-type": "application/json" }
              })
            )
          )
        )
      )

      const appLayer = SyncCatalog.layer.pipe(
        Layer.provideMerge(OpenCodeClient.layerWithoutHttp.pipe(Layer.provide(fakeHttpLayer))),
        Layer.provideMerge(sqliteLayer)
      )

      yield* Effect.gen(function*() {
        yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T15:00:00Z")))
        const sync = yield* SyncCatalog
        const repo = yield* TrackerRepository

        const res = yield* sync.syncFromUpstream
        assert.strictEqual(res.status, "saved")
        assert.strictEqual(res.modelCount, 37)

        const stats = yield* repo.getStats
        assert.strictEqual(stats.totalSnapshots, 1)
        assert.strictEqual(stats.activeModelsCount, 37)
      }).pipe(Effect.provide(appLayer))
    }))
})
