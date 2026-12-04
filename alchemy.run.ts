import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import * as Effect from "effect/Effect"
import Api, { TrackerDb } from "./src/worker.ts"

export default Alchemy.Stack(
  "opencode-tracker",
  {
    providers: Cloudflare.providers(),
    // `localState()` keeps infra state on disk (Cloudflare Free Tier friendly).
    // Swap to `Cloudflare.state()` if deploying from shared CI runners.
    state: Alchemy.localState()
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
