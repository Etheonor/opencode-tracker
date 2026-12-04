import { Context, Effect, flow, Layer, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import type { ChangeEvent } from "../domain/diff.ts"
import {
  ApiChangelogResponseSchema,
  type ApiChangelogResponseDto,
  ApiModelDetailResponseSchema,
  type ApiModelDetailResponseDto,
  ApiModelsResponseSchema,
  type ApiModelsResponseDto,
  ApiStatsResponseSchema,
  type ApiStatsResponseDto
} from "./api-schemas.ts"

export class TrackerApiError extends Schema.TaggedError<TrackerApiError>()("TrackerApiError", {
  message: Schema.String,
  cause: Schema.Defect()
}) {}

export interface ChangelogQueryInput {
  readonly modelId?: string | undefined
  readonly eventType?: ChangeEvent["_tag"] | undefined
  readonly limit?: number | undefined
}

export class TrackerApi extends Context.Service<TrackerApi, {
  readonly listModels: Effect.Effect<ApiModelsResponseDto, TrackerApiError>
  readonly getModelDetail: (modelId: string) => Effect.Effect<ApiModelDetailResponseDto, TrackerApiError>
  readonly listChangelog: (query: ChangelogQueryInput) => Effect.Effect<ApiChangelogResponseDto, TrackerApiError>
  readonly getStats: Effect.Effect<ApiStatsResponseDto, TrackerApiError>
}>()("opencode-tracker/web/TrackerApi") {
  static readonly layer = Layer.effect(
    TrackerApi,
    Effect.gen(function*() {
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(flow(HttpClientRequest.acceptJson)),
        HttpClient.filterStatusOk
      )

      const listModels = client.get("/api/models").pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(ApiModelsResponseSchema)),
        Effect.mapError((cause) => new TrackerApiError({ message: "Failed to load models catalog", cause }))
      )

      const getModelDetail = Effect.fn("TrackerApi.getModelDetail")(function*(modelId: string) {
        return yield* client.get(`/api/models/${encodeURIComponent(modelId)}`).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(ApiModelDetailResponseSchema)),
          Effect.mapError((cause) => new TrackerApiError({ message: `Failed to load model ${modelId}`, cause }))
        )
      })

      const listChangelog = Effect.fn("TrackerApi.listChangelog")(function*(query: ChangelogQueryInput) {
        const urlParams: Record<string, string> = {}
        if (query.modelId !== undefined && query.modelId.length > 0) {
          urlParams.modelId = query.modelId
        }
        if (query.eventType !== undefined) {
          urlParams.type = query.eventType
        }
        if (query.limit !== undefined) {
          urlParams.limit = String(query.limit)
        }

        return yield* client.get("/api/changelog", { urlParams }).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(ApiChangelogResponseSchema)),
          Effect.mapError((cause) => new TrackerApiError({ message: "Failed to load changelog", cause }))
        )
      })

      const getStats = client.get("/api/stats").pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(ApiStatsResponseSchema)),
        Effect.mapError((cause) => new TrackerApiError({ message: "Failed to load tracker stats", cause }))
      )

      return TrackerApi.of({
        listModels,
        getModelDetail,
        listChangelog,
        getStats
      })
    })
  )
}
