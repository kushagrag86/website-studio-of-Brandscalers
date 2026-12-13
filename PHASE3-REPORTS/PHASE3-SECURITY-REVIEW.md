# Phase 3 Security Review

## Controls Implemented & Verified

1. **Strict Customer Confidentiality Boundary (Three Independent Accounting Systems):**
   - `ai_usage_events`, `ai_cost_events`, `generation_stage_events`, and `generation_reconciliation_findings` have RLS enabled + forced, ZERO `anon`/`authenticated` table grants, and ZERO `anon`/`authenticated` RLS policies.
   - `generation_runs` restricts `authenticated` `SELECT` access via PostgreSQL column-level grants to non-sensitive status fields only.
   - `/api/generate`, `/api/edit`, `/api/plan`, `/api/credits`, and `/api/projects/[projectId]` responses sanitize `document.generation.model` to `'server-managed'` and omit model IDs (`gemini-3.8-flash`, `gemini-3.5-flash-lite`), token counts, pricing versions, USD expenditure, and raw stack errors.
   - Customer UI (`IntakeModal.tsx`, `page.tsx`) displays only approved customer credit charges (`250`, `2`, `0`).
2. **Server-Controlled Model Routing & Override Prevention:**
   - All stage-to-model routing resides in [`src/engine/generation/model-routing.ts`](file:///e:/website-builder-2.0/src/engine/generation/model-routing.ts) using server environment validation (`src/lib/env.ts`).
   - Unknown or non-Gemini model configurations throw safe `ModelConfigurationError` without leaking `GEMINI_API_KEY`.
   - Requests attempting to supply `model`, `provider`, `stageModels`, or spoofed `creditsCharged` are rejected with HTTP `400`.
3. **Authentication, Tenant Ownership, Optimistic Concurrency & Rate Limiting:**
   - Every generation/edit endpoint runs `authenticateRequest` -> `enforceUserRateLimit` (`ai_build`, `ai_edit`, `ai_plan`) -> `parseBoundedJson` (64KB limit, 413 on overflow) -> ownership & `expectedActiveRevisionId` check before invoking AI or reserving credits.
   - Cross-tenant `/api/generate` and `/api/edit` requests return uniform `404 PROJECT_NOT_FOUND` with zero existence disclosure.
4. **Input & Output URL/Action Safety:**
   - Generated props and AI edits pass `WebsiteDocumentSchema`, strict `.strict()` section schemas, AST security traversal, and completeness contact-truth checks before revision save.

## Automated Evidence

- Security suite: `3/3` files, `12/12` tests passed ([`phase3-security-tests.txt`](file:///e:/website-builder-2.0/PHASE3-REPORTS/evidence/security/phase3-security-tests.txt)).
- HTTP smoke check: unauthenticated `POST /api/generate`, `POST /api/edit`, `POST /api/plan`, and `GET /api/credits` all returned `401` ([`http-smoke.txt`](file:///e:/website-builder-2.0/PHASE3-REPORTS/evidence/smoke/http-smoke.txt)).
- Live Supabase Postgres RLS & immutable accounting integration: **PASSED (`6/6` tests passed)** against local PostgreSQL (`http://127.0.0.1:54321`) ([`live-supabase-integration.txt`](file:///e:/website-builder-2.0/PHASE3-REPORTS/evidence/database/live-supabase-integration.txt)).
