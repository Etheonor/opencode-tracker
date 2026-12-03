import { Predicate, Schema } from "effect"
import type { OpenCodeModel } from "./model.ts"

export const PriceDirectionSchema = Schema.Literals(["increase", "decrease", "changed"])
export type PriceDirection = typeof PriceDirectionSchema.Type

export const ModelAddedEventSchema = Schema.TaggedStruct("ModelAdded", {
  modelId: Schema.String,
  modelName: Schema.String,
  family: Schema.NullOr(Schema.String)
})

export const ModelRemovedEventSchema = Schema.TaggedStruct("ModelRemoved", {
  modelId: Schema.String,
  modelName: Schema.String,
  family: Schema.NullOr(Schema.String)
})

export const ModelReappearedEventSchema = Schema.TaggedStruct("ModelReappeared", {
  modelId: Schema.String,
  modelName: Schema.String,
  family: Schema.NullOr(Schema.String)
})

export const PriceChangedEventSchema = Schema.TaggedStruct("PriceChanged", {
  modelId: Schema.String,
  modelName: Schema.String,
  field: Schema.String,
  direction: PriceDirectionSchema,
  before: Schema.Unknown,
  after: Schema.Unknown
})

export const QuotaChangedEventSchema = Schema.TaggedStruct("QuotaChanged", {
  modelId: Schema.String,
  modelName: Schema.String,
  tier: Schema.String,
  before: Schema.NullOr(Schema.Number),
  after: Schema.NullOr(Schema.Number)
})

export const PolicyChangedEventSchema = Schema.TaggedStruct("PolicyChanged", {
  modelId: Schema.String,
  modelName: Schema.String,
  field: Schema.Literals(["zdr", "training", "limited_regions", "featured"]),
  before: Schema.Boolean,
  after: Schema.Boolean
})

export const LimitsChangedEventSchema = Schema.TaggedStruct("LimitsChanged", {
  modelId: Schema.String,
  modelName: Schema.String,
  field: Schema.Literals(["context", "input", "output"]),
  before: Schema.NullOr(Schema.Number),
  after: Schema.NullOr(Schema.Number)
})

export const CapabilitiesChangedEventSchema = Schema.TaggedStruct("CapabilitiesChanged", {
  modelId: Schema.String,
  modelName: Schema.String,
  field: Schema.String,
  before: Schema.Unknown,
  after: Schema.Unknown
})

export const SilentModelUpdatedEventSchema = Schema.TaggedStruct("SilentModelUpdated", {
  modelId: Schema.String,
  modelName: Schema.String,
  field: Schema.Literals(["canonical_id", "last_updated", "knowledge", "name", "description"]),
  before: Schema.NullOr(Schema.String),
  after: Schema.NullOr(Schema.String)
})

export const ChangeEventSchema = Schema.Union([
  ModelAddedEventSchema,
  ModelRemovedEventSchema,
  ModelReappearedEventSchema,
  PriceChangedEventSchema,
  QuotaChangedEventSchema,
  PolicyChangedEventSchema,
  LimitsChangedEventSchema,
  CapabilitiesChangedEventSchema,
  SilentModelUpdatedEventSchema
])
export type ChangeEvent = typeof ChangeEventSchema.Type

export interface DiffOptions {
  readonly previouslySeenIds?: ReadonlySet<string>
}

const canonicalSerialize = (value: unknown): string => {
  if (value === undefined) return "undefined"
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalSerialize).join(",")}]`
  }
  const record = value as Record<string, unknown>
  const entries = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalSerialize(record[k])}`)
  return `{${entries.join(",")}}`
}

const isCanonicalEqual = (a: unknown, b: unknown): boolean => canonicalSerialize(a) === canonicalSerialize(b)

const detectDirection = (before: unknown, after: unknown): PriceDirection => {
  if (Predicate.isNumber(before) && Predicate.isNumber(after)) {
    if (after > before) return "increase"
    if (after < before) return "decrease"
  }
  return "changed"
}

const comparePricing = (prev: OpenCodeModel, next: OpenCodeModel): Array<ChangeEvent> => {
  const events: Array<ChangeEvent> = []
  const comparisons: ReadonlyArray<readonly [string, unknown, unknown]> = [
    ["text.input.price", prev.cost.text.input.price, next.cost.text.input.price],
    ["text.input.cache.read", prev.cost.text.input.cache?.read, next.cost.text.input.cache?.read],
    ["text.input.cache.write", prev.cost.text.input.cache?.write, next.cost.text.input.cache?.write],
    ["text.input.overrides", prev.cost.text.input.overrides, next.cost.text.input.overrides],
    ["text.output.price", prev.cost.text.output.price, next.cost.text.output.price],
    ["text.output.overrides", prev.cost.text.output.overrides, next.cost.text.output.overrides],
    ["audio.input.price", prev.cost.audio?.input?.price, next.cost.audio?.input?.price],
    ["audio.output.price", prev.cost.audio?.output?.price, next.cost.audio?.output?.price],
    ["multipliers", prev.cost.multipliers, next.cost.multipliers]
  ]

  for (const [field, before, after] of comparisons) {
    if (!isCanonicalEqual(before, after)) {
      events.push({
        _tag: "PriceChanged",
        modelId: next.id,
        modelName: next.name,
        field,
        direction: detectDirection(before, after),
        before: before ?? null,
        after: after ?? null
      })
    }
  }
  return events
}

const compareQuotas = (prev: OpenCodeModel, next: OpenCodeModel): Array<ChangeEvent> => {
  const events: Array<ChangeEvent> = []
  const prevUsage = prev.go.monthly_usage ?? {}
  const nextUsage = next.go.monthly_usage ?? {}
  const tiers = new Set([...Object.keys(prevUsage), ...Object.keys(nextUsage)])

  for (const tier of [...tiers].sort()) {
    const before = prevUsage[tier] ?? null
    const after = nextUsage[tier] ?? null
    if (before !== after) {
      events.push({
        _tag: "QuotaChanged",
        modelId: next.id,
        modelName: next.name,
        tier,
        before,
        after
      })
    }
  }
  return events
}

const comparePolicies = (prev: OpenCodeModel, next: OpenCodeModel): Array<ChangeEvent> => {
  const fields = ["zdr", "training", "limited_regions", "featured"] as const
  const events: Array<ChangeEvent> = []
  for (const field of fields) {
    if (prev.go[field] !== next.go[field]) {
      events.push({
        _tag: "PolicyChanged",
        modelId: next.id,
        modelName: next.name,
        field,
        before: prev.go[field],
        after: next.go[field]
      })
    }
  }
  return events
}

const compareLimits = (prev: OpenCodeModel, next: OpenCodeModel): Array<ChangeEvent> => {
  const fields = ["context", "input", "output"] as const
  const events: Array<ChangeEvent> = []
  for (const field of fields) {
    const before = prev.limit[field] ?? null
    const after = next.limit[field] ?? null
    if (before !== after) {
      events.push({
        _tag: "LimitsChanged",
        modelId: next.id,
        modelName: next.name,
        field,
        before,
        after
      })
    }
  }
  return events
}

const compareCapabilities = (prev: OpenCodeModel, next: OpenCodeModel): Array<ChangeEvent> => {
  const events: Array<ChangeEvent> = []
  const comparisons: ReadonlyArray<readonly [string, unknown, unknown]> = [
    ["open_weights", prev.open_weights, next.open_weights],
    ["modalities", prev.modalities, next.modalities],
    ["capabilities", prev.capabilities, next.capabilities],
    ["api", prev.api, next.api],
    ["recommended_api", prev.recommended_api, next.recommended_api]
  ]
  for (const [field, before, after] of comparisons) {
    if (!isCanonicalEqual(before, after)) {
      events.push({
        _tag: "CapabilitiesChanged",
        modelId: next.id,
        modelName: next.name,
        field,
        before: before ?? null,
        after: after ?? null
      })
    }
  }
  return events
}

const compareSilentMetadata = (prev: OpenCodeModel, next: OpenCodeModel): Array<ChangeEvent> => {
  const fields = ["canonical_id", "last_updated", "knowledge", "name", "description"] as const
  const events: Array<ChangeEvent> = []
  for (const field of fields) {
    const before = prev[field] ?? null
    const after = next[field] ?? null
    if (before !== after) {
      events.push({
        _tag: "SilentModelUpdated",
        modelId: next.id,
        modelName: next.name,
        field,
        before,
        after
      })
    }
  }
  return events
}

const eventSortKey = (event: ChangeEvent): string => {
  const detail = "field" in event ? event.field : "tier" in event ? event.tier : ""
  return `${event.modelId}\0${event._tag}\0${detail}`
}

export const computeCatalogDiff = (
  previous: ReadonlyArray<OpenCodeModel>,
  next: ReadonlyArray<OpenCodeModel>,
  options?: DiffOptions
): ReadonlyArray<ChangeEvent> => {
  const prevById = new Map(previous.map((m) => [m.id, m]))
  const nextById = new Map(next.map((m) => [m.id, m]))
  const previouslySeenIds = options?.previouslySeenIds ?? new Set<string>()
  const events: Array<ChangeEvent> = []

  for (const model of next) {
    const prev = prevById.get(model.id)
    if (prev === undefined) {
      events.push({
        _tag: previouslySeenIds.has(model.id) ? "ModelReappeared" : "ModelAdded",
        modelId: model.id,
        modelName: model.name,
        family: model.family ?? null
      })
      continue
    }

    events.push(
      ...comparePricing(prev, model),
      ...compareQuotas(prev, model),
      ...comparePolicies(prev, model),
      ...compareLimits(prev, model),
      ...compareCapabilities(prev, model),
      ...compareSilentMetadata(prev, model)
    )
  }

  for (const model of previous) {
    if (!nextById.has(model.id)) {
      events.push({
        _tag: "ModelRemoved",
        modelId: model.id,
        modelName: model.name,
        family: model.family ?? null
      })
    }
  }

  return events.sort((a, b) => eventSortKey(a).localeCompare(eventSortKey(b)))
}
