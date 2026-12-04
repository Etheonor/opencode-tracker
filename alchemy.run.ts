import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import Api, { TrackerDb } from "./src/worker.ts"

const stateLayer = Layer.unwrap(
  Effect.gen(function*() {
    const ctx = yield* Alchemy.AlchemyContext
    return ctx.dev ? Alchemy.localState() : Cloudflare.state()
  })
)

export default Alchemy.Stack(
  "opencode-tracker",
  {
    providers: Cloudflare.providers(),
    state: stateLayer
  },
  Effect.gen(function*() {
    const db = yield* TrackerDb
    const api = yield* Api
    return {
      apiUrl: api.url,
      databaseId: db.databaseId
    }
  })
)
