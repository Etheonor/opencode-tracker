import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect } from "effect"
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing"
import { Dialog, DialogEvents } from "effect/ui/kit"
import { Locator, Story } from "effect/ui/testing"
import fixture from "../domain/__fixtures__/opencode-models-2026-12-03.json" with { type: "json" }
import { decodeOpenCodeModelsResponse } from "../domain/model.ts"
import { getEffectiveTextPricingAt } from "../domain/pricing.ts"
import type {
  ApiChangelogResponseDto,
  ApiModelDetailResponseDto,
  ApiModelsResponseDto,
  ApiStatsResponseDto,
  CatalogModelEntryDto
} from "./api-schemas.ts"
import { AppMessage, MainTabs, TrackerAppNoDeps } from "./App.ts"

const makeTestPayloads = () =>
  Effect.gen(function*() {
    const parsed = yield* decodeOpenCodeModelsResponse(fixture)
    // 02:00 UTC Thu -> DeepSeek models are in active Peak x2 window
    const peakInstant = DateTime.makeUnsafe("2026-12-03T02:00:00Z")

    const models: Array<CatalogModelEntryDto> = parsed.data.map((model) => ({
      model,
      pricingStatus: getEffectiveTextPricingAt(model, peakInstant),
      latestEvent:
        model.id === "glm-5.4"
          ? {
              id: 1,
              snapshotId: "snap-2",
              occurredAt: "2026-12-03T02:00:00.000Z",
              modelId: "glm-5.4",
              modelName: "GLM-5.4",
              event: {
                _tag: "PriceChanged",
                modelId: "glm-5.4",
                modelName: "GLM-5.4",
                field: "text.input.price",
                direction: "decrease",
                before: 1.4,
                after: 1.1
              }
            }
          : null
    }))

    const modelsResponse: ApiModelsResponseDto = {
      snapshot: {
        id: "snap-2",
        capturedAt: "2026-12-03T02:00:00.000Z",
        checkedAt: "2026-12-03T02:00:00.000Z",
        payloadHash: "abc123",
        modelCount: models.length
      },
      models
    }

    const statsResponse: ApiStatsResponseDto = {
      totalSnapshots: 2,
      totalEvents: 2,
      activeModelsCount: 37,
      contributorModelsCount: 2,
      zdrModelsCount: 23,
      featuredModelsCount: 15,
      multiplierModelsCount: 2,
      lastCapturedAt: "2026-12-03T02:00:00.000Z",
      lastCheckedAt: "2026-12-03T02:00:00.000Z",
      peakActiveModelsCount: 2
    }

    const changelogResponse: ApiChangelogResponseDto = {
      events: [
        {
          id: 1,
          snapshotId: "snap-2",
          occurredAt: "2026-12-03T02:00:00.000Z",
          modelId: "glm-5.4",
          modelName: "GLM-5.4",
          event: {
            _tag: "PriceChanged",
            modelId: "glm-5.4",
            modelName: "GLM-5.4",
            field: "text.input.price",
            direction: "decrease",
            before: 1.4,
            after: 1.1
          }
        },
        {
          id: 2,
          snapshotId: "snap-2",
          occurredAt: "2026-12-03T02:00:00.000Z",
          modelId: "old-model",
          modelName: "Old Model",
          event: {
            _tag: "ModelRemoved",
            modelId: "old-model",
            modelName: "Old Model",
            family: "legacy"
          }
        }
      ]
    }

    const glm = parsed.data.find((m) => m.id === "glm-5.4")!
    const detailResponse: ApiModelDetailResponseDto = {
      model: glm,
      isActive: true,
      pricingStatus: getEffectiveTextPricingAt(glm, peakInstant),
      history: [
        {
          snapshotId: "snap-1",
          capturedAt: "2026-12-03T01:00:00.000Z",
          modelId: glm.id,
          name: glm.name,
          canonicalId: glm.canonical_id ?? null,
          inputPrice: 1.4,
          outputPrice: 4.4,
          cacheReadPrice: 0.26,
          contextLimit: glm.limit.context,
          outputLimit: glm.limit.output ?? null,
          goQuota: 15,
          goPlusQuota: 60,
          goTeamsQuota: 20,
          zdr: true,
          training: false,
          limitedRegions: false,
          featured: true,
          hasMultipliers: false
        },
        {
          snapshotId: "snap-2",
          capturedAt: "2026-12-03T02:00:00.000Z",
          modelId: glm.id,
          name: glm.name,
          canonicalId: glm.canonical_id ?? null,
          inputPrice: 1.1,
          outputPrice: 4.4,
          cacheReadPrice: 0.26,
          contextLimit: glm.limit.context,
          outputLimit: glm.limit.output ?? null,
          goQuota: 30,
          goPlusQuota: 60,
          goTeamsQuota: 20,
          zdr: true,
          training: false,
          limitedRegions: false,
          featured: true,
          hasMultipliers: false
        }
      ],
      events: changelogResponse.events.slice(0, 1)
    }

    const deepseek = parsed.data.find((m) => m.id === "deepseek-v4.1-flash")!
    const deepseekDetailResponse: ApiModelDetailResponseDto = {
      model: deepseek,
      isActive: true,
      pricingStatus: getEffectiveTextPricingAt(deepseek, peakInstant),
      history: [],
      events: []
    }

    return { modelsResponse, statsResponse, changelogResponse, detailResponse, deepseekDetailResponse }
  })

describe("TrackerApp (Story + HtmlScene)", () => {
  it.effect("updates filters, sorting, tabs, and detail dialog selection purely in Story", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(TrackerAppNoDeps, {})

      s.keepPending("models").keepPending("stats").keepPending("changelog")

      assert.strictEqual(s.model.activeTab, "catalog")
      assert.strictEqual(s.model.search, "")
      assert.isFalse(s.model.peakOnly)
      assert.isNull(s.model.selectedModelId)

      s.send(AppMessage.UpdatedSearch({ search: "deepseek" }))
      assert.strictEqual(s.model.search, "deepseek")

      s.send(AppMessage.ToggledPeakOnly())
      assert.isTrue(s.model.peakOnly)

      s.send(AppMessage.ToggledZdrOnly())
      assert.isTrue(s.model.zdrOnly)

      s.send(AppMessage.ChangedSortBy({ sortBy: "inputPrice" }))
      assert.strictEqual(s.model.sortBy, "inputPrice")

      s.send(AppMessage.ToggledSortDir())
      assert.strictEqual(s.model.sortDir, "desc")

      s.send(AppMessage.SelectedTab({ tab: "changelog" }))
      assert.strictEqual(s.model.activeTab, "changelog")

      s.send(AppMessage.SelectedEventType({ eventType: "PriceChanged" }))
      assert.strictEqual(s.model.changelogEventType, "PriceChanged")
      s.keepPending("changelog")

      s.send(AppMessage.OpenedModelDetail({ modelId: "glm-5.4" }))
      assert.strictEqual(s.model.selectedModelId, "glm-5.4")
      s.keepPending("detail")

      s.send(AppMessage.ClosedModelDetail())
      assert.isNull(s.model.selectedModelId)

      s.send(AppMessage.ResetFilters())
      assert.strictEqual(s.model.search, "")
      assert.isFalse(s.model.peakOnly)
      assert.isFalse(s.model.zdrOnly)
    }))

  it.effect("renders telemetry, filters catalog, switches to changelog, and opens model detail in HtmlScene", () =>
    Effect.gen(function*() {
      const { modelsResponse, statsResponse, changelogResponse, detailResponse, deepseekDetailResponse } =
        yield* makeTestPayloads()

      const s = yield* HtmlScene.make(TrackerAppNoDeps, {})

      s.loaded("stats", statsResponse)
        .loaded("models", modelsResponse)
        .loaded("changelog", changelogResponse)
        .expect(Locator.text("Modlog")).toExist()
        .expect(Locator.text("OpenCode Go")).toExist()
        .expect(Locator.text("Made in Europe")).toExist()
        .expect(Locator.text("DeepSeek V4.1 Flash 1017")).toExist()
        .expect(Locator.text("Peak x2")).toExist()
        .expect(Locator.text("Beam Contributor")).toExist()

      // Search filters down to Beam Contributor
      const searchBox = HtmlLocator.role("searchbox", { name: "Search models" })
      s.type(searchBox, "beam")
        .expect(Locator.text("Beam Contributor")).toExist()
        .expect(Locator.text("DeepSeek V4.1 Flash 1017")).toBeAbsent()

      // Clear search and toggle Peak x2 filter
      s.type(searchBox, "")
        .click(HtmlLocator.role("button", { name: "Peak x2" }))
        .expect(Locator.text("DeepSeek V4.1 Flash 1017")).toExist()
        .expect(Locator.text("Beam Contributor")).toBeAbsent()

      // Reset Peak x2 filter, open GLM-5.4 detail dialog
      s.click(HtmlLocator.role("button", { name: "Peak x2" }))
        .click(HtmlLocator.role("button", { name: "GLM-5.4" }))
        .loaded("detail", detailResponse)
        .expect(HtmlLocator.role("dialog")).toExist()
        .expect(Locator.text("Snapshot History")).toExist()
        .childEmit(Dialog, DialogEvents.RequestedClose({ reason: "close-press" }))
        .expect(HtmlLocator.role("dialog")).toBeAbsent()

      // Open DeepSeek detail dialog and verify Peak schedule display
      s.click(HtmlLocator.role("button", { name: "DeepSeek V4.1 Flash 1017" }))
        .loaded("detail", deepseekDetailResponse)
        .expect(HtmlLocator.role("dialog")).toExist()
        .expect(Locator.text("Peak windows: x2 · Mon-Fri 01:00-04:00, 06:00-10:00 UTC")).toExist()
        .childEmit(Dialog, DialogEvents.RequestedClose({ reason: "close-press" }))
        .expect(HtmlLocator.role("dialog")).toBeAbsent()

      // Switch to Changelog tab
      s.childEmit(MainTabs, {
        _tag: "Selected",
        value: "changelog",
        activationDirection: "right"
      })
        .expect(Locator.text("Price Changed")).toExist()
        .expect(Locator.text("Model Removed")).toExist()
        .expect(Locator.text("PriceChanged")).toBeAbsent()
        .expect(Locator.text("Input price: $1.40 → $1.10")).toExist()
        .expect(Locator.text("Removed from Go catalog")).toExist()
    }))
})
