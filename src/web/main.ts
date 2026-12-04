import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { BrowserHost } from "effect/ui/html"
import { TrackerApp } from "./App.ts"
import "./styles.css"

export const Main = Layer.suspend(() =>
  BrowserHost.mount(
    TrackerApp,
    {},
    document.getElementById("app")!
  )
).pipe(Layer.provide(FetchHttpClient.layer))

Layer.launch(Main).pipe(Effect.runFork)
