import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Dialog, makeTabs } from "effect/ui/kit"
import type {
  ApiModelDetailResponseDto,
  CatalogModelEntryDto,
  ModelHistoryPointDto,
  StoredChangeEventDto
} from "./api-schemas.ts"
import {
  filterAndSortModels,
  formatEventLabel,
  formatEventSummary,
  formatMultiplierSchedules,
  formatPrice,
  formatQuota,
  formatTokens,
  formatUtcShort
} from "./filters.ts"
import {
  AlertTriangleIcon,
  ArrowUpDownIcon,
  ClockIcon,
  FlameIcon,
  GiftIcon,
  HeartIcon,
  HistoryIcon,
  LayersIcon,
  LockOpenIcon,
  LucideIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  XIcon
} from "./icons.ts"
import type { IconNode } from "lucide"
import {
  GetModelDetailQuery,
  GetStatsQuery,
  ListChangelogQuery,
  ListModelsQuery,
  TrackerQueriesLayer
} from "./queries.ts"

export const AppTabSchema = Schema.Literals(["catalog", "changelog"])
export type AppTab = typeof AppTabSchema.Type

export const ModelTypeFilterSchema = Schema.Literals(["all", "chat", "embedding", "decision"])
export const ModelSortKeySchema = Schema.Literals(["name", "inputPrice", "outputPrice", "context", "goQuota"])
export const SortDirectionSchema = Schema.Literals(["asc", "desc"])

export const EventFilterSchema = Schema.Literals([
  "all",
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
export type EventFilter = typeof EventFilterSchema.Type

export const MainTabs = makeTabs({ value: AppTabSchema })
const TAB_ITEMS = [
  { value: "catalog" as const, label: "Catalog", icon: LayersIcon },
  { value: "changelog" as const, label: "Changelog", icon: HistoryIcon }
]

const EVENT_FILTERS: ReadonlyArray<{ readonly value: EventFilter; readonly label: string }> = [
  { value: "all", label: "All" },
  { value: "ModelAdded", label: "Added" },
  { value: "ModelRemoved", label: "Removed" },
  { value: "ModelReappeared", label: "Reappeared" },
  { value: "PriceChanged", label: "Price" },
  { value: "QuotaChanged", label: "Quota" },
  { value: "PolicyChanged", label: "Policy" },
  { value: "LimitsChanged", label: "Limits" },
  { value: "CapabilitiesChanged", label: "Capabilities" },
  { value: "SilentModelUpdated", label: "Silent Update" }
]

export const AppModel = Schema.Struct({
  activeTab: AppTabSchema,
  search: Schema.String,
  typeFilter: ModelTypeFilterSchema,
  featuredOnly: Schema.Boolean,
  openWeightsOnly: Schema.Boolean,
  zdrOnly: Schema.Boolean,
  noTrainingOnly: Schema.Boolean,
  freeOnly: Schema.Boolean,
  peakOnly: Schema.Boolean,
  sortBy: ModelSortKeySchema,
  sortDir: SortDirectionSchema,
  changelogSearch: Schema.String,
  changelogEventType: EventFilterSchema,
  selectedModelId: Schema.NullOr(Schema.String)
})
export type AppModelType = typeof AppModel.Type

export const AppMessage = UiSchema.TaggedEnum({
  SelectedTab: { tab: AppTabSchema },
  UpdatedSearch: { search: Schema.String },
  ChangedTypeFilter: { typeFilter: ModelTypeFilterSchema },
  ToggledFeaturedOnly: {},
  ToggledOpenWeightsOnly: {},
  ToggledZdrOnly: {},
  ToggledNoTrainingOnly: {},
  ToggledFreeOnly: {},
  ToggledPeakOnly: {},
  ChangedSortBy: { sortBy: ModelSortKeySchema },
  ToggledSortDir: {},
  ResetFilters: {},
  UpdatedChangelogSearch: { search: Schema.String },
  SelectedEventType: { eventType: EventFilterSchema },
  OpenedModelDetail: { modelId: Schema.String },
  ClosedModelDetail: {}
})

const INITIAL_MODEL: AppModelType = {
  activeTab: "catalog",
  search: "",
  typeFilter: "all",
  featuredOnly: false,
  openWeightsOnly: false,
  zdrOnly: false,
  noTrainingOnly: false,
  freeOnly: false,
  peakOnly: false,
  sortBy: "name",
  sortDir: "asc",
  changelogSearch: "",
  changelogEventType: "all",
  selectedModelId: null
}

type H = Html.H<typeof AppMessage.Type>

const renderToggleButton = (
  h: H,
  label: string,
  active: boolean,
  onClick: typeof AppMessage.Type,
  icon?: IconNode
) =>
  h.button
    .attrs({
      type: "button",
      "aria-pressed": active ? "true" : "false"
    })
    .class(active ? "filter-pill is-active" : "filter-pill")
    .on("click", onClick)
    .children(icon ? LucideIcon(h, icon, { size: 13 }) : null, label)

const renderSignalBadges = (h: H, entry: CatalogModelEntryDto) => {
  const { model, pricingStatus } = entry
  return h.div.class("badge-row").children(
    pricingStatus.isPeak
      ? h.span.class("badge badge-peak").children(LucideIcon(h, FlameIcon, { size: 12 }), `Peak x${pricingStatus.factor}`)
      : null,
    pricingStatus.hasMultipliers && !pricingStatus.isPeak
      ? h.span.class("badge badge-muted").children(LucideIcon(h, ClockIcon, { size: 12 }), "Peak schedule")
      : null,
    model.go.monthly_usage === null
      ? h.span.class("badge badge-free").children(LucideIcon(h, GiftIcon, { size: 12 }), "Free")
      : null,
    model.go.featured
      ? h.span.class("badge badge-accent").children(LucideIcon(h, SparklesIcon, { size: 12 }), "Featured")
      : null,
    model.go.zdr
      ? h.span.class("badge badge-good").children(LucideIcon(h, ShieldCheckIcon, { size: 12 }), "ZDR")
      : null,
    model.go.training
      ? h.span.class("badge badge-warn").children(LucideIcon(h, AlertTriangleIcon, { size: 12 }), "Training")
      : null,
    model.open_weights
      ? h.span.class("badge badge-neutral").children(LucideIcon(h, LockOpenIcon, { size: 12 }), "Open Weights")
      : null,
    model.go.limited_regions ? h.span.class("badge badge-muted").children("Limited Regions") : null
  )
}

const renderCachePricing = (entry: CatalogModelEntryDto): string => {
  const cache = entry.model.cost.text.input.cache
  if (!cache) return "-"
  const read = cache.read !== undefined ? formatPrice(cache.read) : "-"
  if (cache.write === undefined) return `R ${read}`
  const write =
    typeof cache.write === "number"
      ? formatPrice(cache.write)
      : Object.entries(cache.write)
          .map(([ttl, price]) => `${ttl}:${formatPrice(price)}`)
          .join(" ")
  return `R ${read} / W ${write}`
}

const renderModelRow = (h: H, entry: CatalogModelEntryDto) => {
  const { model, pricingStatus, latestEvent } = entry
  const usage = model.go.monthly_usage

  return h.tr.key(model.id).class("catalog-row").children(
    h.td.class("col-model").children(
      h.button
        .attrs({ type: "button" })
        .class("model-link")
        .on("click", AppMessage.OpenedModelDetail({ modelId: model.id }))
        .children(model.name),
      h.div.class("model-sub").children(
        h.code.class("mono-id").children(model.id),
        model.canonical_id ? h.span.class("canonical-id").children(model.canonical_id) : null
      )
    ),
    h.td.class("col-price num").children(
      h.div.class("price-main").children(
        h.span.class(pricingStatus.isPeak ? "price-peak" : "price-val").children(
          `${formatPrice(pricingStatus.effectiveInputPrice)} / ${formatPrice(pricingStatus.effectiveOutputPrice)}`
        )
      ),
      pricingStatus.isPeak
        ? h.div.class("price-sub").children(
            `Base ${formatPrice(model.cost.text.input.price)} / ${formatPrice(model.cost.text.output.price)}`
          )
        : model.cost.text.input.overrides?.length
          ? h.div.class("price-sub").children("Has context overrides")
          : null
    ),
    h.td.class("col-cache num").children(renderCachePricing(entry)),
    h.td.class("col-limits num").children(
      h.div.children(formatTokens(model.limit.context)),
      model.limit.output !== undefined
        ? h.div.class("price-sub").children(`out ${formatTokens(model.limit.output)}`)
        : null
    ),
    h.td.class("col-quotas num").children(
      usage === null
        ? h.span.class("quota-free").children("Unlimited (Contributor)")
        : h.span.children(`${formatQuota(usage.go)} / ${formatQuota(usage["go-plus"])} / ${formatQuota(usage["go-teams"])}`)
    ),
    h.td.class("col-signals").children(renderSignalBadges(h, entry)),
    h.td.class("col-latest").children(
      latestEvent
        ? h.span.class("latest-event").children(formatEventSummary(latestEvent.event))
        : h.span.class("muted").children("-")
    )
  )
}

const renderEventBadgeClass = (tag: string): string => {
  switch (tag) {
    case "ModelAdded":
    case "ModelReappeared":
      return "badge badge-good"
    case "ModelRemoved":
      return "badge badge-danger"
    case "PriceChanged":
      return "badge badge-peak"
    case "QuotaChanged":
      return "badge badge-accent"
    case "PolicyChanged":
      return "badge badge-warn"
    default:
      return "badge badge-neutral"
  }
}

const renderChangelogItem = (h: H, item: StoredChangeEventDto) =>
  h.li.key(String(item.id)).class("changelog-item").children(
    h.div.class("changelog-meta").children(
      h.span.class(renderEventBadgeClass(item.event._tag)).children(formatEventLabel(item.event._tag)),
      h.time.class("changelog-time num").children(formatUtcShort(item.occurredAt))
    ),
    h.div.class("changelog-body").children(
      h.button
        .attrs({ type: "button" })
        .class("model-link")
        .on("click", AppMessage.OpenedModelDetail({ modelId: item.modelId }))
        .children(item.modelName),
      h.code.class("mono-id").children(item.modelId),
      h.p.class("changelog-summary").children(formatEventSummary(item.event))
    )
  )

const buildPolylinePath = (
  points: ReadonlyArray<ModelHistoryPointDto>,
  accessor: (p: ModelHistoryPointDto) => number,
  width: number,
  height: number,
  padX: number,
  padY: number,
  maxVal: number
): string => {
  if (points.length === 0) return ""
  const innerW = width - padX * 2
  const innerH = height - padY * 2
  const safeMax = maxVal <= 0 ? 1 : maxVal
  return points
    .map((pt, index) => {
      const x = points.length === 1 ? padX + innerW / 2 : padX + (index / (points.length - 1)) * innerW
      const y = padY + innerH - (accessor(pt) / safeMax) * innerH
      return `${index === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(" ")
}

const renderPriceHistoryChart = (h: H, history: ReadonlyArray<ModelHistoryPointDto>) => {
  if (history.length === 0) {
    return h.p.class("muted").children("No historical snapshots yet.")
  }

  const width = 560
  const height = 160
  const padX = 28
  const padY = 18
  const maxVal = Math.max(
    0.01,
    ...history.map((p) => p.inputPrice),
    ...history.map((p) => p.outputPrice)
  )

  const inputPath = buildPolylinePath(history, (p) => p.inputPrice, width, height, padX, padY, maxVal)
  const outputPath = buildPolylinePath(history, (p) => p.outputPrice, width, height, padX, padY, maxVal)

  return h.div.class("chart-box").children(
    h.div.class("chart-legend").children(
      h.span.class("legend-item legend-input").children("Input $/1M"),
      h.span.class("legend-item legend-output").children("Output $/1M"),
      h.span.class("muted num").children(`${history.length} snapshot(s)`)
    ),
    h.svg
      .class("price-chart")
      .attrs({
        viewBox: `0 0 ${width} ${height}`,
        role: "img",
        "aria-label": "Price history chart"
      })
      .children(
        h.line.attrs({
          x1: String(padX),
          y1: String(height - padY),
          x2: String(width - padX),
          y2: String(height - padY),
          class: "chart-axis"
        }),
        h.line.attrs({
          x1: String(padX),
          y1: String(padY),
          x2: String(padX),
          y2: String(height - padY),
          class: "chart-axis"
        }),
        h.path.attrs({ d: outputPath, fill: "none", class: "chart-line-output" }),
        h.path.attrs({ d: inputPath, fill: "none", class: "chart-line-input" }),
        ...history.map((pt, index) => {
          const innerW = width - padX * 2
          const innerH = height - padY * 2
          const x = history.length === 1 ? padX + innerW / 2 : padX + (index / (history.length - 1)) * innerW
          const yIn = padY + innerH - (pt.inputPrice / maxVal) * innerH
          const yOut = padY + innerH - (pt.outputPrice / maxVal) * innerH
          return [
            h.circle.key(`in-${index}`).attrs({ cx: x.toFixed(1), cy: yIn.toFixed(1), r: "3.5", class: "chart-dot-input" }),
            h.circle.key(`out-${index}`).attrs({ cx: x.toFixed(1), cy: yOut.toFixed(1), r: "3.5", class: "chart-dot-output" })
          ]
        }).flat()
      )
  )
}

const renderModelDetailBody = (h: H, detail: ApiModelDetailResponseDto) => {
  const { model, isActive, pricingStatus, history, events } = detail
  const usage = model.go.monthly_usage
  const schedules = formatMultiplierSchedules(model.cost.multipliers)

  return h.div.class("detail-content").children(
    h.div.class("detail-meta-strip").children(
      h.span.class(isActive ? "badge badge-good" : "badge badge-danger").children(isActive ? "Active in Go" : "Removed"),
      model.canonical_id ? h.code.class("mono-id").children(model.canonical_id) : null,
      model.family ? h.span.class("badge badge-neutral").children(`Family: ${model.family}`) : null,
      model.knowledge ? h.span.class("badge badge-muted").children(`Knowledge: ${model.knowledge}`) : null,
      h.span.class("badge badge-muted").children(`Released: ${model.release_date}`),
      h.span.class("badge badge-muted").children(`Updated: ${model.last_updated}`)
    ),
    h.p.class("detail-description").children(model.description),

    h.div.class("detail-grid").children(
      h.section.class("detail-panel").children(
        h.h3.class("detail-heading").children("Live Pricing ($ / 1M tokens)"),
        h.dl.class("kv-list num").children(
          h.dt("Effective Input"),
          h.dd(formatPrice(pricingStatus.effectiveInputPrice)),
          h.dt("Effective Output"),
          h.dd(formatPrice(pricingStatus.effectiveOutputPrice)),
          h.dt("Base Input / Output"),
          h.dd(`${formatPrice(model.cost.text.input.price)} / ${formatPrice(model.cost.text.output.price)}`),
          h.dt("Peak Multiplier"),
          h.dd(
            pricingStatus.isPeak
              ? `Active x${pricingStatus.factor}`
              : pricingStatus.hasMultipliers
                ? "Scheduled (inactive now)"
                : "None"
          ),
          model.cost.audio?.input ? [h.dt("Audio Input"), h.dd(formatPrice(model.cost.audio.input.price))] : null
        ),
        schedules.length > 0
          ? h.div.class("schedule-note").children(
              LucideIcon(h, ClockIcon, { size: 13 }),
              `Peak windows: ${schedules.join("; ")}`
            )
          : null,
        model.cost.text.input.overrides?.length
          ? h.div.class("overrides-note").children(
              "Long-context overrides: ",
              model.cost.text.input.overrides
                .map((ov) => `>${formatTokens(ov.when.context?.gt ?? 0)} → ${formatPrice(ov.price)}`)
                .join(", ")
            )
          : null
      ),
      h.section.class("detail-panel").children(
        h.h3.class("detail-heading").children("Go Quotas & Policy"),
        h.dl.class("kv-list num").children(
          h.dt("Go"),
          h.dd(usage === null ? "Unlimited (Contributor)" : formatQuota(usage.go)),
          h.dt("Go Plus"),
          h.dd(usage === null ? "Unlimited (Contributor)" : formatQuota(usage["go-plus"])),
          h.dt("Go Teams"),
          h.dd(usage === null ? "Unlimited (Contributor)" : formatQuota(usage["go-teams"])),
          h.dt("Zero Data Retention"),
          h.dd(model.go.zdr ? "Yes" : "No"),
          h.dt("Prompt Training"),
          h.dd(model.go.training ? "Yes" : "No"),
          h.dt("Open Weights"),
          h.dd(model.open_weights ? "Yes" : "No")
        )
      )
    ),

    h.section.class("detail-panel").children(
      h.h3.class("detail-heading").children("Capabilities & APIs"),
      h.div.class("badge-row").children(
        h.span.class("badge badge-accent").children(`API: ${model.recommended_api}`),
        ...Object.keys(model.api).map((apiName) => h.span.key(apiName).class("badge badge-neutral").children(apiName)),
        model.capabilities.tools?.supported ? h.span.class("badge badge-good").children("Tools") : null,
        model.capabilities.structured_output ? h.span.class("badge badge-good").children("Structured Output") : null,
        model.capabilities.reasoning?.supported
          ? h.span.class("badge badge-neutral").children(
              `Reasoning${model.capabilities.reasoning.effort ? ` (${model.capabilities.reasoning.effort.join("/")})` : ""}`
            )
          : null
      ),
      h.div.class("modalities-line").children(
        `Input modalities: ${model.modalities.input.join(", ")} → Output: ${model.modalities.output.join(", ")}`
      )
    ),

    h.section.class("detail-panel").children(
      h.h3.class("detail-heading").children("Snapshot History"),
      renderPriceHistoryChart(h, history),
      h.table.class("history-table num").children(
        h.thead(
          h.tr(
            h.th("Captured (UTC)"),
            h.th("Input"),
            h.th("Output"),
            h.th("Go / Plus / Teams"),
            h.th("Context"),
            h.th("ZDR")
          )
        ),
        h.tbody(
          ...history.map((pt) =>
            h.tr.key(pt.snapshotId).children(
              h.td(formatUtcShort(pt.capturedAt)),
              h.td(formatPrice(pt.inputPrice)),
              h.td(formatPrice(pt.outputPrice)),
              h.td(`${formatQuota(pt.goQuota)} / ${formatQuota(pt.goPlusQuota)} / ${formatQuota(pt.goTeamsQuota)}`),
              h.td(formatTokens(pt.contextLimit)),
              h.td(pt.zdr ? "Yes" : "No")
            )
          )
        )
      )
    ),

    h.section.class("detail-panel").children(
      h.h3.class("detail-heading").children("Model Changelog"),
      events.length === 0
        ? h.p.class("muted").children("No changes recorded for this model yet.")
        : h.ul.class("changelog-list").children(events.map((ev) => renderChangelogItem(h, ev)))
    )
  )
}

export const TrackerAppNoDeps = Html.component({
  name: "TrackerApp",
  model: AppModel,
  message: AppMessage,
  queries: {
    models: {
      query: ListModelsQuery,
      args: () => ({})
    },
    stats: {
      query: GetStatsQuery,
      args: () => ({})
    },
    changelog: {
      query: ListChangelogQuery,
      args: ({ model }) => ({
        ...(model.changelogEventType !== "all" ? { eventType: model.changelogEventType } : {}),
        limit: 200
      })
    },
    detail: {
      query: GetModelDetailQuery,
      args: ({ model }) =>
        model.selectedModelId === null ? undefined : { modelId: model.selectedModelId }
    }
  }
}).make({
  init: () => INITIAL_MODEL,
  update: {
    SelectedTab: ($, { tab }) => $.evolve({ activeTab: tab }),
    UpdatedSearch: ($, { search }) => $.evolve({ search }),
    ChangedTypeFilter: ($, { typeFilter }) => $.evolve({ typeFilter }),
    ToggledFeaturedOnly: ($) => $.evolve({ featuredOnly: !$.model.featuredOnly }),
    ToggledOpenWeightsOnly: ($) => $.evolve({ openWeightsOnly: !$.model.openWeightsOnly }),
    ToggledZdrOnly: ($) => $.evolve({ zdrOnly: !$.model.zdrOnly }),
    ToggledNoTrainingOnly: ($) => $.evolve({ noTrainingOnly: !$.model.noTrainingOnly }),
    ToggledFreeOnly: ($) => $.evolve({ freeOnly: !$.model.freeOnly }),
    ToggledPeakOnly: ($) => $.evolve({ peakOnly: !$.model.peakOnly }),
    ChangedSortBy: ($, { sortBy }) => $.evolve({ sortBy }),
    ToggledSortDir: ($) => $.evolve({ sortDir: $.model.sortDir === "asc" ? "desc" : "asc" }),
    ResetFilters: ($) =>
      $.evolve({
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
      }),
    UpdatedChangelogSearch: ($, { search }) => $.evolve({ changelogSearch: search }),
    SelectedEventType: ($, { eventType }) => $.evolve({ changelogEventType: eventType }),
    OpenedModelDetail: ($, { modelId }) => $.evolve({ selectedModelId: modelId }),
    ClosedModelDetail: ($) => $.evolve({ selectedModelId: null })
  },
  view: (h, model) => {
    const filteredModels = AsyncResult.match(h.queries.models, {
      onInitial: () => null,
      onFailure: () => null,
      onSuccess: ({ value }) =>
        filterAndSortModels(value.models, {
          search: model.search,
          typeFilter: model.typeFilter,
          featuredOnly: model.featuredOnly,
          openWeightsOnly: model.openWeightsOnly,
          zdrOnly: model.zdrOnly,
          noTrainingOnly: model.noTrainingOnly,
          freeOnly: model.freeOnly,
          peakOnly: model.peakOnly,
          sortBy: model.sortBy,
          sortDir: model.sortDir
        })
    })

    const hasActiveFilters =
      model.search.length > 0 ||
      model.typeFilter !== "all" ||
      model.featuredOnly ||
      model.openWeightsOnly ||
      model.zdrOnly ||
      model.noTrainingOnly ||
      model.freeOnly ||
      model.peakOnly

    return h.div.class("app-shell").children(
      h.header.class("topbar").children(
        h.div.class("brand-block").children(
          h.div.class("brand-heading-row").children(
            h.h1.class("brand-title").children("Modlog"),
            h.span.class("badge badge-accent").children("OpenCode Go")
          ),
          h.p.class("brand-subtitle").children(
            "Model pricing, peak-hour multipliers, quotas & historical changelog"
          )
        ),
        AsyncResult.match(h.queries.stats, {
          onInitial: () => h.div.class("telemetry-strip muted").children("Loading telemetry..."),
          onFailure: () => h.div.class("telemetry-strip error").children("Telemetry unavailable"),
          onSuccess: ({ value }) =>
            h.dl.class("telemetry-strip num").children(
              h.div.class("telemetry-cell").children(h.dt("Active"), h.dd(String(value.activeModelsCount))),
              h.div.class("telemetry-cell").children(
                h.dt("Peak x2 Now"),
                h.dd.class(value.peakActiveModelsCount > 0 ? "val-peak" : "").children(
                  String(value.peakActiveModelsCount)
                )
              ),
              h.div.class("telemetry-cell").children(h.dt("Free"), h.dd(String(value.contributorModelsCount))),
              h.div.class("telemetry-cell").children(h.dt("ZDR"), h.dd(String(value.zdrModelsCount))),
              h.div.class("telemetry-cell").children(h.dt("Snapshots"), h.dd(String(value.totalSnapshots))),
              h.div.class("telemetry-cell").children(h.dt("Events"), h.dd(String(value.totalEvents))),
              h.div.class("telemetry-cell").children(
                h.dt("Last Check"),
                h.dd.class("telemetry-time").children(formatUtcShort(value.lastCheckedAt))
              )
            )
        })
      ),

      h.main.class("main-content").children(
        MainTabs(h, {
          props: {
            value: model.activeTab,
            tabs: TAB_ITEMS.map((t) => ({ value: t.value }))
          },
          onEmit: {
            Selected: ({ value }) => AppMessage.SelectedTab({ tab: value })
          },
          view: (tabs) =>
            tabs.root(h.div.class("tabs-root")).children(
              tabs.list(h.div.class("tabs-list")).children(
                TAB_ITEMS.map((item) =>
                  tabs
                    .tab({ element: h.button.class("tab-btn"), value: item.value })
                    .children(LucideIcon(h, item.icon, { size: 14 }), item.label)
                )
              ),

              tabs.panel({ element: h.section.class("tab-panel"), value: "catalog" })?.children(
                h.div.class("toolbar").children(
                  h.div.class("search-wrap").children(
                    LucideIcon(h, SearchIcon, { size: 15, className: "search-icon" }),
                    h.input
                      .attrs({
                        type: "search",
                        placeholder: "Search by id, name, family or canonical id...",
                        "aria-label": "Search models"
                      })
                      .class("search-input")
                      .value(model.search)
                      .on("input", ({ value }) => AppMessage.UpdatedSearch({ search: value }))
                  ),

                  h.select
                    .attr("aria-label", "Filter by model type")
                    .class("select-control")
                    .value(model.typeFilter)
                    .on("change", ({ value }) =>
                      AppMessage.ChangedTypeFilter({
                        typeFilter:
                          value === "chat" || value === "embedding" || value === "decision" ? value : "all"
                      })
                    )
                    .children(
                      h.option.attr("value", "all").children("All types"),
                      h.option.attr("value", "chat").children("Chat"),
                      h.option.attr("value", "embedding").children("Embedding"),
                      h.option.attr("value", "decision").children("Decision")
                    ),

                  h.select
                    .attr("aria-label", "Sort models by")
                    .class("select-control")
                    .value(model.sortBy)
                    .on("change", ({ value }) =>
                      AppMessage.ChangedSortBy({
                        sortBy:
                          value === "inputPrice" ||
                          value === "outputPrice" ||
                          value === "context" ||
                          value === "goQuota"
                            ? value
                            : "name"
                      })
                    )
                    .children(
                      h.option.attr("value", "name").children("Sort: Name"),
                      h.option.attr("value", "inputPrice").children("Sort: Input Price"),
                      h.option.attr("value", "outputPrice").children("Sort: Output Price"),
                      h.option.attr("value", "context").children("Sort: Context Window"),
                      h.option.attr("value", "goQuota").children("Sort: Go Quota")
                    ),

                  h.button
                    .attrs({ type: "button", "aria-label": "Toggle sort direction" })
                    .class("filter-pill")
                    .on("click", AppMessage.ToggledSortDir())
                    .children(
                      LucideIcon(h, ArrowUpDownIcon, { size: 13 }),
                      model.sortDir === "asc" ? "Asc" : "Desc"
                    )
                ),

                h.div.class("filter-bar").children(
                  renderToggleButton(h, "Featured", model.featuredOnly, AppMessage.ToggledFeaturedOnly(), SparklesIcon),
                  renderToggleButton(h, "Open Weights", model.openWeightsOnly, AppMessage.ToggledOpenWeightsOnly(), LockOpenIcon),
                  renderToggleButton(h, "ZDR", model.zdrOnly, AppMessage.ToggledZdrOnly(), ShieldCheckIcon),
                  renderToggleButton(h, "No Training", model.noTrainingOnly, AppMessage.ToggledNoTrainingOnly(), AlertTriangleIcon),
                  renderToggleButton(h, "Free / Contributor", model.freeOnly, AppMessage.ToggledFreeOnly(), GiftIcon),
                  renderToggleButton(h, "Peak x2", model.peakOnly, AppMessage.ToggledPeakOnly(), FlameIcon),
                  hasActiveFilters
                    ? h.button
                        .attrs({ type: "button" })
                        .class("reset-btn")
                        .on("click", AppMessage.ResetFilters())
                        .children(LucideIcon(h, RotateCcwIcon, { size: 13 }), "Reset")
                    : null
                ),

                AsyncResult.match(h.queries.models, {
                  onInitial: () => h.p.class("empty-state").children("Loading catalog..."),
                  onFailure: () =>
                    h.p.attr("role", "alert").class("empty-state error").children("Could not load catalog from API."),
                  onSuccess: () =>
                    filteredModels === null || filteredModels.length === 0
                      ? h.p.class("empty-state").children("No models match the current filters.")
                      : h.div.class("table-scroll").children(
                          h.table.class("catalog-table").children(
                            h.thead(
                              h.tr(
                                h.th("Model"),
                                h.th("In / Out ($/1M)"),
                                h.th("Cache"),
                                h.th("Context"),
                                h.th("Quotas (Go / + / Teams)"),
                                h.th("Signals"),
                                h.th("Latest Change")
                              )
                            ),
                            h.tbody(...filteredModels.map((entry) => renderModelRow(h, entry)))
                          )
                        )
                })
              ),

              tabs.panel({ element: h.section.class("tab-panel"), value: "changelog" })?.children(
                h.div.class("toolbar").children(
                  h.div.class("search-wrap").children(
                    LucideIcon(h, SearchIcon, { size: 15, className: "search-icon" }),
                    h.input
                      .attrs({
                        type: "search",
                        placeholder: "Filter changelog by model id or name...",
                        "aria-label": "Filter changelog"
                      })
                      .class("search-input")
                      .value(model.changelogSearch)
                      .on("input", ({ value }) => AppMessage.UpdatedChangelogSearch({ search: value }))
                  )
                ),
                h.div.class("filter-bar").children(
                  EVENT_FILTERS.map((ef) =>
                    renderToggleButton(
                      h,
                      ef.label,
                      model.changelogEventType === ef.value,
                      AppMessage.SelectedEventType({ eventType: ef.value })
                    )
                  )
                ),
                AsyncResult.match(h.queries.changelog, {
                  onInitial: () => h.p.class("empty-state").children("Loading changelog..."),
                  onFailure: () =>
                    h.p.attr("role", "alert").class("empty-state error").children("Could not load changelog."),
                  onSuccess: ({ value }) => {
                    const q = model.changelogSearch.trim().toLowerCase()
                    const visibleEvents =
                      q.length === 0
                        ? value.events
                        : value.events.filter(
                            (ev) =>
                              ev.modelId.toLowerCase().includes(q) ||
                              ev.modelName.toLowerCase().includes(q)
                          )

                    return visibleEvents.length === 0
                      ? h.p.class("empty-state").children("No changelog events recorded for this filter.")
                      : h.ul.class("changelog-list").children(
                          visibleEvents.map((ev) => renderChangelogItem(h, ev))
                        )
                  }
                })
              )
            )
        })
      ),

      h.footer.class("app-footer").children(
        h.span.class("footer-note").children(
          "Made in Europe with",
          LucideIcon(h, HeartIcon, { size: 13, className: "footer-heart" }),
          h.span.class("sr-only").children("love")
        )
      ),

      Dialog(h, {
        props: {
          open: model.selectedModelId !== null
        },
        onEmit: {
          RequestedOpen: () => undefined,
          RequestedClose: () => AppMessage.ClosedModelDetail(),
          Settled: () => undefined
        },
        view: (dialog) =>
          h.div.class("dialog-host").children(
            dialog.portal(h.div.class("dialog-portal"))?.children(
              dialog.backdrop(h.div.class("dialog-backdrop")),
              dialog.viewport(h.div.class("dialog-viewport")).children(
                dialog.popup(h.div.class("dialog-popup")).children(
                  h.div.class("dialog-header").children(
                    dialog.title(h.h2.class("dialog-title")).children(
                      AsyncResult.match(h.queries.detail, {
                        onInitial: () => model.selectedModelId ?? "Model Detail",
                        onFailure: () => model.selectedModelId ?? "Model Detail",
                        onSuccess: ({ value }) => value.model.name
                      })
                    ),
                    dialog.close(h.button.attrs({ type: "button" }).class("dialog-close")).children(
                    LucideIcon(h, XIcon, { size: 14 }),
                    "Close"
                  )
                  ),
                  AsyncResult.match(h.queries.detail, {
                    onInitial: () => h.p.class("empty-state").children("Loading model history..."),
                    onFailure: () =>
                      h.p.attr("role", "alert").class("empty-state error").children("Failed to load model details."),
                    onSuccess: ({ value }) => renderModelDetailBody(h, value)
                  })
                )
              )
            )
          )
      })
    )
  }
})

export const TrackerApp = TrackerAppNoDeps.pipe(
  Component.provide(TrackerQueriesLayer)
)
