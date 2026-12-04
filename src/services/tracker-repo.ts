import type { D1Database } from "@cloudflare/workers-types"
import { Context, Effect, Layer, Option, Ref, Schema } from "effect"
import { ChangeEventSchema, type ChangeEvent } from "../domain/diff.ts"
import { decodeOpenCodeModelsResponse, type OpenCodeModel } from "../domain/model.ts"

export class TrackerRepoError extends Schema.TaggedError<TrackerRepoError>()("TrackerRepoError", {
  message: Schema.String,
  cause: Schema.Defect()
}) {}

export interface StoredSnapshotSummary {
  readonly id: string
  readonly capturedAt: string
  readonly checkedAt: string
  readonly payloadHash: string
  readonly modelCount: number
}

export interface StoredCatalogSnapshot {
  readonly snapshot: StoredSnapshotSummary
  readonly models: ReadonlyArray<OpenCodeModel>
}

export interface ModelHistoryPoint {
  readonly snapshotId: string
  readonly capturedAt: string
  readonly modelId: string
  readonly name: string
  readonly canonicalId: string | null
  readonly inputPrice: number
  readonly outputPrice: number
  readonly cacheReadPrice: number | null
  readonly contextLimit: number
  readonly outputLimit: number | null
  readonly goQuota: number | null
  readonly goPlusQuota: number | null
  readonly goTeamsQuota: number | null
  readonly zdr: boolean
  readonly training: boolean
  readonly limitedRegions: boolean
  readonly featured: boolean
  readonly hasMultipliers: boolean
}

export interface StoredChangeEvent {
  readonly id: number
  readonly snapshotId: string
  readonly occurredAt: string
  readonly modelId: string
  readonly modelName: string
  readonly event: ChangeEvent
}

export interface ModelDetailRecord {
  readonly model: OpenCodeModel
  readonly isActive: boolean
  readonly history: ReadonlyArray<ModelHistoryPoint>
  readonly events: ReadonlyArray<StoredChangeEvent>
}

export interface TrackerStats {
  readonly totalSnapshots: number
  readonly totalEvents: number
  readonly activeModelsCount: number
  readonly contributorModelsCount: number
  readonly zdrModelsCount: number
  readonly featuredModelsCount: number
  readonly multiplierModelsCount: number
  readonly lastCapturedAt: string | null
  readonly lastCheckedAt: string | null
}

export interface SaveSnapshotInput {
  readonly id: string
  readonly capturedAt: string
  readonly checkedAt: string
  readonly payloadHash: string
  readonly models: ReadonlyArray<OpenCodeModel>
  readonly events: ReadonlyArray<ChangeEvent>
}

export interface ListChangeEventsQuery {
  readonly modelId?: string
  readonly eventType?: ChangeEvent["_tag"]
  readonly limit?: number
}

export interface SqlStatementInput {
  readonly sql: string
  readonly params?: ReadonlyArray<unknown>
}

export interface SqlExecutor {
  readonly queryAll: <Row = Record<string, unknown>>(
    sql: string,
    params?: ReadonlyArray<unknown>
  ) => Effect.Effect<ReadonlyArray<Row>, TrackerRepoError>
  readonly queryFirst: <Row = Record<string, unknown>>(
    sql: string,
    params?: ReadonlyArray<unknown>
  ) => Effect.Effect<Option.Option<Row>, TrackerRepoError>
  readonly execute: (sql: string, params?: ReadonlyArray<unknown>) => Effect.Effect<void, TrackerRepoError>
  readonly batch: (statements: ReadonlyArray<SqlStatementInput>) => Effect.Effect<void, TrackerRepoError>
}

export interface NodeSqliteDatabaseLike {
  prepare(sql: string): {
    all(...params: ReadonlyArray<unknown>): Array<unknown>
    get(...params: ReadonlyArray<unknown>): unknown
    run(...params: ReadonlyArray<unknown>): unknown
  }
  exec(sql: string): unknown
}

export const makeNodeSqliteExecutor = (db: NodeSqliteDatabaseLike): SqlExecutor => {
  const bindParams = (params?: ReadonlyArray<unknown>): ReadonlyArray<unknown> => params ?? []

  return {
    queryAll: <Row = Record<string, unknown>>(sql: string, params?: ReadonlyArray<unknown>) =>
      Effect.try({
        try: () => db.prepare(sql).all(...bindParams(params)) as ReadonlyArray<Row>,
        catch: (cause) => new TrackerRepoError({ message: `SQLite queryAll failed: ${sql}`, cause })
      }),
    queryFirst: <Row = Record<string, unknown>>(sql: string, params?: ReadonlyArray<unknown>) =>
      Effect.try({
        try: () => {
          const row = db.prepare(sql).get(...bindParams(params)) as Row | undefined
          return row === undefined ? Option.none() : Option.some(row)
        },
        catch: (cause) => new TrackerRepoError({ message: `SQLite queryFirst failed: ${sql}`, cause })
      }),
    execute: (sql: string, params?: ReadonlyArray<unknown>) =>
      Effect.try({
        try: () => {
          db.prepare(sql).run(...bindParams(params))
        },
        catch: (cause) => new TrackerRepoError({ message: `SQLite execute failed: ${sql}`, cause })
      }),
    batch: (statements) =>
      Effect.try({
        try: () => {
          db.exec("BEGIN IMMEDIATE")
          try {
            for (const stmt of statements) {
              db.prepare(stmt.sql).run(...bindParams(stmt.params))
            }
            db.exec("COMMIT")
          } catch (error) {
            db.exec("ROLLBACK")
            throw error
          }
        },
        catch: (cause) => new TrackerRepoError({ message: "SQLite batch failed", cause })
      })
  }
}

export const makeD1Executor = (db: D1Database): SqlExecutor => {
  const prepareStmt = (sql: string, params?: ReadonlyArray<unknown>) => {
    const stmt = db.prepare(sql)
    return params && params.length > 0 ? stmt.bind(...params) : stmt
  }

  return {
    queryAll: <Row = Record<string, unknown>>(sql: string, params?: ReadonlyArray<unknown>) =>
      Effect.tryPromise({
        try: async () => {
          const result = await prepareStmt(sql, params).all<Row>()
          return result.results
        },
        catch: (cause) => new TrackerRepoError({ message: `D1 queryAll failed: ${sql}`, cause })
      }),
    queryFirst: <Row = Record<string, unknown>>(sql: string, params?: ReadonlyArray<unknown>) =>
      Effect.tryPromise({
        try: async () => {
          const row = await prepareStmt(sql, params).first<Row>()
          return row === null ? Option.none() : Option.some(row)
        },
        catch: (cause) => new TrackerRepoError({ message: `D1 queryFirst failed: ${sql}`, cause })
      }),
    execute: (sql: string, params?: ReadonlyArray<unknown>) =>
      Effect.tryPromise({
        try: async () => {
          await prepareStmt(sql, params).run()
        },
        catch: (cause) => new TrackerRepoError({ message: `D1 execute failed: ${sql}`, cause })
      }),
    batch: (statements) =>
      Effect.tryPromise({
        try: async () => {
          if (statements.length === 0) return
          // D1 supports batching statements in a single call, chunked defensively for large payloads
          const chunkSize = 100
          for (let i = 0; i < statements.length; i += chunkSize) {
            const chunk = statements.slice(i, i + chunkSize)
            await db.batch(chunk.map((s) => prepareStmt(s.sql, s.params)))
          }
        },
        catch: (cause) => new TrackerRepoError({ message: "D1 batch failed", cause })
      })
  }
}

const decodeChangeEvent = Schema.decodeUnknownEffect(ChangeEventSchema)

const toHistoryPoint = (
  snapshotId: string,
  capturedAt: string,
  model: OpenCodeModel
): ModelHistoryPoint => {
  const usage = model.go.monthly_usage
  return {
    snapshotId,
    capturedAt,
    modelId: model.id,
    name: model.name,
    canonicalId: model.canonical_id ?? null,
    inputPrice: model.cost.text.input.price,
    outputPrice: model.cost.text.output.price,
    cacheReadPrice: model.cost.text.input.cache?.read ?? null,
    contextLimit: model.limit.context,
    outputLimit: model.limit.output ?? null,
    goQuota: usage?.go ?? null,
    goPlusQuota: usage?.["go-plus"] ?? null,
    goTeamsQuota: usage?.["go-teams"] ?? null,
    zdr: model.go.zdr,
    training: model.go.training,
    limitedRegions: model.go.limited_regions,
    featured: model.go.featured,
    hasMultipliers: (model.cost.multipliers?.length ?? 0) > 0
  }
}

const computeModelSummaryStats = (models: ReadonlyArray<OpenCodeModel>) => ({
  activeModelsCount: models.length,
  contributorModelsCount: models.filter((m) => m.go.monthly_usage === null).length,
  zdrModelsCount: models.filter((m) => m.go.zdr).length,
  featuredModelsCount: models.filter((m) => m.go.featured).length,
  multiplierModelsCount: models.filter((m) => (m.cost.multipliers?.length ?? 0) > 0).length
})

export interface TrackerRepositoryShape {
  readonly getLatestSnapshot: Effect.Effect<Option.Option<StoredSnapshotSummary>, TrackerRepoError>
  readonly getCurrentCatalog: Effect.Effect<Option.Option<StoredCatalogSnapshot>, TrackerRepoError>
  readonly getAllSeenModelIds: Effect.Effect<ReadonlySet<string>, TrackerRepoError>
  readonly touchSnapshotCheckedAt: (snapshotId: string, checkedAt: string) => Effect.Effect<void, TrackerRepoError>
  readonly saveSnapshotWithEvents: (input: SaveSnapshotInput) => Effect.Effect<void, TrackerRepoError>
  readonly getModelDetail: (modelId: string) => Effect.Effect<Option.Option<ModelDetailRecord>, TrackerRepoError>
  readonly listChangeEvents: (
    query: ListChangeEventsQuery
  ) => Effect.Effect<ReadonlyArray<StoredChangeEvent>, TrackerRepoError>
  readonly getStats: Effect.Effect<TrackerStats, TrackerRepoError>
}

interface SnapshotRow {
  readonly id: string
  readonly captured_at: string
  readonly checked_at: string
  readonly payload_hash: string
  readonly model_count: number
  readonly raw_json: string
}

interface HistoryRow {
  readonly snapshot_id: string
  readonly captured_at: string
  readonly model_id: string
  readonly name: string
  readonly canonical_id: string | null
  readonly input_price: number
  readonly output_price: number
  readonly cache_read_price: number | null
  readonly context_limit: number
  readonly output_limit: number | null
  readonly go_quota: number | null
  readonly go_plus_quota: number | null
  readonly go_teams_quota: number | null
  readonly zdr: number
  readonly training: number
  readonly limited_regions: number
  readonly featured: number
  readonly has_multipliers: number
  readonly model_json: string
}

interface EventRow {
  readonly id: number
  readonly snapshot_id: string
  readonly occurred_at: string
  readonly model_id: string
  readonly model_name: string
  readonly event_type: string
  readonly event_json: string
}

const parseJsonSafe = (raw: string, label: string): Effect.Effect<unknown, TrackerRepoError> =>
  Effect.try({
    try: () => JSON.parse(raw) as unknown,
    catch: (cause) => new TrackerRepoError({ message: `Failed to parse stored JSON for ${label}`, cause })
  })

const toSnapshotSummary = (row: SnapshotRow): StoredSnapshotSummary => ({
  id: row.id,
  capturedAt: row.captured_at,
  checkedAt: row.checked_at,
  payloadHash: row.payload_hash,
  modelCount: row.model_count
})

export class TrackerRepository extends Context.Service<TrackerRepository, TrackerRepositoryShape>()(
  "opencode-tracker/services/TrackerRepository"
) {
  static makeSqlService(sql: SqlExecutor): TrackerRepositoryShape {
    const getLatestSnapshotRow = sql.queryFirst<SnapshotRow>(
      `SELECT id, captured_at, checked_at, payload_hash, model_count, raw_json
       FROM snapshots
       ORDER BY captured_at DESC, rowid DESC
       LIMIT 1`
    )

    const getLatestSnapshot = getLatestSnapshotRow.pipe(Effect.map(Option.map(toSnapshotSummary)))

    const getCurrentCatalog = Effect.gen(function*() {
      const maybeRow = yield* getLatestSnapshotRow
      if (Option.isNone(maybeRow)) {
        return Option.none()
      }
      const row = maybeRow.value
      const parsedJson = yield* parseJsonSafe(row.raw_json, `snapshot ${row.id}`)
      const catalog = yield* decodeOpenCodeModelsResponse(parsedJson).pipe(
        Effect.mapError((cause) => new TrackerRepoError({ message: `Invalid stored catalog ${row.id}`, cause }))
      )
      return Option.some({
        snapshot: toSnapshotSummary(row),
        models: catalog.data
      })
    })

    const getAllSeenModelIds = sql
      .queryAll<{ readonly model_id: string }>(`SELECT DISTINCT model_id FROM model_history`)
      .pipe(Effect.map((rows) => new Set(rows.map((r) => r.model_id))))

    const touchSnapshotCheckedAt = (snapshotId: string, checkedAt: string) =>
      sql.execute(`UPDATE snapshots SET checked_at = ? WHERE id = ?`, [checkedAt, snapshotId])

    const saveSnapshotWithEvents = (input: SaveSnapshotInput) =>
      Effect.gen(function*() {
        const rawJson = JSON.stringify({ object: "list", data: input.models })
        const statements: Array<SqlStatementInput> = [
          {
            sql: `INSERT INTO snapshots (id, captured_at, checked_at, payload_hash, model_count, raw_json)
                  VALUES (?, ?, ?, ?, ?, ?)`,
            params: [input.id, input.capturedAt, input.checkedAt, input.payloadHash, input.models.length, rawJson]
          }
        ]

        for (const model of input.models) {
          const point = toHistoryPoint(input.id, input.capturedAt, model)
          statements.push({
            sql: `INSERT INTO model_history (
                    snapshot_id, captured_at, model_id, name, family, type, canonical_id,
                    open_weights, input_price, output_price, cache_read_price,
                    context_limit, output_limit, go_quota, go_plus_quota, go_teams_quota,
                    zdr, training, limited_regions, featured, has_multipliers, model_json
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            params: [
              point.snapshotId,
              point.capturedAt,
              point.modelId,
              point.name,
              model.family ?? null,
              model.type,
              point.canonicalId,
              model.open_weights ? 1 : 0,
              point.inputPrice,
              point.outputPrice,
              point.cacheReadPrice,
              point.contextLimit,
              point.outputLimit,
              point.goQuota,
              point.goPlusQuota,
              point.goTeamsQuota,
              point.zdr ? 1 : 0,
              point.training ? 1 : 0,
              point.limitedRegions ? 1 : 0,
              point.featured ? 1 : 0,
              point.hasMultipliers ? 1 : 0,
              JSON.stringify(model)
            ]
          })
        }

        for (const event of input.events) {
          statements.push({
            sql: `INSERT INTO change_events (snapshot_id, occurred_at, model_id, model_name, event_type, event_json)
                  VALUES (?, ?, ?, ?, ?, ?)`,
            params: [
              input.id,
              input.capturedAt,
              event.modelId,
              event.modelName,
              event._tag,
              JSON.stringify(event)
            ]
          })
        }

        yield* sql.batch(statements)
      })

    const decodeEventRow = (row: EventRow): Effect.Effect<StoredChangeEvent, TrackerRepoError> =>
      Effect.gen(function*() {
        const json = yield* parseJsonSafe(row.event_json, `change_event ${row.id}`)
        const event = yield* decodeChangeEvent(json).pipe(
          Effect.mapError((cause) => new TrackerRepoError({ message: `Invalid stored event ${row.id}`, cause }))
        )
        return {
          id: row.id,
          snapshotId: row.snapshot_id,
          occurredAt: row.occurred_at,
          modelId: row.model_id,
          modelName: row.model_name,
          event
        }
      })

    const listChangeEvents = (query: ListChangeEventsQuery) =>
      Effect.gen(function*() {
        const clauses: Array<string> = []
        const params: Array<unknown> = []

        if (query.modelId !== undefined) {
          clauses.push("model_id = ?")
          params.push(query.modelId)
        }
        if (query.eventType !== undefined) {
          clauses.push("event_type = ?")
          params.push(query.eventType)
        }

        const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : ""
        const limit = Math.max(1, Math.min(query.limit ?? 100, 500))
        params.push(limit)

        const rows = yield* sql.queryAll<EventRow>(
          `SELECT id, snapshot_id, occurred_at, model_id, model_name, event_type, event_json
           FROM change_events
           ${whereSql}
           ORDER BY occurred_at DESC, id DESC
           LIMIT ?`,
          params
        )

        return yield* Effect.forEach(rows, decodeEventRow)
      })

    const getModelDetail = (modelId: string) =>
      Effect.gen(function*() {
        const historyRows = yield* sql.queryAll<HistoryRow>(
          `SELECT snapshot_id, captured_at, model_id, name, canonical_id,
                  input_price, output_price, cache_read_price, context_limit, output_limit,
                  go_quota, go_plus_quota, go_teams_quota,
                  zdr, training, limited_regions, featured, has_multipliers, model_json
           FROM model_history
           WHERE model_id = ?
           ORDER BY captured_at ASC, id ASC`,
          [modelId]
        )

        const latestHistoryRow = historyRows[historyRows.length - 1]
        if (latestHistoryRow === undefined) {
          return Option.none()
        }

        const parsedModelJson = yield* parseJsonSafe(latestHistoryRow.model_json, `model ${modelId}`)
        const catalogWrapper = yield* decodeOpenCodeModelsResponse({
          object: "list",
          data: [parsedModelJson]
        }).pipe(
          Effect.mapError((cause) => new TrackerRepoError({ message: `Invalid stored model ${modelId}`, cause }))
        )
        const model = catalogWrapper.data[0]
        if (model === undefined) {
          return Option.none()
        }

        const maybeLatest = yield* getLatestSnapshotRow
        const isActive = Option.isSome(maybeLatest) && maybeLatest.value.id === latestHistoryRow.snapshot_id

        const history: Array<ModelHistoryPoint> = historyRows.map((r) => ({
          snapshotId: r.snapshot_id,
          capturedAt: r.captured_at,
          modelId: r.model_id,
          name: r.name,
          canonicalId: r.canonical_id,
          inputPrice: r.input_price,
          outputPrice: r.output_price,
          cacheReadPrice: r.cache_read_price,
          contextLimit: r.context_limit,
          outputLimit: r.output_limit,
          goQuota: r.go_quota,
          goPlusQuota: r.go_plus_quota,
          goTeamsQuota: r.go_teams_quota,
          zdr: r.zdr === 1,
          training: r.training === 1,
          limitedRegions: r.limited_regions === 1,
          featured: r.featured === 1,
          hasMultipliers: r.has_multipliers === 1
        }))

        const events = yield* listChangeEvents({ modelId, limit: 200 })

        return Option.some({
          model,
          isActive,
          history,
          events
        })
      })

    const getStats = Effect.gen(function*() {
      const counts = yield* sql.queryFirst<{
        readonly total_snapshots: number
      }>(`SELECT COUNT(*) AS total_snapshots FROM snapshots`)
      const eventCounts = yield* sql.queryFirst<{
        readonly total_events: number
      }>(`SELECT COUNT(*) AS total_events FROM change_events`)
      const current = yield* getCurrentCatalog

      const totalSnapshots = Option.isSome(counts) ? counts.value.total_snapshots : 0
      const totalEvents = Option.isSome(eventCounts) ? eventCounts.value.total_events : 0

      if (Option.isNone(current)) {
        return {
          totalSnapshots,
          totalEvents,
          activeModelsCount: 0,
          contributorModelsCount: 0,
          zdrModelsCount: 0,
          featuredModelsCount: 0,
          multiplierModelsCount: 0,
          lastCapturedAt: null,
          lastCheckedAt: null
        }
      }

      const summary = computeModelSummaryStats(current.value.models)
      return {
        totalSnapshots,
        totalEvents,
        ...summary,
        lastCapturedAt: current.value.snapshot.capturedAt,
        lastCheckedAt: current.value.snapshot.checkedAt
      }
    })

    return TrackerRepository.of({
      getLatestSnapshot,
      getCurrentCatalog,
      getAllSeenModelIds,
      touchSnapshotCheckedAt,
      saveSnapshotWithEvents,
      getModelDetail,
      listChangeEvents,
      getStats
    })
  }

  static makeSqlLayer(sql: SqlExecutor): Layer.Layer<TrackerRepository> {
    return Layer.succeed(TrackerRepository, TrackerRepository.makeSqlService(sql))
  }

  static readonly layerInMemory = Layer.effect(
    TrackerRepository,
    Effect.gen(function*() {
      interface InMemoryState {
        readonly snapshots: Array<StoredCatalogSnapshot>
        readonly historyByModel: Map<string, Array<{ readonly point: ModelHistoryPoint; readonly model: OpenCodeModel }>>
        readonly events: Array<StoredChangeEvent>
        readonly nextEventId: number
      }

      const stateRef = yield* Ref.make<InMemoryState>({
        snapshots: [],
        historyByModel: new Map(),
        events: [],
        nextEventId: 1
      })

      const getLatestSnapshot = Ref.get(stateRef).pipe(
        Effect.map((s) => {
          const latest = s.snapshots[s.snapshots.length - 1]
          return latest === undefined ? Option.none() : Option.some(latest.snapshot)
        })
      )

      const getCurrentCatalog = Ref.get(stateRef).pipe(
        Effect.map((s) => {
          const latest = s.snapshots[s.snapshots.length - 1]
          return latest === undefined ? Option.none() : Option.some(latest)
        })
      )

      const getAllSeenModelIds = Ref.get(stateRef).pipe(
        Effect.map((s) => new Set(s.historyByModel.keys()))
      )

      const touchSnapshotCheckedAt = (snapshotId: string, checkedAt: string) =>
        Ref.update(stateRef, (s) => ({
          ...s,
          snapshots: s.snapshots.map((entry) =>
            entry.snapshot.id === snapshotId
              ? { ...entry, snapshot: { ...entry.snapshot, checkedAt } }
              : entry
          )
        }))

      const saveSnapshotWithEvents = (input: SaveSnapshotInput) =>
        Ref.update(stateRef, (s) => {
          const nextHistory = new Map(s.historyByModel)
          for (const model of input.models) {
            const list = [...(nextHistory.get(model.id) ?? [])]
            list.push({
              point: toHistoryPoint(input.id, input.capturedAt, model),
              model
            })
            nextHistory.set(model.id, list)
          }

          let eventId = s.nextEventId
          const newEvents: Array<StoredChangeEvent> = input.events.map((event) => ({
            id: eventId++,
            snapshotId: input.id,
            occurredAt: input.capturedAt,
            modelId: event.modelId,
            modelName: event.modelName,
            event
          }))

          return {
            snapshots: [
              ...s.snapshots,
              {
                snapshot: {
                  id: input.id,
                  capturedAt: input.capturedAt,
                  checkedAt: input.checkedAt,
                  payloadHash: input.payloadHash,
                  modelCount: input.models.length
                },
                models: input.models
              }
            ],
            historyByModel: nextHistory,
            events: [...s.events, ...newEvents],
            nextEventId: eventId
          }
        })

      const listChangeEvents = (query: ListChangeEventsQuery) =>
        Ref.get(stateRef).pipe(
          Effect.map((s) => {
            const limit = Math.max(1, Math.min(query.limit ?? 100, 500))
            return [...s.events]
              .reverse()
              .filter((e) => (query.modelId === undefined ? true : e.modelId === query.modelId))
              .filter((e) => (query.eventType === undefined ? true : e.event._tag === query.eventType))
              .slice(0, limit)
          })
        )

      const getModelDetail = (modelId: string) =>
        Effect.gen(function*() {
          const state = yield* Ref.get(stateRef)
          const entries = state.historyByModel.get(modelId)
          if (entries === undefined || entries.length === 0) {
            return Option.none()
          }
          const latestEntry = entries[entries.length - 1]!
          const latestSnapshot = state.snapshots[state.snapshots.length - 1]
          const isActive = latestSnapshot !== undefined && latestSnapshot.snapshot.id === latestEntry.point.snapshotId
          const events = yield* listChangeEvents({ modelId, limit: 200 })

          return Option.some({
            model: latestEntry.model,
            isActive,
            history: entries.map((e) => e.point),
            events
          })
        })

      const getStats = Ref.get(stateRef).pipe(
        Effect.map((s) => {
          const latest = s.snapshots[s.snapshots.length - 1]
          if (latest === undefined) {
            return {
              totalSnapshots: 0,
              totalEvents: 0,
              activeModelsCount: 0,
              contributorModelsCount: 0,
              zdrModelsCount: 0,
              featuredModelsCount: 0,
              multiplierModelsCount: 0,
              lastCapturedAt: null,
              lastCheckedAt: null
            }
          }
          return {
            totalSnapshots: s.snapshots.length,
            totalEvents: s.events.length,
            ...computeModelSummaryStats(latest.models),
            lastCapturedAt: latest.snapshot.capturedAt,
            lastCheckedAt: latest.snapshot.checkedAt
          }
        })
      )

      return TrackerRepository.of({
        getLatestSnapshot,
        getCurrentCatalog,
        getAllSeenModelIds,
        touchSnapshotCheckedAt,
        saveSnapshotWithEvents,
        getModelDetail,
        listChangeEvents,
        getStats
      })
    })
  )
}
