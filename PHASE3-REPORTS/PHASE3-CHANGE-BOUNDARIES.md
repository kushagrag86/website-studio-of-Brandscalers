# PHASE 3 CHANGE BOUNDARIES

## 1. Strictly Locked / Protected Artifacts (DO NOT MODIFY)
- `supabase/migrations/202612070001_projects_and_revisions.sql` through `202612070005_audit_hardening.sql` (previously applied Phase 2 migrations; Phase 3 uses additive forward migration `202612120001_phase3_generation_accounting.sql` only)
- Approved customer credit constants (`250` AI build, `2` AI edit, `0` static fallback, `1,000` signup initial grant)
- Phase 2 authentication, cookie propagation, and authorization core (`src/lib/auth.ts`, `src/lib/supabase/server.ts`, `src/lib/supabase/middleware.ts`)
- Existing uncommitted benchmark files (`benchmark/*`, `scripts/run-benchmark.ts`, `tests/benchmark.test.ts`, `benchmark-results/*`, `AI-MODEL-BENCHMARK-IMPLEMENTATION-PLAN.md`, `BENCHMARK-EXECUTION-GUIDE.md`)
- `package.json` / `package-lock.json` (zero new dependencies unless genuinely blocked)

## 2. Authorized Additive & Production Phase 3 Boundaries
- **Server Env Validation (`src/lib/env.ts`):** Additive optional env configuration for stage/edit/repair models while preserving strict fail-closed server boundary.
- **Phase 3 Generation Engine (`src/engine/generation/*`):** Centralized stage routing, versioned output schemas, bounded retry/timeout policy, 5-stage orchestrator, completeness/SSR/QA gate, static fallback generator, state machine, plus thin compatibility adapter so Phase 1/2 unit tests continue passing cleanly.
- **Internal Usage/Cost Accounting & Reconciliation (`src/lib/accounting/*`):** Verified pricing catalog, System B `ai_usage_events`, System C `ai_cost_events`, and reconciliation checker cleanly separated from System A `credit_accounts`/`credit_transactions`.
- **Persistence & Additive DB Migration (`supabase/migrations/202612120001_phase3_generation_accounting.sql`, `src/lib/persistence/*`):** Generation run tracking, idempotency payload hash enforcement, and server-only telemetry storage with strict RLS/revokes + mirrored local-memory adapter for offline tests.
- **API Routes (`src/app/api/generate/route.ts`, `src/app/api/edit/route.ts`, `src/app/api/plan/route.ts`):** Authenticated, rate-limited, idempotent, credit-safe execution returning strictly customer-safe responses.
- **Minimal UI Alignment (`src/components/intake/IntakeModal.tsx`, `src/app/page.tsx`):** Remove outdated variable credit wording (`148-220`) and internal model name references (`with Gemini`), refreshing exact customer credit balance after generation.

## 3. Prohibited Operations
- Zero live Gemini API calls during Phase 3 implementation and verification without explicit approval.
- Zero `git commit`, `git push`, or deployment actions.
