import { Effect, Layer, Schema } from "effect"
import { Query } from "effect/ui"
import {
  ApiChangelogResponseSchema,
  ApiModelDetailResponseSchema,
  ApiModelsResponseSchema,
  ApiStatsResponseSchema
} from "./api-schemas.ts"
import { TrackerApi, TrackerApiError } from "./api-client.ts"

export const CatalogTag = Query.Tag("opencode-tracker/Catalog")

export class ListModelsQuery extends Query.Service<ListModelsQuery>()(
  "opencode-tracker/ListModelsQuery",
  {
    success: ApiModelsResponseSchema,
    error: TrackerApiError,
    staleTime: "30 seconds",
    tags: [CatalogTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const api = yield* TrackerApi
      return () => api.listModels
    })
  )
}

export class GetStatsQuery extends Query.Service<GetStatsQuery>()(
  "opencode-tracker/GetStatsQuery",
  {
    success: ApiStatsResponseSchema,
    error: TrackerApiError,
    staleTime: "30 seconds",
    tags: [CatalogTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const api = yield* TrackerApi
      return () => api.getStats
    })
  )
}

export class ListChangelogQuery extends Query.Service<ListChangelogQuery>()(
  "opencode-tracker/ListChangelogQuery",
  {
    args: {
      eventType: Schema.optionalKey(Schema.String),
      limit: Schema.optionalKey(Schema.Number)
    },
    success: ApiChangelogResponseSchema,
    error: TrackerApiError,
    staleTime: "30 seconds",
    tags: [CatalogTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const api = yield* TrackerApi
      return ({ eventType, limit }) =>
        api.listChangelog({
          eventType: eventType as Parameters<typeof api.listChangelog>[0]["eventType"],
          limit
        })
    })
  )
}

export class GetModelDetailQuery extends Query.Service<GetModelDetailQuery>()(
  "opencode-tracker/GetModelDetailQuery",
  {
    args: { modelId: Schema.String },
    success: ApiModelDetailResponseSchema,
    error: TrackerApiError,
    staleTime: "30 seconds",
    tags: [CatalogTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const api = yield* TrackerApi
      return ({ modelId }) => api.getModelDetail(modelId)
    })
  )
}

export const TrackerQueriesLayer = Layer.mergeAll(
  ListModelsQuery.layer,
  GetStatsQuery.layer,
  ListChangelogQuery.layer,
  GetModelDetailQuery.layer
).pipe(Layer.provide(TrackerApi.layer))
