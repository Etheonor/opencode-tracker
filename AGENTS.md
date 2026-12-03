# Project Conventions — opencode-tracker (Effect v4 + Effect UI + Alchemy)

This codebase uses **Effect v4 (`4.2.x`)**, **Effect UI**, and **Alchemy (`2.0.0-beta.x`)** on **Cloudflare Workers + D1** with **Node 24 LTS**.

## Non-Negotiable Rules

1. **Strict Effect v4 Only (No v3 idioms)**
   - Import from `"effect"`, `"effect/testing"`, `"effect/http"`, `"effect/sql"`, `"effect/ui"`, `"effect/ui/html"`, `"effect/ui/kit"` (or `@effect/ui` if explicitly needed, preferring unified `"effect/ui/*"`).
   - Define services with `Context.Service<Self, Shape>()("opencode-tracker/...")`, **not** legacy `Effect.Service`.
   - Define domain/service errors with `Schema.TaggedError<Self>()("TagName", { ... })` — never throw raw `Error` or strings.
   - Use `Effect.gen(function*() { ... })` or `Effect.fn("name")(function*(...) { ... })` instead of `async`/`await`.
   - Use `DateTime` / `Clock` instead of `Date.now()` or `new Date()` so all time-dependent logic is testable with `TestClock`.
   - Use `Predicate` helpers (`Predicate.isObject`, `Predicate.isString`, etc.) rather than hand-rolled type guards.

2. **Schema-First Domain Modeling**
   - Parse and validate all external payloads (OpenCode JSON, D1 rows, API responses, UI state) using `Schema`.
   - Keep `tsconfig.json` flags `"strict": true`, `"exactOptionalPropertyTypes": true`, and `"noUncheckedIndexedAccess": true` enabled.

3. **Test-Driven Development (TDD)**
   - Write failing tests first with `@effect/vitest` (`it.effect`, `it.effect.prop`) and `TestClock` (`TestClock.setTime`, `TestClock.adjust`) in `src/**/*.test.ts`.
   - Write end-to-end tests in `e2e/**/*.spec.ts` using Playwright.
   - Never mock away the business logic; swap external I/O (`HttpClient`, D1 repository) via `Layer`.

4. **Effect UI (Elm Architecture)**
   - Components live in `Model` / `Message` / `events` Schemas with pure `init`, `update`, and `view`.
   - Side effects inside components use `Command.Service`, `Query.Service`, and `Subscription`.
   - Always check `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/` for exact v4 APIs before coding.
