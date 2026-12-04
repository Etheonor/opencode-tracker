import { Schema } from "effect"
import { ChangeEventSchema } from "../domain/diff.ts"
import { OpenCodeModelSchema } from "../domain/model.ts"

export const EffectiveTextPricingSchema = Schema.Struct({
  hasMultipliers: Schema.Boolean,
  isPeak: Schema.Boolean,
  factor: Schema.Number,
  effectiveInputPrice: Schema.Number,
  effectiveOutputPrice: Schema.Number,
  effectiveCacheReadPrice: Schema.optionalKey(Schema.UndefinedOr(Schema.Number))
})
export type EffectiveTextPricingDto = typeof EffectiveTextPricingSchema.Type

export const SnapshotSummarySchema = Schema.Struct({
  id: Schema.String,
  capturedAt: Schema.String,
  checkedAt: Schema.String,
  payloadHash: Schema.String,
  modelCount: Schema.Number
})
export type SnapshotSummaryDto = typeof SnapshotSummarySchema.Type

export const StoredChangeEventSchema = Schema.Struct({
  id: Schema.Number,
  snapshotId: Schema.String,
  occurredAt: Schema.String,
  modelId: Schema.String,
  modelName: Schema.String,
  event: ChangeEventSchema
})
export type StoredChangeEventDto = typeof StoredChangeEventSchema.Type

export const CatalogModelEntrySchema = Schema.Struct({
  model: OpenCodeModelSchema,
  pricingStatus: EffectiveTextPricingSchema,
  latestEvent: Schema.NullOr(StoredChangeEventSchema)
})
export type CatalogModelEntryDto = typeof CatalogModelEntrySchema.Type

export const ApiModelsResponseSchema = Schema.Struct({
  snapshot: Schema.NullOr(SnapshotSummarySchema),
  models: Schema.Array(CatalogModelEntrySchema)
})
export type ApiModelsResponseDto = typeof ApiModelsResponseSchema.Type

export const ModelHistoryPointSchema = Schema.Struct({
  snapshotId: Schema.String,
  capturedAt: Schema.String,
  modelId: Schema.String,
  name: Schema.String,
  canonicalId: Schema.NullOr(Schema.String),
  inputPrice: Schema.Number,
  outputPrice: Schema.Number,
  cacheReadPrice: Schema.NullOr(Schema.Number),
  contextLimit: Schema.Number,
  outputLimit: Schema.NullOr(Schema.Number),
  goQuota: Schema.NullOr(Schema.Number),
  goPlusQuota: Schema.NullOr(Schema.Number),
  goTeamsQuota: Schema.NullOr(Schema.Number),
  zdr: Schema.Boolean,
  training: Schema.Boolean,
  limitedRegions: Schema.Boolean,
  featured: Schema.Boolean,
  hasMultipliers: Schema.Boolean
})
export type ModelHistoryPointDto = typeof ModelHistoryPointSchema.Type

export const ApiModelDetailResponseSchema = Schema.Struct({
  model: OpenCodeModelSchema,
  isActive: Schema.Boolean,
  pricingStatus: EffectiveTextPricingSchema,
  history: Schema.Array(ModelHistoryPointSchema),
  events: Schema.Array(StoredChangeEventSchema)
})
export type ApiModelDetailResponseDto = typeof ApiModelDetailResponseSchema.Type

export const ApiChangelogResponseSchema = Schema.Struct({
  events: Schema.Array(StoredChangeEventSchema)
})
export type ApiChangelogResponseDto = typeof ApiChangelogResponseSchema.Type

export const ApiStatsResponseSchema = Schema.Struct({
  totalSnapshots: Schema.Number,
  totalEvents: Schema.Number,
  activeModelsCount: Schema.Number,
  contributorModelsCount: Schema.Number,
  zdrModelsCount: Schema.Number,
  featuredModelsCount: Schema.Number,
  multiplierModelsCount: Schema.Number,
  lastCapturedAt: Schema.NullOr(Schema.String),
  lastCheckedAt: Schema.NullOr(Schema.String),
  peakActiveModelsCount: Schema.Number
})
export type ApiStatsResponseDto = typeof ApiStatsResponseSchema.Type
