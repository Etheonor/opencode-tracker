import { Option, Predicate, Schema } from "effect"
import type { ChangeEvent } from "../domain/diff.ts"
import { type CostMultiplier, CostMultiplierSchema, type MultiplierCondition, type Weekday } from "../domain/model.ts"
import type { CatalogModelEntryDto } from "./api-schemas.ts"

export type ModelTypeFilter = "all" | "chat" | "embedding" | "decision"
export type ModelSortKey = "name" | "inputPrice" | "outputPrice" | "context" | "goQuota"
export type SortDirection = "asc" | "desc"

export interface CatalogFilterState {
  readonly search: string
  readonly typeFilter: ModelTypeFilter
  readonly featuredOnly: boolean
  readonly openWeightsOnly: boolean
  readonly zdrOnly: boolean
  readonly noTrainingOnly: boolean
  readonly freeOnly: boolean
  readonly peakOnly: boolean
  readonly sortBy: ModelSortKey
  readonly sortDir: SortDirection
}

export const defaultCatalogFilterState: CatalogFilterState = {
  search: "",
  typeFilter: "all",
  featuredOnly: false,
  openWeightsOnly: false,
  zdrOnly: false,
  noTrainingOnly: false,
  freeOnly: false,
  peakOnly: false,
  sortBy: "name",
  sortDir: "asc"
}

export const filterAndSortModels = (
  entries: ReadonlyArray<CatalogModelEntryDto>,
  state: CatalogFilterState
): ReadonlyArray<CatalogModelEntryDto> => {
  const query = state.search.trim().toLowerCase()

  const filtered = entries.filter((entry) => {
    const { model, pricingStatus } = entry
    if (query.length > 0) {
      const haystack = [
        model.id,
        model.name,
        model.family ?? "",
        model.canonical_id ?? ""
      ]
        .join(" ")
        .toLowerCase()
      if (!haystack.includes(query)) return false
    }

    if (state.typeFilter !== "all" && model.type !== state.typeFilter) return false
    if (state.featuredOnly && !model.go.featured) return false
    if (state.openWeightsOnly && !model.open_weights) return false
    if (state.zdrOnly && !model.go.zdr) return false
    if (state.noTrainingOnly && model.go.training) return false
    if (state.freeOnly && model.go.monthly_usage !== null && model.cost.text.input.price !== 0) {
      return false
    }
    if (state.peakOnly && !pricingStatus.isPeak) return false

    return true
  })

  const dir = state.sortDir === "asc" ? 1 : -1

  return [...filtered].sort((a, b) => {
    switch (state.sortBy) {
      case "name":
        return a.model.name.localeCompare(b.model.name) * dir
      case "inputPrice":
        return (a.pricingStatus.effectiveInputPrice - b.pricingStatus.effectiveInputPrice) * dir
      case "outputPrice":
        return (a.pricingStatus.effectiveOutputPrice - b.pricingStatus.effectiveOutputPrice) * dir
      case "context":
        return (a.model.limit.context - b.model.limit.context) * dir
      case "goQuota": {
        const qa = a.model.go.monthly_usage?.go ?? null
        const qb = b.model.go.monthly_usage?.go ?? null
        if (qa === null && qb === null) return a.model.name.localeCompare(b.model.name)
        if (qa === null) return 1
        if (qb === null) return -1
        return (qa - qb) * dir
      }
    }
  })
}

export const formatPrice = (price: number): string => {
  if (price === 0) return "Free"
  if (price >= 1) return `$${price.toFixed(2)}`
  const fixed = price.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")
  const decimals = fixed.includes(".") ? fixed.split(".")[1]?.length ?? 0 : 0
  return decimals < 2 ? `$${price.toFixed(2)}` : `$${fixed}`
}

export const formatTokens = (tokens: number): string => {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000
    return Number.isInteger(millions) ? `${millions}M` : `${Number(millions.toFixed(2))}M`
  }
  if (tokens >= 1_000) {
    const thousands = tokens / 1_000
    return Number.isInteger(thousands) ? `${thousands}K` : `${Number(thousands.toFixed(1))}K`
  }
  return String(tokens)
}

export const formatQuota = (quota: number | null | undefined): string =>
  quota === null || quota === undefined ? "Unlimited" : String(quota)

const formatInlineValue = (value: unknown): string => {
  if (Predicate.isNullish(value)) return "none"
  if (Predicate.isNumber(value) || Predicate.isBoolean(value) || Predicate.isString(value)) {
    return String(value)
  }
  return JSON.stringify(value)
}

const isStringArray = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every(Predicate.isString)

const formatStringArrayDiff = (
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>
): string | null => {
  const beforeSet = new Set(before)
  const afterSet = new Set(after)
  const added = after.filter((item) => !beforeSet.has(item))
  const removed = before.filter((item) => !afterSet.has(item))
  if (added.length === 0 && removed.length === 0) return null
  return [...added.map((item) => `+${item}`), ...removed.map((item) => `-${item}`)].join(", ")
}

const collectDiffParts = (prefix: string, before: unknown, after: unknown): Array<string> => {
  if (before === after) return []

  if (
    (isStringArray(before) || Predicate.isNullish(before)) &&
    (isStringArray(after) || Predicate.isNullish(after)) &&
    (isStringArray(before) || isStringArray(after))
  ) {
    const diff = formatStringArrayDiff(
      isStringArray(before) ? before : [],
      isStringArray(after) ? after : []
    )
    return diff !== null ? [`${prefix}: ${diff}`] : []
  }

  if (
    (Predicate.isReadonlyObject(before) || Predicate.isNullish(before)) &&
    (Predicate.isReadonlyObject(after) || Predicate.isNullish(after)) &&
    (Predicate.isReadonlyObject(before) || Predicate.isReadonlyObject(after))
  ) {
    const beforeObj = Predicate.isReadonlyObject(before) ? (before as Record<string, unknown>) : {}
    const afterObj = Predicate.isReadonlyObject(after) ? (after as Record<string, unknown>) : {}
    const keys = [...new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])].sort()
    return keys.flatMap((key) => collectDiffParts(`${prefix}.${key}`, beforeObj[key], afterObj[key]))
  }

  const beforeText = formatInlineValue(before)
  const afterText = formatInlineValue(after)
  return beforeText !== afterText ? [`${prefix}: ${beforeText} -> ${afterText}`] : []
}

const formatStructuredFieldDiff = (field: string, before: unknown, after: unknown): string => {
  const parts = collectDiffParts(field, before, after)
  return parts.length > 0 ? parts.join(" · ") : `${field} updated`
}

const decodeMultipliers = Schema.decodeUnknownOption(Schema.Array(CostMultiplierSchema))

const formatMultiplierValue = (value: unknown): string => {
  if (Predicate.isNullish(value)) return "none"
  return Option.match(decodeMultipliers(value), {
    onNone: () => formatInlineValue(value),
    onSome: (multipliers) => {
      const formatted = formatMultiplierSchedules(multipliers)
      return formatted.length > 0 ? formatted.join("; ") : "none"
    }
  })
}

export const formatEventSummary = (event: ChangeEvent): string => {
  switch (event._tag) {
    case "ModelAdded":
      return event.family ? `Added to Go catalog (family: ${event.family})` : "Added to Go catalog"
    case "ModelRemoved":
      return "Removed from Go catalog"
    case "ModelReappeared":
      return "Returned to Go catalog"
    case "PriceChanged":
      return event.field === "multipliers"
        ? `multipliers: ${formatMultiplierValue(event.before)} -> ${formatMultiplierValue(event.after)}`
        : `${event.field}: ${formatInlineValue(event.before)} -> ${formatInlineValue(event.after)}`
    case "QuotaChanged":
      return `${event.tier} monthly quota: ${formatInlineValue(event.before)} -> ${formatInlineValue(event.after)}`
    case "PolicyChanged":
      return `${event.field}: ${String(event.before)} -> ${String(event.after)}`
    case "LimitsChanged":
      return `${event.field} limit: ${formatInlineValue(event.before)} -> ${formatInlineValue(event.after)}`
    case "CapabilitiesChanged":
      return formatStructuredFieldDiff(event.field, event.before, event.after)
    case "SilentModelUpdated":
      return `${event.field}: ${formatInlineValue(event.before)} -> ${formatInlineValue(event.after)}`
  }
}

export const formatUtcShort = (iso: string | null): string => {
  if (iso === null) return "Never"
  return iso.replace("T", " ").replace(/\.\d+Z$/, " UTC").replace(/Z$/, " UTC")
}

const WEEKDAY_ORDER: ReadonlyArray<Weekday> = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
const WEEKDAY_LABELS: Record<Weekday, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun"
}

const formatDaysLabel = (days: ReadonlyArray<Weekday>): string => {
  const unique = new Set(days)
  if (unique.size === 7) return "Daily"
  const ordered = WEEKDAY_ORDER.filter((d) => unique.has(d))
  if (ordered.length === 0) return ""
  const indices = ordered.map((d) => WEEKDAY_ORDER.indexOf(d))
  const isContiguous = indices.every((idx, i) => i === 0 || idx === indices[i - 1]! + 1)
  if (isContiguous && ordered.length >= 3) {
    return `${WEEKDAY_LABELS[ordered[0]!]}-${WEEKDAY_LABELS[ordered[ordered.length - 1]!]}`
  }
  return ordered.map((d) => WEEKDAY_LABELS[d]).join(", ")
}

const extractHourRanges = (condition: MultiplierCondition): Array<string> => {
  const ranges: Array<string> = []
  if (condition.utc_hours !== undefined) {
    const start = condition.utc_hours.gte ?? condition.utc_hours.gt
    const end = condition.utc_hours.lt ?? condition.utc_hours.lte
    if (start !== undefined && end !== undefined) {
      ranges.push(`${start}-${end}`)
    } else if (start !== undefined) {
      ranges.push(`>=${start}`)
    } else if (end !== undefined) {
      ranges.push(`<${end}`)
    }
  }
  if (condition.all !== undefined) {
    const starts = condition.all.map((c) => c.utc_hours?.gte ?? c.utc_hours?.gt).filter((v): v is string => v !== undefined)
    const ends = condition.all.map((c) => c.utc_hours?.lt ?? c.utc_hours?.lte).filter((v): v is string => v !== undefined)
    if (starts.length > 0 && ends.length > 0) {
      ranges.push(`${starts[0]}-${ends[0]}`)
    } else {
      for (const sub of condition.all) {
        ranges.push(...extractHourRanges(sub))
      }
    }
  }
  if (condition.any !== undefined) {
    for (const sub of condition.any) {
      ranges.push(...extractHourRanges(sub))
    }
  }
  return ranges
}

export const formatMultiplierSchedules = (
  multipliers: ReadonlyArray<CostMultiplier> | undefined
): ReadonlyArray<string> => {
  if (multipliers === undefined || multipliers.length === 0) return []
  return multipliers.map((m) => {
    const days = m.when.utc_days ? formatDaysLabel(m.when.utc_days.in) : "Daily"
    const hours = extractHourRanges(m.when)
    const timePart = hours.length > 0 ? ` ${hours.join(", ")} UTC` : ""
    return `x${m.factor} · ${days}${timePart}`
  })
}
