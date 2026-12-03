import { assert, describe, it } from "@effect/vitest"
import { Effect, Exit, Fiber, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import fixture from "../domain/__fixtures__/opencode-models-2026-12-03.json" with { type: "json" }
import { OpenCodeClient } from "./opencode-client.ts"

const makeFakeHttpLayer = (
  handler: Parameters<typeof HttpClient.make>[0]
) => Layer.succeed(HttpClient.HttpClient, HttpClient.make(handler))

describe("OpenCodeClient service", () => {
  it.effect("fetches and decodes the OpenCode Go catalog from the expected endpoint", () =>
    Effect.gen(function*() {
      let capturedUrl = ""
      let capturedAccept = ""

      const httpLayer = makeFakeHttpLayer((request) => {
        capturedUrl = request.url
        capturedAccept = request.headers.accept ?? ""
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify(fixture), {
              status: 200,
              headers: { "content-type": "application/json" }
            })
          )
        )
      })

      const result = yield* Effect.gen(function*() {
        const client = yield* OpenCodeClient
        return yield* client.fetchModels
      }).pipe(Effect.provide(OpenCodeClient.layerWithoutHttp.pipe(Layer.provide(httpLayer))))

      assert.strictEqual(capturedUrl, "https://opencode.ai/inference/go/v1/models")
      assert.strictEqual(capturedAccept, "application/json")
      assert.strictEqual(result.data.length, 37)
    }))

  it.effect("retries transient 503 failures with exponential backoff controlled via TestClock", () =>
    Effect.gen(function*() {
      let attempts = 0

      const httpLayer = makeFakeHttpLayer((request) => {
        attempts += 1
        if (attempts < 3) {
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response("temporarily unavailable", { status: 503 }))
          )
        }
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify(fixture), {
              status: 200,
              headers: { "content-type": "application/json" }
            })
          )
        )
      })

      const fiber = yield* Effect.gen(function*() {
        const client = yield* OpenCodeClient
        return yield* client.fetchModels
      }).pipe(
        Effect.provide(OpenCodeClient.layerWithoutHttp.pipe(Layer.provide(httpLayer))),
        Effect.forkChild
      )

      // Advance virtual time to drive exponential retry backoff (100ms + 200ms)
      yield* TestClock.adjust("1 second")

      const result = yield* Fiber.join(fiber)
      assert.strictEqual(attempts, 3)
      assert.strictEqual(result.data.length, 37)
    }))

  it.effect("fails fast without retrying on non-transient 404 responses with OpenCodeNetworkError", () =>
    Effect.gen(function*() {
      let attempts = 0

      const httpLayer = makeFakeHttpLayer((request) => {
        attempts += 1
        return Effect.succeed(HttpClientResponse.fromWeb(request, new Response("Not Found", { status: 404 })))
      })

      const exit = yield* Effect.gen(function*() {
        const client = yield* OpenCodeClient
        return yield* client.fetchModels
      }).pipe(
        Effect.provide(OpenCodeClient.layerWithoutHttp.pipe(Layer.provide(httpLayer))),
        Effect.exit
      )

      assert.strictEqual(attempts, 1)
      assert.isTrue(Exit.isFailure(exit))
      if (Exit.isFailure(exit)) {
        const error = yield* Effect.flip(
          Effect.failCause(exit.cause)
        ).pipe(Effect.exit)
        assert.isTrue(Exit.isSuccess(error))
        if (Exit.isSuccess(error)) {
          assert.strictEqual(error.value._tag, "OpenCodeNetworkError")
        }
      }
    }))

  it.effect("fails with OpenCodeDecodeError on invalid JSON payload", () =>
    Effect.gen(function*() {
      const httpLayer = makeFakeHttpLayer((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify({ object: "list", data: [{ bad: true }] }), {
              status: 200,
              headers: { "content-type": "application/json" }
            })
          )
        )
      )

      const err = yield* Effect.gen(function*() {
        const client = yield* OpenCodeClient
        return yield* client.fetchModels
      }).pipe(
        Effect.provide(OpenCodeClient.layerWithoutHttp.pipe(Layer.provide(httpLayer))),
        Effect.flip
      )

      assert.strictEqual(err._tag, "OpenCodeDecodeError")
    }))

  it.effect("fails with OpenCodeTimeoutError when upstream hangs beyond timeout (via TestClock)", () =>
    Effect.gen(function*() {
      const httpLayer = makeFakeHttpLayer((_request) => Effect.never)

      const fiber = yield* Effect.gen(function*() {
        const client = yield* OpenCodeClient
        return yield* client.fetchModels
      }).pipe(
        Effect.provide(OpenCodeClient.layerWithoutHttp.pipe(Layer.provide(httpLayer))),
        Effect.flip,
        Effect.forkChild
      )

      yield* TestClock.adjust("10 seconds")

      const err = yield* Fiber.join(fiber)
      assert.strictEqual(err._tag, "OpenCodeTimeoutError")
    }))
})
