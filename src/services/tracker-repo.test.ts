import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"
import fixture from "../domain/__fixtures__/opencode-models-2026-12-03.json" with { type: "json" }
import { computeCatalogDiff } from "../domain/diff.ts"
import { decodeOpenCodeModelsResponse, type OpenCodeModel } from "../domain/model.ts"
import { makeNodeSqliteExecutor, TrackerRepository } from "./tracker-repo.ts"

const migrationSql = readFileSync(join(process.cwd(), "migrations/0001_init.sql"), "utf8")

const makeSqliteRepoLayer = () =>
  Layer.sync(TrackerRepository, () => {
    const db = new DatabaseSync(":memory:")
    db.exec("PRAGMA foreign_keys = ON;")
    db.exec(migrationSql)
    return TrackerRepository.makeSqlService(makeNodeSqliteExecutor(db))
  })

const cloneModels = (models: ReadonlyArray<OpenCodeModel>): Array<OpenCodeModel> =>
  structuredClone(models) as Array<OpenCodeModel>

const runContractSuite = (name: string, makeLayer: () => Layer.Layer<TrackerRepository>) => {
  describe(`TrackerRepository (${name})`, () => {
    it.effect("returns empty results and zeroed stats before any snapshot", () =>
      Effect.gen(function*() {
        const repo = yield* TrackerRepository
        const latest = yield* repo.getLatestSnapshot
        const catalog = yield* repo.getCurrentCatalog
        const detail = yield* repo.getModelDetail("glm-5.4")
        const stats = yield* repo.getStats
        const seen = yield* repo.getAllSeenModelIds
        const events = yield* repo.listChangeEvents({})

        assert.isTrue(Option.isNone(latest))
        assert.isTrue(Option.isNone(catalog))
        assert.isTrue(Option.isNone(detail))
        assert.strictEqual(seen.size, 0)
        assert.deepStrictEqual(events, [])
        assert.deepStrictEqual(stats, {
          totalSnapshots: 0,
          totalEvents: 0,
          activeModelsCount: 0,
          contributorModelsCount: 0,
          zdrModelsCount: 0,
          featuredModelsCount: 0,
          multiplierModelsCount: 0,
          lastCapturedAt: null,
          lastCheckedAt: null
        })
      }).pipe(Effect.provide(makeLayer())))

    it.effect("persists snapshots, model history, change events, checked_at updates, and removed models", () =>
      Effect.gen(function*() {
        const repo = yield* TrackerRepository
        const parsed = yield* decodeOpenCodeModelsResponse(fixture)
        const snap1Models = cloneModels(parsed.data.slice(0, 4))
        const removedModel = snap1Models[1]!
        const changedModel = snap1Models[0]!

        // Snapshot 1 (baseline)
        yield* repo.saveSnapshotWithEvents({
          id: "snap-1",
          capturedAt: "2026-12-03T10:00:00.000Z",
          checkedAt: "2026-12-03T10:00:00.000Z",
          payloadHash: "hash-1",
          models: snap1Models,
          events: []
        })

        // Touch checkedAt without adding a new snapshot
        yield* repo.touchSnapshotCheckedAt("snap-1", "2026-12-03T11:00:00.000Z")
        const latestAfterTouch = yield* repo.getLatestSnapshot
        assert.isTrue(Option.isSome(latestAfterTouch))
        if (Option.isSome(latestAfterTouch)) {
          assert.strictEqual(latestAfterTouch.value.checkedAt, "2026-12-03T11:00:00.000Z")
          assert.strictEqual(latestAfterTouch.value.capturedAt, "2026-12-03T10:00:00.000Z")
        }

        // Snapshot 2: mutate price on model 0, remove model 1
        const snap2Models = cloneModels([
          {
            ...changedModel,
            cost: {
              ...changedModel.cost,
              text: {
                ...changedModel.cost.text,
                input: { ...changedModel.cost.text.input, price: 0.2 }
              }
            }
          },
          snap1Models[2]!,
          snap1Models[3]!
        ])
        const diffEvents = computeCatalogDiff(snap1Models, snap2Models, {
          previouslySeenIds: yield* repo.getAllSeenModelIds
        })

        yield* repo.saveSnapshotWithEvents({
          id: "snap-2",
          capturedAt: "2026-12-03T12:00:00.000Z",
          checkedAt: "2026-12-03T12:00:00.000Z",
          payloadHash: "hash-2",
          models: snap2Models,
          events: diffEvents
        })

        // All seen IDs still include the removed model
        const seen = yield* repo.getAllSeenModelIds
        assert.isTrue(seen.has(removedModel.id))
        assert.strictEqual(seen.size, 4)

        // Current catalog has only the 3 active models
        const currentCatalog = yield* repo.getCurrentCatalog
        assert.isTrue(Option.isSome(currentCatalog))
        if (Option.isSome(currentCatalog)) {
          assert.strictEqual(currentCatalog.value.models.length, 3)
        }

        // Removed model detail shows isActive: false + history + ModelRemoved event
        const removedDetail = yield* repo.getModelDetail(removedModel.id)
        assert.isTrue(Option.isSome(removedDetail))
        if (Option.isSome(removedDetail)) {
          assert.isFalse(removedDetail.value.isActive)
          assert.strictEqual(removedDetail.value.history.length, 1)
          assert.strictEqual(removedDetail.value.events.length, 1)
          assert.strictEqual(removedDetail.value.events[0]?.event._tag, "ModelRemoved")
        }

        // Changed model detail shows isActive: true + 2 history points + PriceChanged event
        const changedDetail = yield* repo.getModelDetail(changedModel.id)
        assert.isTrue(Option.isSome(changedDetail))
        if (Option.isSome(changedDetail)) {
          assert.isTrue(changedDetail.value.isActive)
          assert.strictEqual(changedDetail.value.history.length, 2)
          assert.strictEqual(changedDetail.value.history[0]?.inputPrice, changedModel.cost.text.input.price)
          assert.strictEqual(changedDetail.value.history[1]?.inputPrice, 0.2)
          assert.strictEqual(changedDetail.value.events[0]?.event._tag, "PriceChanged")
        }

        // Changelog filtering by modelId, eventType, and limit
        const priceOnly = yield* repo.listChangeEvents({ eventType: "PriceChanged" })
        assert.strictEqual(priceOnly.length, 1)

        const limited = yield* repo.listChangeEvents({ limit: 1 })
        assert.strictEqual(limited.length, 1)

        const byModel = yield* repo.listChangeEvents({ modelId: removedModel.id })
        assert.strictEqual(byModel.length, 1)
        assert.strictEqual(byModel[0]?.modelId, removedModel.id)

        // Stats reflect snapshot 2 + total snapshots/events
        const stats = yield* repo.getStats
        assert.strictEqual(stats.totalSnapshots, 2)
        assert.strictEqual(stats.totalEvents, 2)
        assert.strictEqual(stats.activeModelsCount, 3)
        assert.strictEqual(stats.lastCapturedAt, "2026-12-03T12:00:00.000Z")
        assert.strictEqual(stats.lastCheckedAt, "2026-12-03T12:00:00.000Z")
      }).pipe(Effect.provide(makeLayer())))
  })
}

runContractSuite("in-memory", () => TrackerRepository.layerInMemory)
runContractSuite("node:sqlite + D1 migration", makeSqliteRepoLayer)
