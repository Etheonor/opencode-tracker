import { Context, Effect, flow, Layer, Option, Schedule, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { decodeOpenCodeModelsResponse, type OpenCodeModelsResponse } from "../domain/model.ts"

export const OPENCODE_MODELS_URL = "https://opencode.ai/inference/go/v1/models"
const REQUEST_TIMEOUT_MILLIS = 10_000

export class OpenCodeNetworkError extends Schema.TaggedError<OpenCodeNetworkError>()("OpenCodeNetworkError", {
  cause: Schema.Defect()
}) {}

export class OpenCodeDecodeError extends Schema.TaggedError<OpenCodeDecodeError>()("OpenCodeDecodeError", {
  cause: Schema.Defect()
}) {}

export class OpenCodeTimeoutError extends Schema.TaggedError<OpenCodeTimeoutError>()("OpenCodeTimeoutError", {
  url: Schema.String,
  timeoutMillis: Schema.Int
}) {}

export type OpenCodeClientError = OpenCodeNetworkError | OpenCodeDecodeError | OpenCodeTimeoutError

export class OpenCodeClient extends Context.Service<OpenCodeClient, {
  readonly fetchModels: Effect.Effect<OpenCodeModelsResponse, OpenCodeClientError>
}>()("opencode-tracker/services/OpenCodeClient") {
  static readonly layerWithoutHttp = Layer.effect(
    OpenCodeClient,
    Effect.gen(function*() {
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(flow(
          HttpClientRequest.acceptJson
        )),
        HttpClient.filterStatusOk,
        HttpClient.retryTransient({
          retryOn: "errors-only",
          schedule: Schedule.exponential("100 millis"),
          times: 3
        })
      )

      const fetchModels = Effect.gen(function*() {
        const maybeResponse = yield* client.get(OPENCODE_MODELS_URL).pipe(
          Effect.timeoutOption(REQUEST_TIMEOUT_MILLIS),
          Effect.mapError((cause) => new OpenCodeNetworkError({ cause }))
        )

        if (Option.isNone(maybeResponse)) {
          return yield* new OpenCodeTimeoutError({
            url: OPENCODE_MODELS_URL,
            timeoutMillis: REQUEST_TIMEOUT_MILLIS
          })
        }

        const rawJson = yield* maybeResponse.value.json.pipe(
          Effect.mapError((cause) => new OpenCodeDecodeError({ cause }))
        )

        return yield* decodeOpenCodeModelsResponse(rawJson).pipe(
          Effect.mapError((cause) => new OpenCodeDecodeError({ cause }))
        )
      }).pipe(Effect.withSpan("OpenCodeClient.fetchModels"))

      return OpenCodeClient.of({ fetchModels })
    })
  )

  static readonly layer = OpenCodeClient.layerWithoutHttp.pipe(
    Layer.provide(FetchHttpClient.layer)
  )
}
