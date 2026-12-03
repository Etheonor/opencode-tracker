import { DateTime, Effect } from "effect"
import type { MultiplierCondition, OpenCodeModel, Weekday } from "./model.ts"

const WEEKDAYS: ReadonlyArray<Weekday> = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]

export interface EffectiveTextPricing {
  readonly hasMultipliers: boolean
  readonly isPeak: boolean
  readonly factor: number
  readonly effectiveInputPrice: number
  readonly effectiveOutputPrice: number
  readonly effectiveCacheReadPrice: number | undefined
}

const roundPrice = (value: number): number => Math.round(value * 1e9) / 1e9

const parseHourMinuteToMinutes = (hhmm: string): number => {
  const [hoursRaw, minutesRaw] = hhmm.split(":")
  const hours = Number(hoursRaw ?? 0)
  const minutes = Number(minutesRaw ?? 0)
  return hours * 60 + minutes
}

const matchesUtcHours = (
  range: NonNullable<MultiplierCondition["utc_hours"]>,
  minutesOfDay: number
): boolean => {
  if (range.gte !== undefined && minutesOfDay < parseHourMinuteToMinutes(range.gte)) {
    return false
  }
  if (range.gt !== undefined && minutesOfDay <= parseHourMinuteToMinutes(range.gt)) {
    return false
  }
  if (range.lte !== undefined && minutesOfDay > parseHourMinuteToMinutes(range.lte)) {
    return false
  }
  if (range.lt !== undefined && minutesOfDay >= parseHourMinuteToMinutes(range.lt)) {
    return false
  }
  return true
}

export const evaluateMultiplierCondition = (
  condition: MultiplierCondition,
  instant: DateTime.DateTime
): boolean => {
  const parts = DateTime.toPartsUtc(instant)
  const weekday = WEEKDAYS[parts.weekDay]
  const minutesOfDay = parts.hour * 60 + parts.minute

  if (condition.utc_days !== undefined) {
    if (weekday === undefined || !condition.utc_days.in.includes(weekday)) {
      return false
    }
  }

  if (condition.utc_hours !== undefined && !matchesUtcHours(condition.utc_hours, minutesOfDay)) {
    return false
  }

  if (condition.all !== undefined && !condition.all.every((c) => evaluateMultiplierCondition(c, instant))) {
    return false
  }

  if (condition.any !== undefined && !condition.any.some((c) => evaluateMultiplierCondition(c, instant))) {
    return false
  }

  return true
}

export const getActiveMultiplierAt = (
  model: OpenCodeModel,
  instant: DateTime.DateTime
): number => {
  const multipliers = model.cost.multipliers
  if (multipliers === undefined || multipliers.length === 0) {
    return 1
  }

  let factor = 1
  for (const multiplier of multipliers) {
    if (evaluateMultiplierCondition(multiplier.when, instant)) {
      factor *= multiplier.factor
    }
  }
  return roundPrice(factor)
}

const matchesContextThreshold = (
  contextRange: NonNullable<NonNullable<OpenCodeModel["cost"]["text"]["input"]["overrides"]>[number]["when"]["context"]>,
  contextTokens: number
): boolean => {
  if (contextRange.gt !== undefined && !(contextTokens > contextRange.gt)) {
    return false
  }
  if (contextRange.gte !== undefined && !(contextTokens >= contextRange.gte)) {
    return false
  }
  if (contextRange.lt !== undefined && !(contextTokens < contextRange.lt)) {
    return false
  }
  if (contextRange.lte !== undefined && !(contextTokens <= contextRange.lte)) {
    return false
  }
  return true
}

export const getEffectiveTextPricingAt = (
  model: OpenCodeModel,
  instant: DateTime.DateTime,
  contextTokens?: number
): EffectiveTextPricing => {
  const multipliers = model.cost.multipliers
  const hasMultipliers = multipliers !== undefined && multipliers.length > 0
  const factor = getActiveMultiplierAt(model, instant)

  let baseInputPrice = model.cost.text.input.price
  let baseCacheReadPrice = model.cost.text.input.cache?.read
  let baseOutputPrice = model.cost.text.output.price

  if (contextTokens !== undefined) {
    const inputOverride = model.cost.text.input.overrides?.find((override) =>
      override.when.context !== undefined && matchesContextThreshold(override.when.context, contextTokens)
    )
    if (inputOverride !== undefined) {
      baseInputPrice = inputOverride.price
      if (inputOverride.cache?.read !== undefined) {
        baseCacheReadPrice = inputOverride.cache.read
      }
    }

    const outputOverride = model.cost.text.output.overrides?.find((override) =>
      override.when.context !== undefined && matchesContextThreshold(override.when.context, contextTokens)
    )
    if (outputOverride !== undefined) {
      baseOutputPrice = outputOverride.price
    }
  }

  return {
    hasMultipliers,
    isPeak: factor > 1,
    factor,
    effectiveInputPrice: roundPrice(baseInputPrice * factor),
    effectiveOutputPrice: roundPrice(baseOutputPrice * factor),
    effectiveCacheReadPrice: baseCacheReadPrice === undefined ? undefined : roundPrice(baseCacheReadPrice * factor)
  }
}

export const getCurrentPricingStatus = Effect.fn("getCurrentPricingStatus")(function*(
  model: OpenCodeModel,
  contextTokens?: number
) {
  const now = yield* DateTime.now
  return getEffectiveTextPricingAt(model, now, contextTokens)
})
