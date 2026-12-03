import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber, Schema } from "effect"
import { TestClock } from "effect/testing"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

class MinimalGoModel extends Schema.Class<MinimalGoModel>("opencode-tracker/MinimalGoModel")({
  id: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  open_weights: Schema.Boolean,
  go: Schema.Struct({
    zdr: Schema.Boolean,
    training: Schema.Boolean,
    featured: Schema.Boolean
  })
}) {}

const decodeMinimalModel = Schema.decodeUnknownEffect(MinimalGoModel)

describe("Phase 0 smoke suite", () => {
  it.effect("decodes a minimal OpenCode Go model payload with Effect v4 Schema", () =>
    Effect.gen(function*() {
      const model = yield* decodeMinimalModel({
        id: "glm-5.4",
        name: "GLM-5.4",
        open_weights: false,
        go: {
          zdr: true,
          training: false,
          featured: true
        }
      })

      assert.strictEqual(model.id, "glm-5.4")
      assert.isTrue(model.go.zdr)
      assert.isFalse(model.go.training)
    }))

  it.effect("advances virtual time deterministically with TestClock", () =>
    Effect.gen(function*() {
      const fiber = yield* Effect.forkChild(
        Effect.sleep("1 hour").pipe(Effect.as("snapshot-due" as const))
      )

      yield* TestClock.adjust("1 hour")

      const result = yield* Fiber.join(fiber)
      assert.strictEqual(result, "snapshot-due")
    }))

  it.effect("resolves Effect UI and Alchemy modules in TypeScript", () =>
    Effect.gen(function*() {
      const Message = UiSchema.TaggedEnum({ Ping: {} })
      assert.strictEqual(Message.Ping()._tag, "Ping")
      assert.isDefined(Html.component)
      assert.isDefined(Alchemy.Stack)
      assert.isDefined(Cloudflare.D1.Database)
    }))
})
