import { expect, test } from "@playwright/test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

interface RawCatalog {
  object: "list"
  data: Array<Record<string, any>>
}

const fixturePath = join(process.cwd(), "src/domain/__fixtures__/opencode-models-2026-12-03.json")
const baseCatalog = JSON.parse(readFileSync(fixturePath, "utf8")) as RawCatalog

const buildModifiedCatalog = (): RawCatalog => {
  const cloned = structuredClone(baseCatalog)
  const glm = cloned.data.find((m) => m.id === "glm-5.4")
  if (!glm) throw new Error("Missing glm-5.4 in fixture")

  glm.cost.text.input.price = 1.1
  glm.go.monthly_usage.go = 30

  const template = structuredClone(glm)
  template.id = "test-model-alpha"
  template.name = "Test Model Alpha"
  template.canonical_id = "opencode/test-model-alpha"
  template.family = "alpha"

  cloned.data = [
    ...cloned.data.filter((m) => m.id !== "deepseek-v4-pro"),
    template
  ]
  return cloned
}

test.describe("OpenCode Go Tracker E2E", () => {
  test.beforeAll(async ({ request }) => {
    // 1. Ensure baseline snapshot is active (idempotent across repeated runs)
    const r1 = await request.post("/api/dev/sync", { data: baseCatalog })
    expect(r1.ok()).toBeTruthy()

    // 2. Apply tracked delta (price decrease, quota increase, model removed, model added)
    const r2 = await request.post("/api/dev/sync", { data: buildModifiedCatalog() })
    expect(r2.ok()).toBeTruthy()
    const body = (await r2.json()) as { status: string; eventsCount: number }
    expect(body.status).toBe("saved")
    expect(body.eventsCount).toBeGreaterThanOrEqual(4)
  })

  test("renders catalog telemetry, filters by search & badges, and sorts rows", async ({ page }) => {
    await page.goto("/")

    await expect(page.getByRole("heading", { name: "OpenCode Go Tracker" })).toBeVisible()
    await expect(page.getByRole("button", { name: "GLM-5.4" })).toBeVisible()

    // Search filters down to Beam Contributor (Free + Training)
    const search = page.getByRole("searchbox", { name: "Search models" })
    await search.fill("beam")
    await expect(page.getByRole("button", { name: "Beam Contributor" })).toBeVisible()
    await expect(page.getByRole("button", { name: "GLM-5.4" })).toHaveCount(0)
    await expect(page.getByText("Unlimited (Contributor)")).toBeVisible()

    // Clear search and test ZDR + Featured toggles
    await search.fill("")
    await page.getByRole("button", { name: "ZDR" }).click()
    await page.getByRole("button", { name: "Featured" }).click()
    await expect(page.getByRole("button", { name: "GLM-5.4" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Beam Contributor" })).toHaveCount(0)

    // Reset filters and sort by Input Price
    await page.getByRole("button", { name: "Reset" }).click()
    await page.getByLabel("Sort models by").selectOption("inputPrice")
    const firstRowName = await page.locator("tbody .catalog-row .model-link").first().textContent()
    expect(firstRowName).toBeTruthy()
  })

  test("switches to Changelog tab and filters historical events", async ({ page }) => {
    await page.goto("/")

    await page.getByRole("tab", { name: "Changelog" }).click()
    await expect(page.getByText("text.input.price: 1.4 -> 1.1").first()).toBeVisible()
    await expect(page.getByText("go monthly quota: 15 -> 30").first()).toBeVisible()
    await expect(page.getByText("Removed from Go catalog").first()).toBeVisible()

    // Filter to Price events only
    await page.getByRole("button", { name: "Price", exact: true }).click()
    await expect(page.getByText("text.input.price: 1.4 -> 1.1").first()).toBeVisible()
    await expect(page.getByText("Removed from Go catalog")).toHaveCount(0)
  })

  test("opens Model Detail dialog with SVG chart and inspects a removed model", async ({ page }) => {
    await page.goto("/")

    // Open active model detail
    await page.getByRole("button", { name: "GLM-5.4" }).click()
    const dialog = page.getByRole("dialog")
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole("heading", { name: "GLM-5.4" })).toBeVisible()
    await expect(dialog.getByRole("img", { name: "Price history chart" })).toBeVisible()
    await expect(dialog.getByText("Snapshot History")).toBeVisible()

    // Close via Escape
    await page.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)

    // Open DeepSeek model detail to verify Peak schedule windows
    await page.getByRole("button", { name: "DeepSeek V4.1 Flash 1017" }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText("Peak windows: x2 · Mon-Fri 01:00-04:00, 06:00-10:00 UTC")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)

    // Open removed model from Changelog
    await page.getByRole("tab", { name: "Changelog" }).click()
    await page.getByRole("button", { name: "DeepSeek V4 Pro" }).first().click()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText("Removed", { exact: true }).first()).toBeVisible()
    await dialog.getByRole("button", { name: "Close" }).click()
    await expect(dialog).toHaveCount(0)
  })

  test("has zero console/page errors and zero horizontal overflow on desktop and mobile", async ({ page }) => {
    const errors: Array<string> = []
    page.on("pageerror", (err) => errors.push(err.message))
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text())
      }
    })

    // Desktop viewport
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto("/")
    await expect(page.getByRole("button", { name: "GLM-5.4" })).toBeVisible()
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    )
    expect(desktopOverflow).toBe(false)

    // Mobile viewport
    await page.setViewportSize({ width: 390, height: 844 })
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    )
    expect(mobileOverflow).toBe(false)

    expect(errors).toEqual([])
  })
})
