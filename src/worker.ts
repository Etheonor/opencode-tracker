import * as Cloudflare from "@alchemy.run/cloudflare"
import type { D1Database } from "@cloudflare/workers-types"
import { Effect, Layer } from "effect"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { handleApiRequest } from "./api/router.ts"
import { OpenCodeClient } from "./services/opencode-client.ts"
import { SyncCatalog } from "./services/sync-catalog.ts"
import { makeD1Executor, TrackerRepository } from "./services/tracker-repo.ts"

const makeAppLayer = (rawDb: D1Database) => {
  const repoLayer = TrackerRepository.makeSqlLayer(makeD1Executor(rawDb))
  return SyncCatalog.layer.pipe(
    Layer.provideMerge(OpenCodeClient.layer),
    Layer.provideMerge(repoLayer)
  )
}

export const TrackerDb = Cloudflare.D1.Database("TrackerDb", {
  migrations: "./migrations"
})

export default Cloudflare.Worker(
  "Api",
  {
    name: "modlog",
    domain: {
      name: "modlog.eu",
      aliases: ["www.modlog.eu"]
    },
    main: import.meta.url,
    assets: {
      directory: "./dist/client",
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"]
    }
  },
  Effect.gen(function*() {
    const db = yield* TrackerDb
    const d1Client = yield* Cloudflare.D1.QueryDatabase(db)
    const workerEnv = yield* Cloudflare.Workers.WorkerEnvironment

    const enableDevEndpoints = (workerEnv as Record<string, unknown>).ALCHEMY_STAGE !== "prod"

    yield* Cloudflare.Workers.cron("0 * * * *", (controller) =>
      Effect.gen(function*() {
        const rawDb = yield* d1Client.raw
        const result = yield* Effect.gen(function*() {
          const sync = yield* SyncCatalog
          return yield* sync.syncFromUpstream
        }).pipe(Effect.provide(makeAppLayer(rawDb)))

        yield* Effect.logInfo("Hourly OpenCode Go catalog sync completed", {
          cron: controller.cron,
          scheduledTime: controller.scheduledTime,
          ...result
        })
      })
    )

    return {
      fetch: Effect.gen(function*() {
        const rawDb = yield* d1Client.raw
        const webRequest = yield* Cloudflare.Workers.Request

        const webResponse = yield* handleApiRequest(webRequest, {
          enableDevEndpoints,
          autoSyncIfEmpty: true
        }).pipe(
          Effect.provide(makeAppLayer(rawDb))
        )

        const bodyText = yield* Effect.promise(() => webResponse.text())
        return HttpServerResponse.text(bodyText, {
          status: webResponse.status,
          headers: Object.fromEntries(webResponse.headers.entries())
        })
      })
    }
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Cloudflare.D1.QueryDatabaseBinding,
        Cloudflare.Workers.CronEventSourceLive
      )
    )
  )
)
