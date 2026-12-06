# Website Studio 2.0 — Phase 2 Implementation & Verification Report

**Project:** Website Studio 2.0 (`website-builder-2.0`)  
**Phase:** 2 of 8 — Authentication, Multi-Tenant Database & Persistent Project Storage  
**Repository:** `e:\website-builder-2.0`  

---

## A. Initial State

- **Git Branch & HEAD:** `main` at `87b145cc9c1fbe23b1d4191fc60492a6878deb24`.
- **Initial Git Status:** Clean Phase 1 baseline (12 modified Phase 1 files and Phase 1/audit untracked deliverables; zero unexplained user changes; `git diff --check` exited `0`).
- **Existing Supabase Configuration & Migrations:** None (`supabase/` directory, `supabase/config.toml`, and `supabase/migrations/` did not exist).
- **Existing Dependencies Added:** Installed `@supabase/ssr@^0.12.7` and `@supabase/supabase-js@^2.120.0` (`npm install @supabase/ssr @supabase/supabase-js`) without altering `next`, `react`, `react-dom`, or `zod`.
- **Phase 1 Prerequisites Verified:** [`src/lib/env.ts`](file:///e:/website-builder-2.0/src/lib/env.ts), [`src/lib/http.ts`](file:///e:/website-builder-2.0/src/lib/http.ts), and [`src/lib/url-safety.ts`](file:///e:/website-builder-2.0/src/lib/url-safety.ts) remain intact and enforced across API routes and schemas.
- **Local Supabase / Docker Status:** Local Supabase (`supabase` CLI `2.117.0` + Docker `29.8.0`) was subsequently started via `npx supabase start`, applying all 4 migrations (`0001`..`0004`) cleanly against `postgresql://postgres:postgres@127.0.0.1:54322/postgres` and exposing local API/Auth on `http://127.0.0.1:54321`.

---

## B. Architecture Implemented

### 1. Authentication Architecture
- **Cookie & SSR Clients:**
  - [`src/lib/supabase/cookie-options.ts`](file:///e:/website-builder-2.0/src/lib/supabase/cookie-options.ts): `@supabase/ssr@0.12.7`-compatible cookie options (`path: '/'`, `sameSite: 'lax'`, `secure: isProduction`, 7-day maxAge).
  - [`src/lib/supabase/server.ts`](file:///e:/website-builder-2.0/src/lib/supabase/server.ts): Request-scoped `createSupabaseServerClient()` supporting both HTTP Route Handler cookies and Next.js App Router `cookies()`.
  - [`src/lib/supabase/middleware.ts`](file:///e:/website-builder-2.0/src/lib/supabase/middleware.ts) & [`src/middleware.ts`](file:///e:/website-builder-2.0/src/middleware.ts): Refreshes Supabase SSR sessions on incoming requests and forwards `@supabase/ssr` CDN-safe `Cache-Control` / `Pragma` / `Expires` headers on cookie writes.
  - [`src/lib/supabase/admin.ts`](file:///e:/website-builder-2.0/src/lib/supabase/admin.ts): Strictly server-only `createSupabaseAdminClient()` using `SUPABASE_SERVICE_ROLE_KEY` exclusively for privileged server operations (credit RPCs & atomic rate-limit RPC). Never imported in client bundles.
  - [`src/lib/supabase/client.ts`](file:///e:/website-builder-2.0/src/lib/supabase/client.ts): Browser-safe Supabase client restricted to `NEXT_PUBLIC_*` config.
- **Verified Server Identity & Auth Flows:**
  - [`src/lib/auth.ts`](file:///e:/website-builder-2.0/src/lib/auth.ts): `requireAuthenticatedUser()` verifies sessions server-side via `supabase.auth.getUser()`, rejects unauthenticated/tampered/expired sessions with HTTP `401`, rejects unverified email accounts with HTTP `403`, never accepts client-supplied `userId` headers/fields, and isolates an offline `LocalMemoryAuthStore` strictly behind non-production authorization (`NODE_ENV === 'test'` or explicit `ALLOW_LOCAL_MEMORY_PERSISTENCE=true` in development, never in `NODE_ENV=production`).
  - Route handlers:
    - [`src/app/api/auth/signup/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/signup/route.ts)
    - [`src/app/api/auth/login/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/login/route.ts)
    - [`src/app/api/auth/logout/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/logout/route.ts)
    - [`src/app/api/auth/forgot-password/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/forgot-password/route.ts)
    - [`src/app/api/auth/reset-password/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/reset-password/route.ts)
    - [`src/app/api/auth/session/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/session/route.ts)
    - [`src/app/auth/callback/route.ts`](file:///e:/website-builder-2.0/src/app/auth/callback/route.ts) (PKCE `exchangeCodeForSession`, OTP `verifyOtp`, open-redirect `next` sanitization via `validateInternalTarget`)

### 2. Persistence Repository Abstraction
- [`src/lib/persistence/types.ts`](file:///e:/website-builder-2.0/src/lib/persistence/types.ts) & [`src/lib/persistence/repository.ts`](file:///e:/website-builder-2.0/src/lib/persistence/repository.ts): Typed `WorkspaceRepository` contract.
- [`src/lib/persistence/supabase-store.ts`](file:///e:/website-builder-2.0/src/lib/persistence/supabase-store.ts): User-scoped RLS queries (`projects`, `website_revisions`, `credit_accounts`, `credit_transactions`) + service-role privileged credit RPCs (`provision_initial_credits`, `reserve_credits`, `commit_credit_reservation`, `refund_credit_reservation`).
- [`src/lib/persistence/local-memory-store.ts`](file:///e:/website-builder-2.0/src/lib/persistence/local-memory-store.ts): Deterministic offline adapter mirroring ownership, immutability, optimistic revision conflicts, and atomic credit invariants for automated tests.
- [`src/lib/persistence/index.ts`](file:///e:/website-builder-2.0/src/lib/persistence/index.ts): Fails closed in `NODE_ENV=production` (`503 PERSISTENCE_UNAVAILABLE`) if Supabase is unavailable rather than falling back to memory.

### 3. Rate-Limiting Architecture
- [`src/lib/rate-limit.ts`](file:///e:/website-builder-2.0/src/lib/rate-limit.ts): Centralized policies (`ai_build: 5/3600s`, `ai_plan: 20/3600s`, `project_write: 60/60s`, `project_read: 120/60s`, `auth_ip: 20/900s`), trusted platform IP extraction (`x-vercel-forwarded-for`, `cf-connecting-ip`, `x-real-ip`), non-reversible HMAC-SHA256 IP hashing (`hashClientIp`), persistent Postgres RPC backend (`PostgresRateLimitStore`), HTTP `429` with `Retry-After` header, and production fail-closed behavior (`503 RATE_LIMIT_UNAVAILABLE`).

---

## C. Database and Security

### Ordered Migrations Created
1. [`supabase/config.toml`](file:///e:/website-builder-2.0/supabase/config.toml)
2. [`supabase/migrations/202612070001_projects_and_revisions.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070001_projects_and_revisions.sql)
   - Tables: `public.projects` (with unique `(id, user_id)` and deferrable FKs back to `website_revisions`), `public.website_revisions` (composite FK `(project_id, user_id)` enforcing same-owner constraint).
   - Triggers: `trg_projects_set_updated_at`, `trg_projects_prevent_owner_change`, `trg_website_revisions_immutable`.
   - RPC: `public.create_website_revision(...)` (`SECURITY DEFINER`, fixed `search_path = pg_catalog, public`, `FOR UPDATE` row locking, optimistic `p_expected_active_revision_id` check, monotonic `version_number`, preserves `published_revision_id` & `status`).
3. [`supabase/migrations/202612070002_credits_and_transactions.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070002_credits_and_transactions.sql)
   - Tables: `public.credit_accounts` (`balance >= 0`), `public.credit_transactions` (`uq_credit_transactions_user_idempotency`, `uq_credit_transactions_single_initial_grant`, `uq_credit_transactions_single_refund_per_tx`, `trg_credit_transactions_verify_project_owner`).
   - Provisioning trigger & RPCs (`SECURITY DEFINER`, `#variable_conflict use_column`, fixed `search_path`):
     - `public.provision_initial_credits(p_user_id)` + trigger `on_auth_user_created_provision_credits` on `auth.users`
     - `public.reserve_credits(p_user_id, p_project_id, p_operation_type, p_idempotency_key)`
     - `public.commit_credit_reservation(p_transaction_id, p_user_id)`
     - `public.refund_credit_reservation(p_transaction_id, p_user_id, p_idempotency_key)`
4. [`supabase/migrations/202612070003_rls_and_grants.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070003_rls_and_grants.sql)
   - `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on `projects`, `website_revisions`, `credit_accounts`, and `credit_transactions`.
   - Zero broad `USING (true)` policies; policies enforce `auth.uid() = user_id` (plus parent project ownership subquery on `website_revisions`).
   - Least-privilege column UPDATE grant on `projects` (`(name, slug, business_profile_json, updated_at)` only — blocking client updates to `user_id`, `status`, `active_draft_revision_id`, `published_revision_id`).
   - Revokes direct `INSERT/UPDATE/DELETE` on `website_revisions`, `credit_accounts`, and `credit_transactions` from `anon` and `authenticated`; revokes `EXECUTE` on credit/trigger functions from `PUBLIC, anon, authenticated`.
5. [`supabase/migrations/202612070004_rate_limits.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070004_rate_limits.sql)
   - Table: `public.rate_limit_buckets` with forced RLS and zero `anon`/`authenticated` access.
   - RPC: `public.consume_rate_limit(...)` (`SECURITY DEFINER`, fixed `search_path`, `FOR UPDATE` row lock, `service_role` only).

### Live Postgres RLS Test Status
- **Static SQL & privilege verification:** Passed in [`tests/rls-sql-audit.test.ts`](file:///e:/website-builder-2.0/tests/rls-sql-audit.test.ts) (4 tests).
- **Live Local Supabase PostgreSQL Verification:** Passed in [`tests/integration/supabase.local.spec.ts`](file:///e:/website-builder-2.0/tests/integration/supabase.local.spec.ts) (4/4 tests, `LIVE_SUPABASE_EXIT=0`) executed against live local Supabase (`http://127.0.0.1:54321`, migrations `0001`..`0004` applied):
  - Verified `on_auth_user_created_provision_credits` trigger automatically grants `1,000` `initial_grant` credits upon real Auth user creation and ignores duplicate/concurrent `provision_initial_credits` calls.
  - Verified `anon` queries against `projects`, `credit_accounts`, and `rate_limit_buckets` fail, and `authenticated` clients are blocked from executing `provision_initial_credits`, `reserve_credits`, `consume_rate_limit`, or mutating `credit_accounts`/`credit_transactions`.
  - Verified two-user isolation (`User A` vs `User B`) across `projects`, `website_revisions`, `create_website_revision` RPC, `credit_accounts`, `40001` optimistic revision conflicts, immutable `website_revisions` update rejection (even for `service_role`), `projects` owner-transfer & `published_revision_id` tamper blocks, and cascade project deletion with deferrable FKs.
  - Verified live PostgreSQL row-locked concurrency on `reserve_credits` (6 parallel 250-credit reservations on 1,000 balance -> strictly 4 succeed, 2 fail, balance `0`), `commit_credit_reservation`, `refund_credit_reservation` (double-refund and committed-tx refund rejected), and `consume_rate_limit` (10 parallel calls with limit 5 -> strictly 5 allowed, 5 denied).

---

## D. Credit Integrity

- **Initial 1,000-Credit Grant:** Guaranteed atomically via `on_auth_user_created_provision_credits` -> `provision_initial_credits(uuid)`, idempotency key `'initial_grant:' || user_id`, and partial unique index `uq_credit_transactions_single_initial_grant`.
- **Fixed Policy Enforced Inside Database RPCs & Store:** `ai_build = 250`, `ai_edit = 2`, `static_fallback = 0`. Arbitrary/negative reserve amounts are rejected.
- **Concurrency & Idempotency:** Tested concurrent 6 x 250 reservations against 1,000 balance (strictly 4 succeed, 2 fail `402 INSUFFICIENT_CREDITS`, balance `0`), duplicate idempotency replay without double debit, conflicting idempotency key rejection (`409`), double-commit idempotency, double-refund rejection (`409`), and rejection of refunds on already committed transactions.
- **No Premature AI Debit:** Verified in [`tests/api-protection.test.ts`](file:///e:/website-builder-2.0/tests/api-protection.test.ts) that `POST /api/generate` leaves the authenticated customer's balance at `1,000` in Phase 2.

---

## E. UI and API Changes

- **Auth Screens:** [`src/components/auth/AuthScreen.tsx`](file:///e:/website-builder-2.0/src/components/auth/AuthScreen.tsx) (Sign In, Create Account, Forgot Password) and [`src/app/reset-password/page.tsx`](file:///e:/website-builder-2.0/src/app/reset-password/page.tsx). No tokens stored in `localStorage` or React state.
- **Protected Routes & Project APIs:**
  - Protected [`src/app/api/plan/route.ts`](file:///e:/website-builder-2.0/src/app/api/plan/route.ts) (`requireAuthenticatedUser`, `ai_plan` rate limit, no Gemini invocation before auth).
  - Protected [`src/app/api/generate/route.ts`](file:///e:/website-builder-2.0/src/app/api/generate/route.ts) (`requireAuthenticatedUser`, `ai_build` rate limit, pre-generation cross-tenant `projectId` check, project/revision persistence, `model` redacted to `'server-managed'`, `ledger` omitted).
  - Created [`src/app/api/projects/route.ts`](file:///e:/website-builder-2.0/src/app/api/projects/route.ts) (`GET`, `POST`), [`src/app/api/projects/[projectId]/route.ts`](file:///e:/website-builder-2.0/src/app/api/projects/[projectId]/route.ts) (`GET`), [`src/app/api/projects/[projectId]/revisions/route.ts`](file:///e:/website-builder-2.0/src/app/api/projects/[projectId]/revisions/route.ts) (`POST`), and [`src/app/api/credits/route.ts`](file:///e:/website-builder-2.0/src/app/api/credits/route.ts) (`GET` safe customer balance + transaction list only).
- **Persistent Workspace Builder ([`src/app/page.tsx`](file:///e:/website-builder-2.0/src/app/page.tsx) & [`src/components/intake/IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx)):**
  - Unauthenticated visitors see the auth gate cleanly; new verified customers start with a clean empty workspace (never loading `clinicFixture` as their own project).
  - Returning users automatically load their active project & latest draft revision on refresh/login, can switch projects, create new projects, restore older revisions, and edit sections with serialized `750ms`-debounced revision saves displaying honest `Saving...` / `Saved to database` / `Save Failed · Retry` states.
  - Removed client-side internal telemetry strings (`Est. Provider Cost`, hardcoded Gemini model labels) from [`src/app/page.tsx`](file:///e:/website-builder-2.0/src/app/page.tsx).

---

## F. Changed Files

### Authentication
- `src/lib/supabase/cookie-options.ts` (added)
- `src/lib/supabase/server.ts` (added)
- `src/lib/supabase/admin.ts` (added)
- `src/lib/supabase/client.ts` (added)
- `src/lib/supabase/middleware.ts` (added)
- `src/middleware.ts` (added)
- `src/lib/auth.ts` (added)
- `src/app/auth/callback/route.ts` (added)
- `src/app/api/auth/signup/route.ts` (added)
- `src/app/api/auth/login/route.ts` (added)
- `src/app/api/auth/logout/route.ts` (added)
- `src/app/api/auth/forgot-password/route.ts` (added)
- `src/app/api/auth/reset-password/route.ts` (added)
- `src/app/api/auth/session/route.ts` (added)

### Database / Migrations
- `supabase/config.toml` (added)
- `supabase/migrations/202612070001_projects_and_revisions.sql` (added)
- `supabase/migrations/202612070002_credits_and_transactions.sql` (added)
- `supabase/migrations/202612070003_rls_and_grants.sql` (added)
- `supabase/migrations/202612070004_rate_limits.sql` (added)

### Persistence & Config
- `src/lib/persistence/types.ts` (added)
- `src/lib/persistence/repository.ts` (added)
- `src/lib/persistence/local-memory-store.ts` (added)
- `src/lib/persistence/supabase-store.ts` (added)
- `src/lib/persistence/index.ts` (added)
- `src/lib/env.ts` (modified)
- `src/lib/http.ts` (modified)
- `.env.example` (modified)
- `package.json`, `package-lock.json` (modified)

### Rate Limiting
- `src/lib/rate-limit.ts` (added)

### API Routes
- `src/app/api/plan/route.ts` (modified)
- `src/app/api/generate/route.ts` (modified)
- `src/app/api/projects/route.ts` (added)
- `src/app/api/projects/[projectId]/route.ts` (added)
- `src/app/api/projects/[projectId]/revisions/route.ts` (added)
- `src/app/api/credits/route.ts` (added)

### UI
- `src/components/auth/AuthScreen.tsx` (added)
- `src/app/reset-password/page.tsx` (added)
- `src/components/intake/IntakeModal.tsx` (modified)
- `src/app/page.tsx` (modified)

### Tests & Documentation
- `vitest.config.ts` (modified — prevents `.env` `NODE_ENV=development` from overriding Vitest `NODE_ENV=test` and allows opt-in `RUN_LOCAL_SUPABASE_TESTS=true` execution)
- `tests/env.test.ts` (modified)
- `tests/http.test.ts` (modified)
- `tests/smoke.js` (modified)
- `tests/auth.test.ts` (added)
- `tests/persistence-credits.test.ts` (added)
- `tests/rate-limit.test.ts` (added)
- `tests/api-protection.test.ts` (added)
- `tests/rls-sql-audit.test.ts` (added)
- `tests/integration/supabase.local.spec.ts` (added — opt-in live local Supabase RLS/RPC integration test)
- `PHASE-2-IMPLEMENTATION-AND-VERIFICATION-REPORT.md` (added)

---

## G. Test Evidence (Run After Final Code Edit)

### 1. TypeScript, Focused Phase 2 Tests & Full Vitest Suite (`npx tsc --noEmit`, `npx vitest run ...`, `npm test`)

```text
 RUN  v3.2.7 E:/website-builder-2.0

 ✓ tests/rls-sql-audit.test.ts (4 tests) 13ms
 ✓ tests/env.test.ts (9 tests) 40ms
 ✓ tests/rate-limit.test.ts (4 tests) 36ms
 ✓ tests/persistence-credits.test.ts (5 tests) 216ms
 ✓ tests/http.test.ts (9 tests) 143ms
 ✓ tests/auth.test.ts (5 tests) 1027ms
   ✓ Phase 2: Authentication, Verification & Session Security > never trusts client-supplied userId headers or parameters and completes password recovery safely  415ms
 ✓ tests/api-protection.test.ts (4 tests) 891ms

 Test Files  7 passed (7)
      Tests  40 passed (40)
   Start at  02:04:05
   Duration  3.09s (transform 1.41s, setup 0ms, collect 5.45s, tests 2.37s, environment 3ms, prepare 2.66s)


> website-builder-2.0@0.1.0 test
> vitest run


 RUN  v3.2.7 E:/website-builder-2.0

 ✓ tests/editor.test.ts (3 tests) 61ms
 ✓ tests/qa.test.ts (4 tests) 94ms
 ✓ tests/publish.test.ts (2 tests) 63ms
 ✓ tests/gemini.test.ts (4 tests) 32ms
 ✓ tests/generation.test.ts (3 tests) 116ms
 ✓ tests/persistence-credits.test.ts (5 tests) 308ms
 ✓ tests/http.test.ts (9 tests) 218ms
 ✓ tests/env.test.ts (9 tests) 44ms
 ✓ tests/renderer.test.ts (5 tests) 302ms
 ✓ tests/adaptive-questions.test.ts (4 tests) 27ms
 ✓ tests/url-safety.test.ts (9 tests) 32ms
 ✓ tests/inference.test.ts (7 tests) 30ms
 ✓ tests/rate-limit.test.ts (4 tests) 46ms
 ✓ tests/schema.test.ts (18 tests) 794ms
   ✓ Suite 1: Static & Schema Integrity > validates all 12 registered components with valid props and rejects unknown properties on every component  352ms
 ✓ tests/budget.test.ts (3 tests) 13ms
 ✓ tests/rls-sql-audit.test.ts (4 tests) 13ms
 ✓ tests/auth.test.ts (5 tests) 1337ms
   ✓ Phase 2: Authentication, Verification & Session Security > prevents unverified email accounts from signing in or entering workspace  422ms
   ✓ Phase 2: Authentication, Verification & Session Security > invalidates session cookie on logout and enforces generic anti-enumeration messages  321ms
   ✓ Phase 2: Authentication, Verification & Session Security > never trusts client-supplied userId headers or parameters and completes password recovery safely  445ms
 ✓ tests/api-protection.test.ts (4 tests) 1208ms
   ✓ Phase 2: API Route Protection, Cross-Tenant Isolation & Persistence Integration > persists /api/generate results without debiting credits yet and redacts internal ledger/model metadata  395ms

 Test Files  18 passed (18)
      Tests  102 passed (102)
   Start at  02:04:10
   Duration  3.95s (transform 3.96s, setup 0ms, collect 12.78s, tests 4.74s, environment 10ms, prepare 6.18s)

TSC_EXIT=0 FOCUSED_EXIT=0 ALL_EXIT=0
```

### 2. Production Build & Live HTTP Smoke Test (`npm run build`, `next start -p 3000`, `node tests/smoke.js`)

```text
> website-builder-2.0@0.1.0 build
> next build

   ▲ Next.js 15.5.28
   - Environments: .env

   Creating an optimized production build ...
 ✓ Compiled successfully in 11.3s
   Linting and checking validity of types ...
   Collecting page data ...
   Generating static pages (0/16) ...
   Generating static pages (4/16) 
   Generating static pages (8/16) 
   Generating static pages (12/16) 
 ✓ Generating static pages (16/16)
   Finalizing page optimization ...
   Collecting build traces ...

Route (app)                                 Size  First Load JS
┌ ○ /                                    51.5 kB         154 kB
├ ○ /_not-found                            994 B         104 kB
├ ƒ /api/auth/forgot-password              152 B         103 kB
├ ƒ /api/auth/login                        152 B         103 kB
├ ƒ /api/auth/logout                       152 B         103 kB
├ ƒ /api/auth/reset-password               152 B         103 kB
├ ƒ /api/auth/session                      152 B         103 kB
├ ƒ /api/auth/signup                       152 B         103 kB
├ ƒ /api/credits                           152 B         103 kB
├ ƒ /api/generate                          152 B         103 kB
├ ƒ /api/plan                              152 B         103 kB
├ ƒ /api/projects                          152 B         103 kB
├ ƒ /api/projects/[projectId]              152 B         103 kB
├ ƒ /api/projects/[projectId]/revisions    152 B         103 kB
├ ƒ /auth/callback                         152 B         103 kB
└ ○ /reset-password                      1.47 kB         104 kB
+ First Load JS shared by all             103 kB
  ├ chunks/493-07510acc0d2af281.js       46.6 kB
  ├ chunks/4bd1b696-c023c6e3521b1417.js  54.2 kB
  └ other shared chunks (total)          1.97 kB


ƒ Middleware                              110 kB

○  (Static)   prerendered as static content
ƒ  (Dynamic)  server-rendered on demand

BUILD_EXIT=0
   ▲ Next.js 15.5.28
   - Local:        http://localhost:3000
   - Network:      http://192.168.29.68:3000

 ✓ Starting...
 ✓ Ready in 840ms
=== STARTING PHASE 2 HTTP SMOKE TESTS ===

Test 1: GET / (Application Entry & Auth Gate)
Status: 200
✓ GET / returned 200 with Website Studio 2.0 shell.

Test 2: Unauthenticated POST /api/plan -> 401
Status: 401
✓ Unauthenticated POST /api/plan rejected with HTTP 401.

Test 3: Unauthenticated POST /api/generate -> 401
Status: 401
✓ Unauthenticated POST /api/generate rejected with HTTP 401.

Test 4: Unauthenticated GET /api/projects -> 401
Status: 401
✓ Unauthenticated GET /api/projects rejected with HTTP 401.

Test 5: Unauthenticated GET /api/credits -> 401
Status: 401
✓ Unauthenticated GET /api/credits rejected with HTTP 401.

=== ALL PHASE 2 HTTP SMOKE TESTS PASSED! ===
SMOKE_EXIT=0
```

### 3. Live Local Supabase Migration & RLS Integration Run (`npx supabase start`, `RUN_LOCAL_SUPABASE_TESTS=true`)

Migrations applied cleanly during `npx supabase start`:
```text
Applying migration 202612070001_projects_and_revisions.sql...
Applying migration 202612070002_credits_and_transactions.sql...
Applying migration 202612070003_rls_and_grants.sql...
Applying migration 202612070004_rate_limits.sql...
```

Live integration output (`npx vitest run tests/integration/supabase.local.spec.ts` with `RUN_LOCAL_SUPABASE_TESTS=true`):
```text
 RUN  v3.2.7 E:/website-builder-2.0

 ✓ tests/integration/supabase.local.spec.ts (4 tests) 2636ms
   ✓ Phase 2 Live Local Supabase PostgreSQL: RLS, Triggers, Immutability, Credit Atomicity & Rate Limits > provisioned exactly 1,000 initial_grant credits on signup and ignores duplicate trigger/RPC calls  365ms
   ✓ Phase 2 Live Local Supabase PostgreSQL: RLS, Triggers, Immutability, Credit Atomicity & Rate Limits > enforces strict two-user RLS isolation, immutable revisions, and ownership protection  310ms

 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  02:22:20
   Duration  3.63s (transform 93ms, setup 0ms, collect 212ms, tests 2.64s, environment 0ms, prepare 226ms)

LIVE_SUPABASE_EXIT=0
```

### 4. Post-Update Re-Verification (`npx tsc --noEmit` & `npm test`), Client Bundle & Git Hygiene Checks

```text
 ✓ 18 offline test files passed (102 tests), Duration 5.44s
TSC_EXIT=0 NPM_TEST_EXIT=0
```

- Client bundle grep across `src/components`, `src/app/page.tsx`, `src/app/reset-password/page.tsx`, and `src/lib/supabase/client.ts` for `SUPABASE_SERVICE_ROLE_KEY|supabase/admin|lib/env|lib/auth|lib/rate-limit|lib/persistence|localStorage`: **0 matches**.
- `git diff --check`: `DIFF_CHECK_EXIT=0`.
- `git ls-files ".env*"`: `.env.example` only.
- Live integration spec `tests/integration/gemini.live.spec.ts` remains opt-in (`RUN_LIVE_GEMINI_TESTS=true`) and was not run (zero paid API calls).

---

## H. Security Review

Independent review confirmed:

1. **Multi-tenant isolation:** Every route derives `user.id` exclusively from `requireAuthenticatedUser(req)`; cross-tenant project IDs return identical `404 PROJECT_NOT_FOUND` responses to non-existent UUIDs; `.strict()` Zod body schemas reject spoofed `userId`, `status`, or `publishedRevisionId` fields (`400`).
2. **RLS & SQL privilege hygiene:** All 5 tables enable and force RLS, use zero `USING (true)` policies, pin `set search_path = pg_catalog, public` on every `SECURITY DEFINER` and trigger function, restrict `projects` client `UPDATE` grants via column list, and revoke direct `authenticated`/`anon` write privileges on `website_revisions`, `credit_accounts`, `credit_transactions`, `rate_limit_buckets`, and all privileged RPCs.
3. **Production fail-closed enforcement:** Memory persistence, test auth overrides, and memory rate limiting are explicitly blocked whenever `NODE_ENV === 'production'`; missing Supabase/rate-limit config returns `503`/`401` rather than falling back to memory or becoming unlimited.
4. **Honest save states & zero telemetry leaks:** `BuilderPage` transitions to `'saved'` only after confirmed HTTP `201` revision persistence, exposes conflicts/errors with retry controls, and redacts Gemini model IDs (`'server-managed'`) and internal ledgers from customer responses and UI.

---

## I. Deferred Work

- **Note on local development `.env`:** Local Supabase URL and demo anon/service-role keys are available from `npx supabase status` (`http://127.0.0.1:54321`) when running the Next.js UI locally against Supabase Auth & Postgres; `.env` remains intentionally unmodified and untracked in Git.
- Phase 3: Connect atomic credit reservation/commit/refund to AI builds (`250`), AI edits (`2`), static fallback (`0`), internal-only AI usage/USD expenditure telemetry tables, and `pipeline.ts` full `SectionSchema` / `rawProps` fallback (`KA-09`).
- Phases 4–8: Customer asset uploads (`customer-assets` bucket), domain-specific components, enquiry form persistence/Resend delivery, website publishing (`/sites/[slug]`) + custom domains.

---

## J. Final Assessment

**`PASS — Phase 2 complete`**

All Phase 2 authentication, database migrations, RLS/RPC security definitions, repository/rate-limit abstractions, protected routes, persistent builder integration, TypeScript compilation, 18 offline Vitest suites (102 tests), live local Supabase two-user PostgreSQL RLS/trigger/concurrency integration suite (`tests/integration/supabase.local.spec.ts`, 4 tests), production build (`npm run build`), and HTTP smoke tests (`node tests/smoke.js`) passed cleanly.
