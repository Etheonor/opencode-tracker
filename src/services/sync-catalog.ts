import { Context, DateTime, Effect, Layer, Option } from "effect"
import { computeCatalogDiff } from "../domain/diff.ts"
import type { OpenCodeModel, OpenCodeModelsResponse } from "../domain/model.ts"
import { OpenCodeClient, type OpenCodeClientError } from "./opencode-client.ts"
import { TrackerRepoError, TrackerRepository } from "./tracker-repo.ts"

export interface SyncResult {
  readonly status: "saved" | "unchanged"
  readonly snapshotId: string
  readonly capturedAt: string
  readonly checkedAt: string
  readonly modelCount: number
  readonly eventsCount: number
}

const canonicalSerialize = (value: unknown): string => {
  if (value === undefined) return "undefined"
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalSerialize).join(",")}]`
  }
  const record = value as Record<string, unknown>
  const entries = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalSerialize(record[k])}`)
  return `{${entries.join(",")}}`
}

const hashCatalog = (models: ReadonlyArray<OpenCodeModel>): Effect.Effect<string, TrackerRepoError> =>
  Effect.tryPromise({
    try: async () => {
      const sorted = [...models].sort((a, b) => a.id.localeCompare(b.id))
      const payload = canonicalSerialize(sorted)
      const bytes = new TextEncoder().encode(payload)
      const digest = await crypto.subtle.digest("SHA-256", bytes)
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
    },
    catch: (cause) => new TrackerRepoError({ message: "Failed to hash OpenCode catalog payload", cause })
  })

export class SyncCatalog extends Context.Service<SyncCatalog, {
  readonly syncFromUpstream: Effect.Effect<SyncResult, OpenCodeClientError | TrackerRepoError>
  readonly syncPayload: (response: OpenCodeModelsResponse) => Effect.Effect<SyncResult, TrackerRepoError>
}>()("opencode-tracker/services/SyncCatalog") {
  static readonly layer = Layer.effect(
    SyncCatalog,
    Effect.gen(function*() {
      const openCodeClient = yield* OpenCodeClient
      const repo = yield* TrackerRepository

      const syncPayload = Effect.fn("SyncCatalog.syncPayload")(function*(response: OpenCodeModelsResponse) {
        const now = yield* DateTime.now
        const nowIso = DateTime.formatIso(now)
        const payloadHash = yield* hashCatalog(response.data)

        const previousCatalog = yield* repo.getCurrentCatalog

        if (Option.isSome(previousCatalog) && previousCatalog.value.snapshot.payloadHash === payloadHash) {
          yield* repo.touchSnapshotCheckedAt(previousCatalog.value.snapshot.id, nowIso)
          return {
            status: "unchanged",
            snapshotId: previousCatalog.value.snapshot.id,
            capturedAt: previousCatalog.value.snapshot.capturedAt,
            checkedAt: nowIso,
            modelCount: previousCatalog.value.snapshot.modelCount,
            eventsCount: 0
          } satisfies SyncResult
        }

        const events = Option.isNone(previousCatalog)
          ? []
          : computeCatalogDiff(previousCatalog.value.models, response.data, {
              previouslySeenIds: yield* repo.getAllSeenModelIds
            })

        const snapshotId = `${nowIso}__${payloadHash.slice(0, 12)}`
        yield* repo.saveSnapshotWithEvents({
          id: snapshotId,
          capturedAt: nowIso,
          checkedAt: nowIso,
          payloadHash,
          models: response.data,
          events
        })

        return {
          status: "saved",
          snapshotId,
          capturedAt: nowIso,
          checkedAt: nowIso,
          modelCount: response.data.length,
          eventsCount: events.length
        } satisfies SyncResult
      })

      const syncFromUpstream = Effect.gen(function*() {
        const response = yield* openCodeClient.fetchModels
        return yield* syncPayload(response)
      }).pipe(Effect.withSpan("SyncCatalog.syncFromUpstream"))

      return SyncCatalog.of({
        syncFromUpstream,
        syncPayload
      })
    })
  )
}
