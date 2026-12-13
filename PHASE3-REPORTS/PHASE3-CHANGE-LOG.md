# Phase 3 Change Log

**Baseline Commit:** `fda2079eea95ba5d4b45b17c1e49ff8293dd5ad5` (`main`)

## Modified Tracked Files

1. [`src/lib/env.ts`](file:///e:/website-builder-2.0/src/lib/env.ts) — Added optional server-side model override variables (`GEMINI_STAGE1_MODEL`, `GEMINI_STAGE2_MODEL`, `GEMINI_STAGE3_MODEL`, `GEMINI_STAGE4_MODEL`, `GEMINI_EDIT_MODEL`, `GEMINI_REPAIR_MODEL`) inside `ServerEnvSchema`.
2. [`src/lib/rate-limit.ts`](file:///e:/website-builder-2.0/src/lib/rate-limit.ts) — Added `ai_edit` rate-limit policy (`20` requests / `3600` seconds).
3. [`src/engine/schemas/site-plan.ts`](file:///e:/website-builder-2.0/src/engine/schemas/site-plan.ts) — Added backwards-compatible optional `id` field on `PlannedSectionSchema` for deterministic section ID enforcement.
4. [`src/app/api/generate/route.ts`](file:///e:/website-builder-2.0/src/app/api/generate/route.ts) — Upgraded from Phase 2 single-pass generation stub to full Phase 3 orchestrated build (`250` credits atomic reserve/commit/refund, optional `mode: 'static_fallback'` for `0` credits, idempotency keys, strictly customer-safe responses).
5. [`src/app/api/plan/route.ts`](file:///e:/website-builder-2.0/src/app/api/plan/route.ts) — Routed through centralized `stage3_site_planning` model assignment (`gemini-3.5-flash-lite`) and bounded retry policy without `FixtureProvider` silent fallback.
6. [`src/components/intake/IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx) — Removed variable-credit & Gemini model copy (`averages 148–220 credits`, `with Gemini`); sends client idempotency key and passes `creditsCharged` / `balance`.
7. [`src/app/page.tsx`](file:///e:/website-builder-2.0/src/app/page.tsx) — Updates visible customer credit balance and toast label cleanly after `/api/generate`.
8. [`tests/api-protection.test.ts`](file:///e:/website-builder-2.0/tests/api-protection.test.ts) — Injected deterministic offline transport (`setTestGeminiStageTransport`) so `/api/generate` tests never touch external Gemini APIs; verified exact `250` credit debit and transaction recording.
9. [`tests/rls-sql-audit.test.ts`](file:///e:/website-builder-2.0/tests/rls-sql-audit.test.ts) — Updated ordered migration assertion to cover `202612120001_phase3_generation_accounting.sql` while keeping strict verification of Phase 2 customer migrations and Phase 3 internal table lockdown.
10. [`tests/integration/supabase.local.spec.ts`](file:///e:/website-builder-2.0/tests/integration/supabase.local.spec.ts) — Added live PostgreSQL integration test verifying Phase 3 RLS isolation, column-level `generation_runs` grants, immutable triggers on `ai_usage_events`/`ai_cost_events`, and `250`/`2` credit roundtrips.

## New Files Added

- **Database Migration (Additive):**
  - [`supabase/migrations/202612120001_phase3_generation_accounting.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612120001_phase3_generation_accounting.sql)
- **System B & C Accounting & Store:**
  - [`src/lib/accounting/index.ts`](file:///e:/website-builder-2.0/src/lib/accounting/index.ts)
  - [`src/lib/accounting/types.ts`](file:///e:/website-builder-2.0/src/lib/accounting/types.ts)
  - [`src/lib/accounting/pricing.ts`](file:///e:/website-builder-2.0/src/lib/accounting/pricing.ts)
  - [`src/lib/accounting/usage-ledger.ts`](file:///e:/website-builder-2.0/src/lib/accounting/usage-ledger.ts)
  - [`src/lib/accounting/reconciliation.ts`](file:///e:/website-builder-2.0/src/lib/accounting/reconciliation.ts)
  - [`src/lib/persistence/generation-store.ts`](file:///e:/website-builder-2.0/src/lib/persistence/generation-store.ts)
- **Phase 3 Generation Engine:**
  - [`src/engine/generation/model-routing.ts`](file:///e:/website-builder-2.0/src/engine/generation/model-routing.ts)
  - [`src/engine/generation/schemas.ts`](file:///e:/website-builder-2.0/src/engine/generation/schemas.ts)
  - [`src/engine/generation/retry-policy.ts`](file:///e:/website-builder-2.0/src/engine/generation/retry-policy.ts)
  - [`src/engine/generation/completeness-gate.ts`](file:///e:/website-builder-2.0/src/engine/generation/completeness-gate.ts)
  - [`src/engine/generation/static-fallback.ts`](file:///e:/website-builder-2.0/src/engine/generation/static-fallback.ts)
  - [`src/engine/generation/phase3-pipeline.ts`](file:///e:/website-builder-2.0/src/engine/generation/phase3-pipeline.ts)
- **New API Endpoint:**
  - [`src/app/api/edit/route.ts`](file:///e:/website-builder-2.0/src/app/api/edit/route.ts)
- **Phase 3 Offline Test Suite:**
  - [`tests/phase3/mock-transport.ts`](file:///e:/website-builder-2.0/tests/phase3/mock-transport.ts)
  - [`tests/phase3/model-routing.test.ts`](file:///e:/website-builder-2.0/tests/phase3/model-routing.test.ts)
  - [`tests/phase3/generation-completeness.test.ts`](file:///e:/website-builder-2.0/tests/phase3/generation-completeness.test.ts)
  - [`tests/phase3/atomicity-and-credits.test.ts`](file:///e:/website-builder-2.0/tests/phase3/atomicity-and-credits.test.ts)
  - [`tests/phase3/accounting-and-reconciliation.test.ts`](file:///e:/website-builder-2.0/tests/phase3/accounting-and-reconciliation.test.ts)
  - [`tests/phase3/security-and-api.test.ts`](file:///e:/website-builder-2.0/tests/phase3/security-and-api.test.ts)
