import { Schema } from "effect"

export const WeekdaySchema = Schema.Literals(["sun", "mon", "tue", "wed", "thu", "fri", "sat"])
export type Weekday = typeof WeekdaySchema.Type

export interface MultiplierCondition {
  readonly utc_days?: {
    readonly in: ReadonlyArray<Weekday>
  }
  readonly utc_hours?: {
    readonly gte?: string
    readonly gt?: string
    readonly lte?: string
    readonly lt?: string
  }
  readonly any?: ReadonlyArray<MultiplierCondition>
  readonly all?: ReadonlyArray<MultiplierCondition>
}

export const MultiplierConditionSchema: Schema.Codec<MultiplierCondition> = Schema.suspend(() =>
  Schema.Struct({
    utc_days: Schema.optionalKey(
      Schema.Struct({
        in: Schema.Array(WeekdaySchema)
      })
    ),
    utc_hours: Schema.optionalKey(
      Schema.Struct({
        gte: Schema.optionalKey(Schema.String),
        gt: Schema.optionalKey(Schema.String),
        lte: Schema.optionalKey(Schema.String),
        lt: Schema.optionalKey(Schema.String)
      })
    ),
    any: Schema.optionalKey(Schema.Array(MultiplierConditionSchema)),
    all: Schema.optionalKey(Schema.Array(MultiplierConditionSchema))
  })
)

export const CostMultiplierSchema = Schema.Struct({
  when: MultiplierConditionSchema,
  factor: Schema.Number
})
export type CostMultiplier = typeof CostMultiplierSchema.Type

export const CachePricingSchema = Schema.Struct({
  read: Schema.optionalKey(Schema.Number),
  write: Schema.optionalKey(Schema.Union([Schema.Number, Schema.Record(Schema.String, Schema.Number)]))
})
export type CachePricing = typeof CachePricingSchema.Type

export const ContextThresholdSchema = Schema.Struct({
  context: Schema.optionalKey(
    Schema.Struct({
      gt: Schema.optionalKey(Schema.Number),
      gte: Schema.optionalKey(Schema.Number),
      lt: Schema.optionalKey(Schema.Number),
      lte: Schema.optionalKey(Schema.Number)
    })
  )
})

export const TextInputOverrideSchema = Schema.Struct({
  when: ContextThresholdSchema,
  price: Schema.Number,
  cache: Schema.optionalKey(CachePricingSchema)
})
export type TextInputOverride = typeof TextInputOverrideSchema.Type

export const TextOutputOverrideSchema = Schema.Struct({
  when: ContextThresholdSchema,
  price: Schema.Number
})
export type TextOutputOverride = typeof TextOutputOverrideSchema.Type

export const TextCostSchema = Schema.Struct({
  input: Schema.Struct({
    price: Schema.Number,
    cache: Schema.optionalKey(CachePricingSchema),
    overrides: Schema.optionalKey(Schema.Array(TextInputOverrideSchema))
  }),
  output: Schema.Struct({
    price: Schema.Number,
    overrides: Schema.optionalKey(Schema.Array(TextOutputOverrideSchema))
  })
})

export const AudioCostSchema = Schema.Struct({
  input: Schema.optionalKey(
    Schema.Struct({
      price: Schema.Number
    })
  ),
  output: Schema.optionalKey(
    Schema.Struct({
      price: Schema.Number
    })
  )
})

export const ModelCostSchema = Schema.Struct({
  text: TextCostSchema,
  audio: Schema.optionalKey(AudioCostSchema),
  multipliers: Schema.optionalKey(Schema.Array(CostMultiplierSchema))
})
export type ModelCost = typeof ModelCostSchema.Type

export const ModelLimitSchema = Schema.Struct({
  context: Schema.Number,
  input: Schema.optionalKey(Schema.Number),
  output: Schema.optionalKey(Schema.Number)
})
export type ModelLimit = typeof ModelLimitSchema.Type

export const ModelModalitiesSchema = Schema.Struct({
  input: Schema.Array(Schema.String),
  output: Schema.Array(Schema.String)
})
export type ModelModalities = typeof ModelModalitiesSchema.Type

export const ReasoningCapabilitySchema = Schema.Struct({
  supported: Schema.Boolean,
  toggle: Schema.optionalKey(Schema.Boolean),
  effort: Schema.optionalKey(Schema.Array(Schema.String)),
  budget: Schema.optionalKey(
    Schema.Struct({
      max: Schema.optionalKey(Schema.Number)
    })
  ),
  default: Schema.optionalKey(
    Schema.Struct({
      type: Schema.String,
      value: Schema.Union([Schema.String, Schema.Number, Schema.Boolean])
    })
  )
})

export const CacheCapabilitySchema = Schema.Union([
  Schema.Boolean,
  Schema.Struct({
    implicit: Schema.optionalKey(
      Schema.Union([
        Schema.Boolean,
        Schema.Struct({
          min_tokens: Schema.optionalKey(Schema.Number)
        })
      ])
    ),
    explicit: Schema.optionalKey(
      Schema.Struct({
        ttl: Schema.optionalKey(Schema.Array(Schema.String))
      })
    )
  })
])

export const ModelCapabilitiesSchema = Schema.Struct({
  tools: Schema.optionalKey(
    Schema.Struct({
      supported: Schema.Boolean
    })
  ),
  reasoning: Schema.optionalKey(ReasoningCapabilitySchema),
  cache: Schema.optionalKey(CacheCapabilitySchema),
  structured_output: Schema.optionalKey(Schema.Boolean),
  temperature: Schema.optionalKey(Schema.Boolean),
  top_p: Schema.optionalKey(Schema.Boolean),
  top_k: Schema.optionalKey(Schema.Boolean),
  system_updates: Schema.optionalKey(Schema.Boolean),
  effort_updates: Schema.optionalKey(Schema.Boolean)
})
export type ModelCapabilities = typeof ModelCapabilitiesSchema.Type

export const GoSubscriptionSchema = Schema.Struct({
  monthly_usage: Schema.NullOr(Schema.Record(Schema.String, Schema.Number)),
  training: Schema.Boolean,
  zdr: Schema.Boolean,
  limited_regions: Schema.Boolean,
  featured: Schema.Boolean
})
export type GoSubscription = typeof GoSubscriptionSchema.Type

export const ApiEndpointSchema = Schema.Struct({
  base_url: Schema.String
})

export const OpenCodeModelSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  object: Schema.String,
  created: Schema.Number,
  owned_by: Schema.String,
  name: Schema.NonEmptyString,
  canonical_id: Schema.optionalKey(Schema.String),
  type: Schema.String,
  description: Schema.String,
  family: Schema.optionalKey(Schema.String),
  open_weights: Schema.Boolean,
  knowledge: Schema.optionalKey(Schema.String),
  release_date: Schema.String,
  last_updated: Schema.String,
  modalities: ModelModalitiesSchema,
  capabilities: ModelCapabilitiesSchema,
  limit: ModelLimitSchema,
  cost: ModelCostSchema,
  api: Schema.Record(Schema.String, ApiEndpointSchema),
  recommended_api: Schema.String,
  go: GoSubscriptionSchema
})
export type OpenCodeModel = typeof OpenCodeModelSchema.Type

export const OpenCodeModelsResponseSchema = Schema.Struct({
  object: Schema.Literal("list"),
  data: Schema.Array(OpenCodeModelSchema)
})
export type OpenCodeModelsResponse = typeof OpenCodeModelsResponseSchema.Type

export const decodeOpenCodeModelsResponse = Schema.decodeUnknownEffect(OpenCodeModelsResponseSchema)
export const encodeOpenCodeModelsResponse = Schema.encodeEffect(OpenCodeModelsResponseSchema)
