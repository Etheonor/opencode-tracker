import { DateTime, Effect, Option, Schema } from "effect"
import type { ChangeEvent } from "../domain/diff.ts"
import { OpenCodeModelsResponseSchema } from "../domain/model.ts"
import { getEffectiveTextPricingAt } from "../domain/pricing.ts"
import { SyncCatalog } from "../services/sync-catalog.ts"
import { type ListChangeEventsQuery, type StoredChangeEvent, TrackerRepository } from "../services/tracker-repo.ts"

export interface ApiRouterOptions {
  readonly enableDevEndpoints?: boolean
  readonly autoSyncIfEmpty?: boolean
}

const VALID_EVENT_TYPES: ReadonlySet<ChangeEvent["_tag"]> = new Set([
  "ModelAdded",
  "ModelRemoved",
  "ModelReappeared",
  "PriceChanged",
  "QuotaChanged",
  "PolicyChanged",
  "LimitsChanged",
  "CapabilitiesChanged",
  "SilentModelUpdated"
])

const isEventType = (value: string): value is ChangeEvent["_tag"] =>
  VALID_EVENT_TYPES.has(value as ChangeEvent["_tag"])

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type"
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...CORS_HEADERS
    }
  })

const parseLimit = (raw: string | null): number | undefined => {
  if (raw === null) return undefined
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

export const handleApiRequest = (
  request: Request,
  options?: ApiRouterOptions
): Effect.Effect<Response, never, TrackerRepository | SyncCatalog> =>
  Effect.gen(function*() {
    const url = new URL(request.url)
    const pathname = url.pathname

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    if (request.method === "GET" && pathname === "/api/health") {
      const now = yield* DateTime.now
      return jsonResponse({
        status: "ok",
        timestamp: DateTime.formatIso(now)
      })
    }

    const repo = yield* TrackerRepository

    if (request.method === "GET" && pathname === "/api/models") {
      let maybeCatalog = yield* repo.getCurrentCatalog
      if (Option.isNone(maybeCatalog) && options?.autoSyncIfEmpty === true) {
        const sync = yield* SyncCatalog
        yield* sync.syncFromUpstream.pipe(
          Effect.catch((err) => Effect.logWarning("Initial auto-sync failed", { err }))
        )
        maybeCatalog = yield* repo.getCurrentCatalog
      }
      if (Option.isNone(maybeCatalog)) {
        return jsonResponse({
          snapshot: null,
          models: []
        })
      }

      const now = yield* DateTime.now
      const recentEvents = yield* repo.listChangeEvents({ limit: 500 })
      const latestEventByModel = new Map<string, StoredChangeEvent>()
      for (const item of recentEvents) {
        if (!latestEventByModel.has(item.modelId)) {
          latestEventByModel.set(item.modelId, item)
        }
      }

      const models = maybeCatalog.value.models.map((model) => ({
        model,
        pricingStatus: getEffectiveTextPricingAt(model, now),
        latestEvent: latestEventByModel.get(model.id) ?? null
      }))

      return jsonResponse({
        snapshot: maybeCatalog.value.snapshot,
        models
      })
    }

    if (request.method === "GET" && pathname.startsWith("/api/models/")) {
      const rawId = pathname.slice("/api/models/".length)
      const modelId = decodeURIComponent(rawId)
      if (modelId.length === 0 || modelId.includes("/")) {
        return jsonResponse({ error: "NotFound" }, 404)
      }

      const maybeDetail = yield* repo.getModelDetail(modelId)
      if (Option.isNone(maybeDetail)) {
        return jsonResponse({ error: "ModelNotFound", modelId }, 404)
      }

      const now = yield* DateTime.now
      const detail = maybeDetail.value
      return jsonResponse({
        model: detail.model,
        isActive: detail.isActive,
        pricingStatus: getEffectiveTextPricingAt(detail.model, now),
        history: detail.history,
        events: detail.events
      })
    }

    if (request.method === "GET" && pathname === "/api/changelog") {
      const modelId = url.searchParams.get("modelId") ?? undefined
      const rawType = url.searchParams.get("type")
      const limit = parseLimit(url.searchParams.get("limit"))

      if (rawType !== null && !isEventType(rawType)) {
        return jsonResponse({ error: "InvalidEventType", type: rawType }, 400)
      }

      const query: ListChangeEventsQuery = {
        ...(modelId !== undefined ? { modelId } : {}),
        ...(rawType !== null ? { eventType: rawType } : {}),
        ...(limit !== undefined ? { limit } : {})
      }

      const events = yield* repo.listChangeEvents(query)
      return jsonResponse({ events })
    }

    if (request.method === "GET" && pathname === "/api/stats") {
      const stats = yield* repo.getStats
      const maybeCatalog = yield* repo.getCurrentCatalog
      const now = yield* DateTime.now

      const peakActiveModelsCount = Option.isSome(maybeCatalog)
        ? maybeCatalog.value.models.filter((m) => getEffectiveTextPricingAt(m, now).isPeak).length
        : 0

      return jsonResponse({
        ...stats,
        peakActiveModelsCount
      })
    }

    if (request.method === "POST" && pathname === "/api/dev/sync") {
      if (options?.enableDevEndpoints !== true) {
        return jsonResponse({ error: "Forbidden" }, 403)
      }

      const sync = yield* SyncCatalog
      const rawText = yield* Effect.tryPromise(() => request.text()).pipe(Effect.orElseSucceed(() => ""))

      if (rawText.trim().length === 0) {
        const result = yield* sync.syncFromUpstream
        return jsonResponse(result)
      }

      const parsed = yield* Schema.decodeUnknownEffect(
        Schema.fromJsonString(OpenCodeModelsResponseSchema)
      )(rawText).pipe(Effect.option)

      if (Option.isNone(parsed)) {
        return jsonResponse({ error: "InvalidOpenCodePayload" }, 400)
      }

      const result = yield* sync.syncPayload(parsed.value)
      return jsonResponse(result)
    }

    return jsonResponse({ error: "NotFound" }, 404)
  }).pipe(
    Effect.catchTag("TrackerRepoError", (err) =>
      Effect.succeed(jsonResponse({ error: "DatabaseError", message: err.message }, 500))
    ),
    Effect.catchTag(["OpenCodeNetworkError", "OpenCodeDecodeError", "OpenCodeTimeoutError"], (err) =>
      Effect.succeed(jsonResponse({ error: err._tag }, 502))
    )
  )
