# Website Studio 2.0 — Phase 2 Security Audit and Remediation Report

**Repository:** `e:\website-builder-2.0` (`https://github.com/kushagrag86/website-studio-of-Brandscalers.git`)  
**Audited Branch & Baseline Commit:** `main` @ `9210fae6abec383d5ff07eb1d5ad834e7081e145`  
**Phase Audited:** Phase 2 of 8 — Authentication, Multi-Tenant Database & Persistent Project Storage  
**Final Verdict:** **CONDITIONAL PASS**  
*(Implementation, security controls, cross-realm error preservation, cookie error-path propagation, expired-session UI handling, TypeScript, focused security tests `43/43`, full offline suite `105/105`, Next.js production build, live HTTP smoke tests, and real Headless Chrome 158 E2E browser lifecycle checks all passed after the final code edit. Live local Supabase PostgreSQL integration re-verification and browser-level Supabase GoTrue JWT access-token refresh remain blocked because Docker Desktop cannot start its GUI/WSL2 engine inside this non-interactive Windows session `SessionId 7`.)*

---

## 1. Repository Branch, Baseline Commit & Audited Scope

- **Branch:** `main`
- **HEAD Commit:** `9210fae6abec383d5ff07eb1d5ad834e7081e145` (*"Verify Phase 2 against live local Supabase RLS and update verification report"*)
- **Subsystems Inspected:**
  - Auth, Session & Cookie Lifecycle: [`src/lib/auth.ts`](file:///e:/website-builder-2.0/src/lib/auth.ts), [`src/lib/http.ts`](file:///e:/website-builder-2.0/src/lib/http.ts), [`src/lib/supabase/server.ts`](file:///e:/website-builder-2.0/src/lib/supabase/server.ts), [`src/lib/supabase/middleware.ts`](file:///e:/website-builder-2.0/src/lib/supabase/middleware.ts), [`src/lib/supabase/cookie-options.ts`](file:///e:/website-builder-2.0/src/lib/supabase/cookie-options.ts), [`src/lib/supabase/client.ts`](file:///e:/website-builder-2.0/src/lib/supabase/client.ts), [`src/lib/supabase/admin.ts`](file:///e:/website-builder-2.0/src/lib/supabase/admin.ts), [`src/middleware.ts`](file:///e:/website-builder-2.0/src/middleware.ts), [`src/app/auth/callback/route.ts`](file:///e:/website-builder-2.0/src/app/auth/callback/route.ts), and all `src/app/api/auth/*` handlers
  - Browser Auth Callers & Session UI: [`src/app/page.tsx`](file:///e:/website-builder-2.0/src/app/page.tsx), [`src/components/auth/AuthScreen.tsx`](file:///e:/website-builder-2.0/src/components/auth/AuthScreen.tsx), [`src/components/intake/IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx), [`src/app/reset-password/page.tsx`](file:///e:/website-builder-2.0/src/app/reset-password/page.tsx)
  - Persistence & Multi-Tenancy: [`src/lib/persistence/index.ts`](file:///e:/website-builder-2.0/src/lib/persistence/index.ts), [`src/lib/persistence/repository.ts`](file:///e:/website-builder-2.0/src/lib/persistence/repository.ts), [`src/lib/persistence/supabase-store.ts`](file:///e:/website-builder-2.0/src/lib/persistence/supabase-store.ts), [`src/lib/persistence/local-memory-store.ts`](file:///e:/website-builder-2.0/src/lib/persistence/local-memory-store.ts), [`src/lib/persistence/types.ts`](file:///e:/website-builder-2.0/src/lib/persistence/types.ts), and all protected API routes (`/api/plan`, `/api/generate`, `/api/projects`, `/api/projects/[projectId]`, `/api/projects/[projectId]/revisions`, `/api/credits`)
  - Database Schema & RLS: [`supabase/config.toml`](file:///e:/website-builder-2.0/supabase/config.toml), migrations `202612070001`–`202612070004`, and forward migration [`supabase/migrations/202612070005_audit_hardening.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070005_audit_hardening.sql)
  - Rate Limiting & Env Validation: [`src/lib/rate-limit.ts`](file:///e:/website-builder-2.0/src/lib/rate-limit.ts), [`src/lib/env.ts`](file:///e:/website-builder-2.0/src/lib/env.ts)

---

## 2. Baseline Verification Results (Commit `9210fae`)

| Check | Command | Exit Code | Result |
|---|---|---:|---|
| TypeScript | `npx tsc --noEmit` | `0` | Passed cleanly |
| Complete Offline Suite | `npm test` (`vitest run`) | `0` | `18` files, `102` tests passed |
| Production Build | `npm run build` (`next build`) | `0` | Compiled & built cleanly |
| Local Supabase Migrations | `npx --no-install supabase migration list --local` | `0` | `202612070001`–`202612070004` matched local & remote |
| Baseline Live Supabase Suite | `RUN_LOCAL_SUPABASE_TESTS=true npx vitest run tests/integration/supabase.local.spec.ts` | `0` | `4/4` SQL/RPC tests passed |
| **Added Live Route Handler Reproduction** | Same suite + real Next.js Route Handler integration flow against live local Supabase | **`1`** | **Confirmed P0 defect:** `POST /api/auth/login` failed with HTTP `503 CREDIT_SERVICE_UNAVAILABLE` (`Unable to retrieve credit balance.`) |

---

## 3. Confirmed Findings & Root-Cause Remediations

| ID | Severity | Finding | Root Cause & Evidence | Remediation & Files |
|---|---|---|---|---|
| **AUD-P2-01** | **P0** | Real Supabase SSR login (`POST /api/auth/login`) and callback failed (`503`) / dropped cookies | Static cookie snapshot in `createCookieTargetForResponse` hid newly minted session cookies within the same request; protected routes dropped refreshed SSR cookies. | Implemented live mutable `RequestCookieContext` (`createRequestCookieContext`, `authenticateRequest`) in [`src/lib/auth.ts`](file:///e:/website-builder-2.0/src/lib/auth.ts) across all 13 route handlers and removed dead cookie-target helpers. |
| **AUD-P2-02** | **P1** | Pre-existing sessions remained active after password reset / non-global logout | Local reset did not revoke prior `sessions`; Supabase reset did not call `signOut({ scope: 'others' })`; logout omitted `scope: 'global'`. | Added `revokeSessionsForUser()` + rotated cookie in [`src/lib/auth.ts`](file:///e:/website-builder-2.0/src/lib/auth.ts), `signOut({ scope: 'others' })` in [`src/app/api/auth/reset-password/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/reset-password/route.ts), and `signOut({ scope: 'global' })` in [`src/app/api/auth/logout/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/logout/route.ts). |
| **AUD-P2-03** | **P1** | Unverified email account enumeration oracle on `POST /api/auth/login` | Branching on `'email not confirmed'` in `!data.user` errors leaked unverified status on wrong credentials. | Returned uniform `401 INVALID_CREDENTIALS` whenever `error \|\| !data.user` in [`src/app/api/auth/login/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/login/route.ts). |
| **AUD-P2-04** | **P1** | Spoofable forwarded-IP headers bypass IP rate limits outside Vercel; unbounded `rate_limit_buckets` growth | `extractTrustedClientIp` trusted `x-vercel-forwarded-for`, `cf-connecting-ip`, and `x-real-ip` unconditionally; `rate_limit_buckets` lacked expiry deletion. | Restricted `extractTrustedClientIp()` in [`src/lib/rate-limit.ts`](file:///e:/website-builder-2.0/src/lib/rate-limit.ts) to `VERCEL === '1'` or explicit `TRUSTED_PROXY_IP_HEADER` ([`src/lib/env.ts`](file:///e:/website-builder-2.0/src/lib/env.ts)); added `expires_at` + bounded cleanup in [`202612070005_audit_hardening.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070005_audit_hardening.sql) & `LocalMemoryRateLimitStore`. |
| **AUD-P2-05** | **P2** | `httpOnly` not explicitly enforced in shared cookie defaults; partial production Supabase config allowed | `getAuthCookieOptions()` omitted `httpOnly: true`; `ServerEnvSchema` didn't require `SUPABASE_SERVICE_ROLE_KEY` when `ENABLE_SUPABASE` was omitted alongside URL/Anon key. | Set `httpOnly: overrides.httpOnly ?? true` in [`src/lib/supabase/cookie-options.ts`](file:///e:/website-builder-2.0/src/lib/supabase/cookie-options.ts) and required `SUPABASE_SERVICE_ROLE_KEY` in `NODE_ENV=production` whenever any Supabase var exists in [`src/lib/env.ts`](file:///e:/website-builder-2.0/src/lib/env.ts). |
| **AUD-P2-06** | **P2** | Opposite lock order in `commit_credit_reservation`, partial-index conflict fragility in `provision_initial_credits`, and implicit role check in `create_website_revision` | `commit_credit_reservation` locked `credit_transactions` before `credit_accounts`; `provision_initial_credits` only matched one conflict target; `create_website_revision` lacked `v_caller_role = 'service_role'` guard on NULL `auth.uid()`. | Shipped forward migration [`supabase/migrations/202612070005_audit_hardening.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070005_audit_hardening.sql) without altering `0001`–`0004`. |
| **AUD-P2-07** | **P1** | Refreshed/rotated cookies dropped on error responses (`400`, `402`, `404`, `409`, `429`, `500`, `503`) and callback failures; stale workspace UI on mid-session `401` | Handlers initialized `cookieContext` inside `try` and returned `apiError()` / `OverBudgetError` without `cookieContext.applyToResponse()`. Client fetch handlers didn't clear workspace state on `401`. | Added centralized `cookieContext` support in [`apiError()`](file:///e:/website-builder-2.0/src/lib/http.ts), pre-`try` `cookieContext` across all 13 routes & `/auth/callback`, `handleSessionExpired` on `401` across [`src/app/page.tsx`](file:///e:/website-builder-2.0/src/app/page.tsx) & [`src/components/intake/IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx), and clear `401` expiry message in [`src/app/reset-password/page.tsx`](file:///e:/website-builder-2.0/src/app/reset-password/page.tsx). |
| **AUD-P2-08** | **P1** | **Discovered during live Chrome E2E test:** `UnauthorizedError` returned HTTP `500` in `next dev`, and local-dev in-memory singletons did not share state across App Router route bundles | Cross-chunk module compilation broke `err instanceof HttpRequestError` inside `apiError()` (causing `GET /api/projects` unauthenticated calls to return `500` instead of `401` during `next dev`), and module-level local-memory singletons created separate store instances per compiled route (`/api/auth/signup` vs `/auth/callback`). | Added `Symbol.for('website_studio.HttpRequestError')` + `isHttpRequestError(err)` + `Object.setPrototypeOf(this, new.target.prototype)` in [`src/lib/http.ts`](file:///e:/website-builder-2.0/src/lib/http.ts), and backed non-production local-memory singletons via `globalThis` in [`src/lib/auth.ts`](file:///e:/website-builder-2.0/src/lib/auth.ts), [`src/lib/persistence/index.ts`](file:///e:/website-builder-2.0/src/lib/persistence/index.ts), and [`src/lib/rate-limit.ts`](file:///e:/website-builder-2.0/src/lib/rate-limit.ts) (never enabled in `NODE_ENV=production`). |

---

## 4. Real Browser Authentication Lifecycle Evidence (`Task 1`)

### Blocker Resolution
- The `chrome-devtools` MCP server timed out (`context deadline exceeded after 1m0s`) awaiting manual `"Allow remote debugging?"` approval on the user's running desktop Chrome profile.
- Without modifying or bypassing the user's Chrome profile, verified real **`HeadlessChrome/158.0.8127.108` (`Chrome/158.0.8127.108`)** using an isolated clean temporary `--user-data-dir` and native Node `WebSocket` CDP client (`run-browser-e2e.mjs`) against `next dev -p 3000` (`ALLOW_LOCAL_MEMORY_PERSISTENCE=true` set solely in the child dev process environment).

### Executed Browser Lifecycle Results (`BROWSER_E2E_EXIT=0`)
- **Step 1 — Unauthenticated Auth Gate:** `GET /` (`200`) -> `/api/auth/session` (`200`, `authenticated: false`) -> `AuthScreen` rendered cleanly.
- **Step 2 — Signup & Verification Callback:** `POST /api/auth/signup` (`200`) -> clicked rendered verification callback `/auth/callback?local_token=...&purpose=verify` (`307` -> `/`) -> authenticated workspace loaded for user with `1,000 credits`.
- **Step 3 — `HttpOnly` Cookie Verification:** Chrome DevTools `Network.getAllCookies` confirmed `ws_local_session` stored with `httpOnly=true, sameSite=Lax`, and page `Runtime.evaluate('document.cookie')` confirmed it is completely invisible to browser JS.
- **Step 4 — Authenticated Project Creation, Build & Navigation:** `POST /api/projects` (`201`) -> `POST /api/generate` (`200`, `Saved to database`) -> navigated rendered pages (`/about`).
- **Step 5 — Full Page Reload & Persistence:** `Page.reload({ ignoreCache: true })` -> `GET /` (`200`), `GET /api/auth/session` (`200`), `GET /api/projects` (`200`), `GET /api/credits` (`200`), `GET /api/projects/[id]` (`200`) preserved session, `1,000 credits`, and project draft `v1`.
- **Step 6 — Logout & Invalidation Across Reload:** Clicked `Sign Out` -> `POST /api/auth/logout` (`200`) -> full `Page.reload()` remained on `AuthScreen` -> `Network.getAllCookies` confirmed cookie cleared -> browser `fetch('/api/projects')` returned HTTP `401`.
- **Step 7 — Password Reset & Recovery:** `POST /api/auth/forgot-password` (`200`) -> `/auth/callback?...&purpose=recovery&next=/reset-password` (`307` -> `/reset-password` `200`) -> `POST /api/auth/reset-password` (`200`) redirected back to `/` authenticated -> signed out -> old password `POST /api/auth/login` rejected (`401`) -> new password `POST /api/auth/login` succeeded (`200`).
- **Step 8 — Mid-Session Expired-Session Handling:** After revoking session via `POST /api/auth/logout` (`200`) without updating React state, triggering `+ Create Project` hit `POST /api/projects` (`401`) and UI cleanly cleared workspace state and rendered `AuthScreen` with `"Your session has expired or was signed out. Please sign in again."`.

### Remaining Browser Limitation
- Because Docker Desktop / local GoTrue was offline in this session, browser execution used `ALLOW_LOCAL_MEMORY_PERSISTENCE=true` (`ws_local_session` `HttpOnly` cookie) rather than live GoTrue Supabase JWT cookies (`sb-...-auth-token`), so live browser-side **Supabase GoTrue access-token refresh rotation** remains unexecuted in Chrome until Docker Desktop is started.

---

## 5. Live Local Supabase Status (`Task 2`)

- **Blocker Observed (`SUPA_STATUS_EXIT=1` / `DOCKER_EXIT=1`):**
  - `npx --no-install supabase status -o json` failed with: `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine`.
  - Launching `Docker Desktop.exe` from this non-interactive agent terminal (`SessionId 7`) failed per `$env:LOCALAPPDATA\Docker\log\host\electron-2026-12-11.log` (`createWindowManager.main.js:134`) and `monitor.log` (`com.docker.backend.exe services: exit status 2`), and `wsl -l -v` showed `docker-desktop Stopped`.
- **Honest Verification Status:** Earlier in the audit session (when Docker Desktop had been started interactively prior to reboot), migration `202612070005_audit_hardening.sql` applied cleanly and `tests/integration/supabase.local.spec.ts` passed `5/5`. Because later changes were made to route handlers, [`src/lib/http.ts`](file:///e:/website-builder-2.0/src/lib/http.ts), [`src/lib/auth.ts`](file:///e:/website-builder-2.0/src/lib/auth.ts), [`src/lib/persistence/index.ts`](file:///e:/website-builder-2.0/src/lib/persistence/index.ts), and [`src/lib/rate-limit.ts`](file:///e:/website-builder-2.0/src/lib/rate-limit.ts), the earlier `5/5` run does **not** count as final evidence for the latest code; [`tests/integration/supabase.local.spec.ts`](file:///e:/website-builder-2.0/tests/integration/supabase.local.spec.ts) must be re-executed once Docker Desktop is started from the user's interactive Windows session.

---

## 6. Post-Final-Edit Verification Results

| Check | Exact Command | Exit Code | Result |
|---|---|---:|---|
| TypeScript | `npx tsc --noEmit` | `0` | Passed (`TSC_EXIT=0`) |
| Focused Security Suites | `npx vitest run tests/auth.test.ts tests/api-protection.test.ts tests/http.test.ts tests/env.test.ts tests/rate-limit.test.ts tests/rls-sql-audit.test.ts tests/persistence-credits.test.ts` | `0` | `7` files, `43` tests passed (`FOCUSED_EXIT=0`) |
| Full Offline Suite | `npm test` (`vitest run`) | `0` | `18` files, `105` tests passed (`NPM_TEST_EXIT=0`) |
| Production Build | `npm run build` (`next build`) | `0` | Clean Next.js 15.5.28 build across 16 routes + Middleware (`BUILD_EXIT=0`) |
| HTTP Smoke Suite | `next start -p 3000` + `node tests/smoke.js` | `0` | `GET /` -> `200`; unauthenticated `/api/plan`, `/api/generate`, `/api/projects`, `/api/credits` -> `401` (`SMOKE_EXIT=0`) |
| Headless Chrome Browser E2E | `Chrome/158.0.8127.108` CDP (`run-browser-e2e.mjs`) vs `next dev -p 3000` | `0` | All 8 authentication & persistence lifecycle steps passed (`BROWSER_E2E_EXIT=0`) |
| Live Local Supabase Status | `npx --no-install supabase status -o json` | **`1`** | **Blocked:** Docker Desktop engine offline (`dockerDesktopLinuxEngine` unavailable) |
| Git Hygiene & Secret Scan | `git diff --check`, `git ls-files ".env*"`, regex scan | `0` | Clean diff (`DIFF_CHECK_EXIT=0`); only `.env.example` tracked; only synthetic redaction test fixture string in `tests/api-protection.test.ts:337` |

---

## 7. Complete List of Modified & Created Files

### Created
- [`supabase/migrations/202612070005_audit_hardening.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070005_audit_hardening.sql)
- [`PHASE-2-SECURITY-AUDIT-AND-REMEDIATION-REPORT.md`](file:///e:/website-builder-2.0/PHASE-2-SECURITY-AUDIT-AND-REMEDIATION-REPORT.md)

### Modified
- Core Libraries: [`src/lib/auth.ts`](file:///e:/website-builder-2.0/src/lib/auth.ts), [`src/lib/http.ts`](file:///e:/website-builder-2.0/src/lib/http.ts), [`src/lib/env.ts`](file:///e:/website-builder-2.0/src/lib/env.ts), [`src/lib/rate-limit.ts`](file:///e:/website-builder-2.0/src/lib/rate-limit.ts), [`src/lib/persistence/index.ts`](file:///e:/website-builder-2.0/src/lib/persistence/index.ts), [`src/lib/supabase/cookie-options.ts`](file:///e:/website-builder-2.0/src/lib/supabase/cookie-options.ts), [`src/lib/supabase/client.ts`](file:///e:/website-builder-2.0/src/lib/supabase/client.ts)
- API Route Handlers & Callback: [`src/app/api/auth/login/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/login/route.ts), [`src/app/api/auth/signup/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/signup/route.ts), [`src/app/api/auth/logout/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/logout/route.ts), [`src/app/api/auth/forgot-password/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/forgot-password/route.ts), [`src/app/api/auth/reset-password/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/reset-password/route.ts), [`src/app/api/auth/session/route.ts`](file:///e:/website-builder-2.0/src/app/api/auth/session/route.ts), [`src/app/auth/callback/route.ts`](file:///e:/website-builder-2.0/src/app/auth/callback/route.ts), [`src/app/api/plan/route.ts`](file:///e:/website-builder-2.0/src/app/api/plan/route.ts), [`src/app/api/generate/route.ts`](file:///e:/website-builder-2.0/src/app/api/generate/route.ts), [`src/app/api/projects/route.ts`](file:///e:/website-builder-2.0/src/app/api/projects/route.ts), [`src/app/api/projects/[projectId]/route.ts`](file:///e:/website-builder-2.0/src/app/api/projects/[projectId]/route.ts), [`src/app/api/projects/[projectId]/revisions/route.ts`](file:///e:/website-builder-2.0/src/app/api/projects/[projectId]/revisions/route.ts), [`src/app/api/credits/route.ts`](file:///e:/website-builder-2.0/src/app/api/credits/route.ts)
- Browser UI Session Handling: [`src/app/page.tsx`](file:///e:/website-builder-2.0/src/app/page.tsx), [`src/components/intake/IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx), [`src/app/reset-password/page.tsx`](file:///e:/website-builder-2.0/src/app/reset-password/page.tsx)
- Tests: [`tests/auth.test.ts`](file:///e:/website-builder-2.0/tests/auth.test.ts), [`tests/api-protection.test.ts`](file:///e:/website-builder-2.0/tests/api-protection.test.ts), [`tests/http.test.ts`](file:///e:/website-builder-2.0/tests/http.test.ts), [`tests/env.test.ts`](file:///e:/website-builder-2.0/tests/env.test.ts), [`tests/rate-limit.test.ts`](file:///e:/website-builder-2.0/tests/rate-limit.test.ts), [`tests/rls-sql-audit.test.ts`](file:///e:/website-builder-2.0/tests/rls-sql-audit.test.ts), [`tests/integration/supabase.local.spec.ts`](file:///e:/website-builder-2.0/tests/integration/supabase.local.spec.ts)
