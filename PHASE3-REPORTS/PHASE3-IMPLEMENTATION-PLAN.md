# PHASE 3 IMPLEMENTATION PLAN — WEBSITE STUDIO 2.0

**Baseline Branch:** `main` (`fda2079eea95ba5d4b45b17c1e49ff8293dd5ad5`)  
**Scope:** Production AI generation pipeline, website completeness & atomicity, static fallback, Phase 2 customer credit enforcement, independent AI usage & provider expenditure ledgers, reconciliation, API hardening (`/api/generate`, `/api/edit`, `/api/plan`), additive Supabase migrations, and comprehensive test & evidence reporting.

---

## 1. Current Implementation vs. Phase 3 Requirements (Root-Cause Gap Analysis)

| Subsystem | Current Repository State (Verified) | Missing / Defective Behavior | Root Cause | Affected Modules |
|---|---|---|---|---|
| **Model Routing (`1.2`, `1.3`)** | [`src/engine/generation/gemini-provider.ts`](file:///e:/website-builder-2.0/src/engine/generation/gemini-provider.ts) loops over `['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest']`, silently switches models on failure, and ignores `GEMINI_MODEL`. | No centralized stage-specific routing (`gemini-3.8-flash` for Stages 1–2, `gemini-3.5-flash-lite` for Stages 3–4, deterministic Stage 5, configurable Edit/Repair); no startup config validation version. | Initial vertical slice hardcoded fallback model array before model benchmarking completed. | `src/lib/env.ts`, `src/engine/generation/*` |
| **Generation Pipeline & Schemas (`3.1`–`3.3`)** | [`src/engine/generation/pipeline.ts`](file:///e:/website-builder-2.0/src/engine/generation/pipeline.ts) runs Plan -> Section loop with `Promise.race` 10s timeout (leaked timer), no `AbortController`, no structured `GenerationBrief`, no `responseJsonSchema`, and silent `FixtureProvider` substitution per section. | Partial AI sections blend silently with fixture sections (`KA-07`, `KA-08`); no explicit state machine; unvalidated props cast when repair fails; missing error classification taxonomy. | Prototype prioritized returning demo output over strict atomicity and schema completeness. | `src/engine/generation/pipeline.ts`, `src/engine/schemas/*` |
| **Completeness & Atomicity (`4.1`–`4.3`)** | [`src/app/api/generate/route.ts`](file:///e:/website-builder-2.0/src/app/api/generate/route.ts) creates project/revision directly without reservation, idempotency key, state machine, or SSR render gate. | No `generation_runs` lifecycle (`CREATED`..`SUCCEEDED`/`REFUNDED`); SSR `renderToString` + `runWebsiteQa()` Blocker gate not enforced server-side before saving AI build revisions. | Phase 2 deferred generation & billing wiring to Phase 3. | `src/app/api/generate/route.ts`, `src/lib/persistence/*` |
| **Static Fallback (`5`)** | Mixed into `pipeline.ts` section-by-section upon timeout or schema failure. | No independent, complete static template fallback guaranteeing zero AI usage, zero credits, zero blended sections, and zero fabricated claims. | `FixtureProvider` used as an inline patch for failed AI sections and injects fake reviews/phones. | `src/engine/generation/fixture-provider.ts` |
| **Customer Credits & Idempotency (`6`)** | Phase 2 RPCs (`reserve_credits`, `commit_credit_reservation`, `refund_credit_reservation`) & `LocalMemoryWorkspaceStore` exist cleanly for `250 / 2 / 0`. Meanwhile `UsageLedger` (`budget.ts`) calculates credits via `totalTokens / 75`, and `IntakeModal.tsx:624` still mentions `"averages 148–220 credits"`. | `/api/generate` and `POST /api/edit` (missing) do not invoke atomic credit reservation/commit/refund or request-payload idempotency yet. | Phase 2 explicitly left generation-credit integration to Phase 3. | `src/app/api/generate/route.ts`, `src/app/api/edit/route.ts`, `src/components/intake/IntakeModal.tsx` |
| **Three Accounting Systems & Privacy (`7`–`8`)** | Customer `credit_accounts` & `credit_transactions` exist (`0002`); `UsageLedger` mixes credits + fake USD (`$0.075/$0.30`) + capped tokens (`Math.min(300, ...)`). Zero durable DB tables exist for actual AI usage or provider cost or cross-ledger reconciliation. | Missing server-only `ai_usage_events`, `ai_cost_events`, `generation_reconciliation_findings`, verified official pricing catalog, and service-role RLS lockdown (`zero` customer read grants). | Initial slice lacked multi-ledger separation; Phase 2 only provisioned System A (`credit_*`). | `supabase/migrations/*`, `src/lib/accounting/*` |

---

## 2. Database & API Dependency Architecture

### Additive Migration (`supabase/migrations/202612120001_phase3_generation_accounting.sql`)
- Preserves existing migrations `202612070001` through `202612070005` intact.
- Adds tables:
  1. `public.generation_runs` (explicit 15-state lifecycle, `(user_id, idempotency_key)` uniqueness + `request_payload_hash`, references `projects`, `website_revisions`, `credit_transactions`; RLS allows authenticated users `SELECT` on **customer-safe status columns only** for their own `user_id`, while internal columns and all writes remain `service_role`-only).
  2. `public.generation_stage_events` (internal stage transitions; RLS + `REVOKE ALL` from `anon`/`authenticated`; `service_role` only).
  3. `public.ai_usage_events` (System B durable attempt-level token & failure ledger; unique `(logical_request_id, attempt_number)`; append-only immutability trigger; `service_role` only).
  4. `public.ai_cost_events` (System C durable USD expenditure ledger; unique `usage_event_id`; append-only immutability trigger; `service_role` only).
  5. `public.generation_reconciliation_findings` (cross-ledger audit anomalies; `service_role` only).
- Adds concurrency-safe state transition helper / atomic persistence support while calling existing Phase 2 RPCs (`create_website_revision`, `reserve_credits`, `commit_credit_reservation`, `refund_credit_reservation`).

### API Endpoints
- `POST /api/generate` — Auth, `ai_build` rate limit, `.strict()` validation (`profile`, `projectId?`, `projectName?`, `expectedActiveRevisionId?`, `idempotencyKey?`, `mode?: 'ai' | 'static_fallback'`, `allowStaticFallback?: boolean`), idempotency replay/conflict check, 250-credit reserve -> 5-stage AI build + completeness/SSR/QA gate -> persist revision -> commit credit (or refund & optionally run 0-credit static fallback) -> record usage/cost & reconciliation -> customer-safe response.
- `POST /api/edit` — Auth, `ai_edit` rate limit (`20/hr`), project + revision ownership verification, 2-credit reserve -> configurable edit model (`GEMINI_EDIT_MODEL`, default `gemini-3.5-flash-lite`) targeted section patch -> `updateWebsiteSection` + completeness/SSR/QA gate -> immutable revision save (`changeSource: 'ai_edit'`) -> commit `2` credits (or refund cleanly on failure) -> record System B/C telemetry & reconciliation.
- `POST /api/plan` — Auth, `ai_plan` rate limit, Stage 1–3 aligned planning with sanitized error handling & internal usage/cost recording (`0` customer credits charged for planning step, zero leaked telemetry).

---

## 3. Security Implications & Regression Risks

- **Security:** Internal AI usage, model IDs, token counts, pricing tables, USD costs, raw provider errors, and reconciliation logs must never reach customer API responses, client state, or RLS `SELECT` policies (`anon`/`authenticated`).
- **Regression Risks:** Updating `pipeline.ts` or `SitePlanSchema` must not break existing tests (`tests/schema.test.ts`, `tests/gemini.test.ts`, `tests/generation.test.ts`, `tests/budget.test.ts`). Existing Phase 2 `tests/api-protection.test.ts` previously timed out when `.env` contained a real `GEMINI_API_KEY`; Phase 3 fixes `api-protection.test.ts` by injecting/mocking deterministic AI responses offline while keeping production paths real.

---

## 4. Acceptance Criteria (Gates A–G)

Phase 3 reaches `PASS` only when ALL seven gates (`A` Generation correctness, `B` Credit integrity + local Supabase atomicity, `C` Usage accounting, `D` Provider expenditure, `E` Security & RLS, `F` Reliability & recovery, `G` Regression, TypeScript & production build) pass with recorded verification evidence.
