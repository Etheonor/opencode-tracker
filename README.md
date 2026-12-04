# OpenCode Go Tracker

Historical tracker and readable catalog for the [OpenCode Go](https://opencode.ai/console/go) model lineup, powered by `https://opencode.ai/inference/go/v1/models`.

## What It Tracks

- **Catalog & Pricing**: Text input/output prices (`$/1M`), cache read/write rates (including TTL tiers), long-context overrides, and audio input pricing.
- **Peak ×2 Multiplier Windows**: Evaluates UTC day/hour rules (`cost.multipliers`, e.g., DeepSeek weekday `01:00–04:00` and `06:00–10:00 UTC`) in real time with a live `Peak x2` indicator and readable schedule.
- **Subscription Quotas**: Monthly allowances across `Go`, `Go Plus`, and `Go Teams` (plus `Unlimited` contributor models).
- **Privacy & Availability Flags**: `ZDR` (Zero Data Retention), `Training`, `Limited Regions`, `Featured`, and `Open Weights`.
- **Full Historical Diffs**: Detects `ModelAdded`, `ModelRemoved`, `ModelReappeared`, `PriceChanged`, `QuotaChanged`, `PolicyChanged`, `LimitsChanged`, `CapabilitiesChanged`, and `SilentModelUpdated` (`canonical_id`, `last_updated`, `knowledge`).

## Stack

- **Effect v4 (`4.2.x`)**: `Schema`, `Context.Service`, `Layer`, `DateTime` + `TestClock`, `HttpClient`, `@effect/vitest`, `@effect/language-service`.
- **Effect UI (`effect/ui`, `effect/ui/html`, `effect/ui/kit`) + Lucide**: Elm architecture with `Query.Service`, `Tabs`, `Dialog`, `Story` & `HtmlScene` tests, and tree-shaken `lucide` SVG icons.
- **Alchemy (`2.0.0-beta.x`) on Cloudflare**: Single Worker serving SPA assets + `/api/*` routes + hourly Cron (`0 * * * *`) backed by **Cloudflare D1**.
- **Runtime**: Node 24 LTS (`.node-version`), Vite 8, Playwright E2E.

## Commands

```bash
# Typecheck + full Effect/Vitest unit & integration suite
pnpm run check

# Build client SPA + run local Cloudflare Worker & D1 via workerd
pnpm run build:web
pnpm run dev

# Optional frontend hot-reload dev server (proxies /api -> localhost:1337)
pnpm run dev:web

# Run Playwright E2E tests against http://localhost:1337
pnpm run test:e2e
```

## Cloudflare Deployment

1. Connect your Cloudflare account to Alchemy once:

```bash
pnpm exec alchemy profile edit --add Cloudflare
```

2. Build the frontend and deploy the Worker, D1 database, migrations, and hourly Cron to production:

```bash
pnpm run deploy
```

> On the first `GET /api/models` hit against an empty production D1 database, the Worker automatically captures the initial baseline snapshot from OpenCode Go, and the hourly Cron (`0 * * * *`) records subsequent diffs.
> `alchemy dev` uses local disk state (`.alchemy/`), while `alchemy deploy` automatically provisions and uses Alchemy's encrypted `Cloudflare.state()` store.
