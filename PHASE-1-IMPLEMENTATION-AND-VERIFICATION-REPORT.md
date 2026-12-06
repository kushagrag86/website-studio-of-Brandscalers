# PHASE 1 IMPLEMENTATION AND VERIFICATION REPORT

**Project:** Website Studio 2.0 (`website-builder-2.0`)  
**Phase:** 1 of 8 — Repository Architecture Decisions & Security Foundation  
**Date:** 2026-12-07  
**Status:** **PHASE 1 COMPLETE (With Pre-Existing Phase 3/8 `tests/gemini.test.ts` Offline Failure Documented)**

---

## A. Previous Failed-Check Investigation

### 1. Exact Original Command
Retrieved verbatim from session transcript (`transcript_full.jsonl` lines 156 & 160):
```powershell
Select-String -Path "src/app/**/*","src/engine/**/*","src/components/**/*" -Pattern "supabase|postgres|sqlite|cookie|session|auth|tokenUsage|estimatedCostUsd|Est\. Provider Cost" -CaseSensitive:$false | Select-Object Filename, LineNumber, Line
```

### 2. Original Exit Code & Output
- **Exit Code:** `1`
- **Stdout / Stderr Excerpt:**
```text
Select-String : The file E:\website-builder-2.0\src\app\api\generate cannot be read: Access to the path
'E:\website-builder-2.0\src\app\api\generate' is denied.
... (same ArgumentException for src\app\api\plan and src\engine\renderer\components) ...

Filename            LineNumber Line
--------            ---------- ----
publish-adapter.ts          27  * 3. Clearly and truthfully labels standalone demo mode when production DNS/Supabase...
budget.ts                    3 export interface TokenUsage {
...
budget.ts                  145       .reduce((acc, curr) => acc + curr.estimatedCostUsd, 0);
fixture-provider.ts        262               author: 'Alex Morgan',
fixture-provider.ts        270               author: 'Claire Bennett',
rules.ts                   231     categoryPatterns: [/speaker/i, /coach/i, /author/i, /personal brand/i],
rules.ts                   233       /keynote speaker/i, /executive coach/i, /author/i, /thought leader/i, /public s...
registry.tsx                98     description: 'Quote cards with author attribution, star ratings, and explicit dem...
website-document.ts        108     author: z.string().min(1).max(60),
```

### 3. Root Cause & What It Concealed
- **Root Cause:** **Script/command syntax error under Windows PowerShell 5.1.** PowerShell 5.1 does not treat `**/*` as recursive globstar; `"src/app/**/*"` expands only one subdirectory level inside `src/app/` and matches **directory objects** (`src\app\api\generate`, `src\app\api\plan`, `src\engine\renderer\components`). Passing directories to `Select-String` causes `ArgumentException: Access to the path ... is denied` and exit code `1`.
- **Concealed Findings:** Because `src/app/**/*` skipped files directly inside `src/app/` and skipped 2+ level deep files, the original command **missed `src/app/page.tsx` line 278 (`Est. Provider Cost`)** and skipped `src/app/api/generate/route.ts` and `src/app/api/plan/route.ts`.
- **Follow-Up Verification:** Re-ran properly using `Get-ChildItem -Path src -Recurse -File | Select-String ...` (exit code `0`), confirming:
  - `src/app/page.tsx:278` directly exposes `Est. Provider Cost: ${(currentDoc.generation.actualCredits * 0.000002).toFixed(5)}`.
  - Zero `supabase`, `postgres`, `sqlite`, `cookie`, or `session` implementations exist in `src/` (`auth` matched only `author` and `.auth-*` CSS classes).
- **Related Files Inspected:** `src/app/page.tsx`, `src/app/api/generate/route.ts`, `src/app/api/plan/route.ts`, `src/engine/generation/budget.ts`, `src/engine/export/publish-adapter.ts`.

---

## B. Root-Cause Analysis (Phase 1 Scope)

| Issue ID | Original Defect | Actual Root Cause | Files Affected | Solution Implemented |
| :--- | :--- | :--- | :--- | :--- |
| **KC-14** | No centralized env validation; scattered `process.env` reads; insecure production flags unchecked | No Zod env schema existed; `GeminiProvider` read `process.env.GEMINI_API_KEY` directly | `src/lib/env.ts` (new), `src/engine/generation/gemini-provider.ts` | Created `ServerEnvSchema`, `validateServerEnv()`, `getServerEnv()`, and `getPublicEnvSummary()` with browser-execution guard, optional-integration checks, production HTTPS/bypass checks, and secret-free error messages. Routed `GeminiProvider` default key lookup through `getServerEnv()`. |
| **KC-03** | Unbounded `req.json()` and raw internal error/issue leakage on API routes | `/api/plan` and `/api/generate` called `req.json()` with no byte cap and serialized `err.message`/`err.issues` in 400/500 responses | `src/lib/http.ts` (new), `src/app/api/plan/route.ts`, `src/app/api/generate/route.ts` | Implemented `readBoundedTextBody()` + `parseBoundedJson()` enforcing a 64 KB limit on both `Content-Length` and streamed body chunks (HTTP `413`), malformed JSON handling (`400`), Zod validation (`400`), `apiError()` sanitized `500` responses, and `redactSensitiveText()` for server logs. |
| **KC-04** | Blacklist-only `SafeActionSchema`; unvalidated `mediaUrl`, `logoUrl`, `website`, `socialLinks`, `assets`, `referenceSite`, `phone`, `email` | `SafeActionSchema` only checked 3 prefixes (`javascript:`, `data:`, `vbscript:`); image, profile, and `SitePlan` URLs used plain `z.string()` or `z.string().url()` | `src/lib/url-safety.ts` (new), `src/engine/schemas/website-document.ts`, `src/engine/schemas/business-profile.ts`, `src/engine/schemas/site-plan.ts` | Built reusable protocol-allowlist validators (`validateHttpUrl`, `validateDisplayWebsiteUrl`, `validateFetchableUrl`, `validateImageUrl`, `validateSocialUrl`, `validateTelTarget`, `validateMailtoTarget`, `validateWhatsappTarget`, `validateInternalTarget`, `validateSafeActionTarget`) blocking dangerous schemes, protocol-relative URLs, trailing-dot/obfuscated SSRF hosts, and unsafe nested fields across `SafeActionSchema`, `SectionSchema`, `BusinessProfileSchema`, and `PlannedPageSchema`. |

### Additional Pre-Existing Finding Uncovered During Phase 1 Testing
While testing strict full-prop validation on `SectionSchema`, `tests/generation.test.ts` exposed a pre-existing `KA-09` defect in `FixtureProvider` (`src/engine/generation/fixture-provider.ts:374`) + `demo-business-clinic.json:53`: `LocationHoursPropsSchema` limits `schedule[].hours` to `max(40)` chars, whereas `demo-business-clinic.json` provides a 51-char string (`"Mon-Fri: 8:00am - 6:30pm | Sat: 9:00am - 2:00pm"`), which `pipeline.ts:117` silently ignored via its unvalidated `rawProps` fallback. In Phase 1, `SectionSchema.superRefine` strictly enforces all nested URL, image, `SafeAction`, `phone`, and `email` safety rules without altering `pipeline.ts` or `FixtureProvider`, leaving the `KA-09` `pipeline.ts`/`LocationHours` prop-strictness fix cleanly scoped to Phase 3 (`TASK-05`).

---

## C. Files Changed

### Created
- [src/lib/env.ts](file:///e:/website-builder-2.0/src/lib/env.ts) — Centralised server-only Zod environment validation and non-secret public capability helper.
- [src/lib/http.ts](file:///e:/website-builder-2.0/src/lib/http.ts) — Bounded streamed JSON parsing (64 KB), typed HTTP error hierarchy, log redaction, and sanitized `apiError`/`apiSuccess` responders.
- [src/lib/url-safety.ts](file:///e:/website-builder-2.0/src/lib/url-safety.ts) — Protocol-allowlisted URL, action, tel/mailto/WhatsApp, internal-slug, and SSRF validation utilities.
- [tests/http.test.ts](file:///e:/website-builder-2.0/tests/http.test.ts) — Unit & route integration tests for bounded JSON parsing, streamed limit bypass protection, and sanitized error responses.
- [tests/url-safety.test.ts](file:///e:/website-builder-2.0/tests/url-safety.test.ts) — Comprehensive positive/negative tests for URL protocols, SSRF hosts (including trailing-dot/hex/decimal/IPv6-mapped), and context-specific actions.
- [PHASE-1-IMPLEMENTATION-AND-VERIFICATION-REPORT.md](file:///e:/website-builder-2.0/PHASE-1-IMPLEMENTATION-AND-VERIFICATION-REPORT.md) — This verification report.

### Modified
- [src/engine/schemas/website-document.ts](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts) — Replaced `SafeActionSchema` blacklist with `validateSafeActionTarget`; enforced `SafeImageUrlSchema`, `SafePhoneOptionalSchema`, `SafeEmailOptionalSchema`, and nested `SectionSchema` URL/action/contact validation.
- [src/engine/schemas/business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts) — Applied centralized URL/phone/WhatsApp/SSRF/asset validation across `ContactInfoSchema`, `AssetSchema`, `SocialLinksSchema`, `ReferenceSiteSchema`, `CategorySpecificsSchema`, and `existingWebsiteUrl`.
- [src/engine/schemas/site-plan.ts](file:///e:/website-builder-2.0/src/engine/schemas/site-plan.ts) — Applied `validateSafeActionTarget` to `PlannedPageSchema.primaryCta`.
- [src/app/api/plan/route.ts](file:///e:/website-builder-2.0/src/app/api/plan/route.ts) — Integrated `parseBoundedJson`, `apiSuccess`, and `apiError`.
- [src/app/api/generate/route.ts](file:///e:/website-builder-2.0/src/app/api/generate/route.ts) — Integrated `parseBoundedJson` with `GenerateRequestSchema`, `apiSuccess`, and `apiError` (preserving `402` `OverBudgetError` handling).
- [src/engine/generation/gemini-provider.ts](file:///e:/website-builder-2.0/src/engine/generation/gemini-provider.ts) — Routed default `GEMINI_API_KEY` read through `getServerEnv()`.
- [tests/env.test.ts](file:///e:/website-builder-2.0/tests/env.test.ts) — Added 6 new unit tests covering valid/invalid/optional/production env rules, secret non-exposure, and client-bundle guard.
- [tests/schema.test.ts](file:///e:/website-builder-2.0/tests/schema.test.ts) — Added regression tests for `file:///etc/passwd`, `HeroSplit` `javascript:` `mediaUrl`, nested `WebsiteDocument` URL/phone injections, and `BusinessProfile` URL/SSRF checks.

### Deleted
- None.

---

## D. Tests and Verification (Executed After Final Edits)

| Check | Exact Command | Exit Code | Status | Relevant Output |
| :--- | :--- | :---: | :---: | :--- |
| TypeScript Check | `npx tsc --noEmit` | `0` | **PASS** | `TSC_EXIT=0`, 0 compiler errors |
| Focused Phase 1 Security Tests | `npx vitest run tests/env.test.ts tests/http.test.ts tests/url-safety.test.ts tests/schema.test.ts` | `0` | **PASS** | `4` test files passed, **`30/30` tests passed** in `1.07s` |
| Full Vitest Suite | `npm test` (`vitest run`) | `1` | **FAIL (Pre-existing)** | **`12` test files (`62` tests) passed**; `tests/gemini.test.ts:10` failed (`provider.isAvailable` is `false` because `.env` `GEMINI_API_KEY` is empty — scheduled for Phase 3/8 `NEW-011`) |
| Production Build | `npm run build` | `0` | **PASS** | `BUILD_EXIT=0`; compiled `/`, `/_not-found`, `/api/generate`, `/api/plan` |
| HTTP Smoke Tests | `node node_modules/next/dist/bin/next start -p 3000` + `node tests/smoke.js` | `0` | **PASS (Demo Mode)** | `GET /` 200; `POST /api/plan` 200; `POST /api/generate` 200 (`233 / 250` credits, `isMocked: true`), `SMOKE_EXIT=0` |

*Note:* Live Gemini API requests were **not** executed (no key configured, and paid calls are excluded from automated Phase 1 verification).

---

## E. Security Verification & Independent Review

### Vulnerability Verification
- **`KC-14` (Env Security):** Tested browser guard (`window` defined throws), secret redaction (`EnvConfigurationError` omits `SUPABASE_SERVICE_ROLE_KEY` / `RESEND_API_KEY` values), optional integration isolation, and production enforcement (blocks `http://` Supabase/Redis URLs and `ALLOW_UNAUTHENTICATED_DEMO=true` in `production`).
- **`KC-03` (Bounded HTTP & Error Sanitization):** Tested exact 64 KB acceptance, `Content-Length` > 64 KB rejection (`413`), streamed > 64 KB rejection even when `Content-Length` spoofs `10` bytes, malformed JSON (`400`), and `500` sanitization stripping stacks, `AIza...`, `sk-...`, `Bearer ...`, and OS paths.
- **`KC-04` (Allowlist URL & SSRF Security):** Reproduced and blocked `file:///etc/passwd` in `SafeActionSchema`, `javascript:alert(1)` in `HeroSplit.mediaUrl` and nested `WebsiteDocument.pages[].sections[].props`, protocol-relative `//evil.com`, `data:`, `vbscript:`, `ftp:`, and SSRF targets (`127.0.0.1`, `169.254.169.254`, `[::1]`, `[::ffff:127.0.0.1]`, decimal/hex/octal IPs).

### Independent Review Findings Applied
An independent review of the initial Phase 1 changes caught and fixed two subtle gaps before final verification:
1. **Trailing-Dot SSRF Bypass (`src/lib/url-safety.ts`):** `http://localhost./` and `http://127.0.0.1./` previously bypassed exact-string `localhost` and 4-octet IPv4 checks; fixed by stripping trailing dots in `isRestrictedHost()` and verified with regression tests.
2. **Header/Location `phone` & `email` Injection (`src/engine/schemas/website-document.ts`):** `SiteHeader.tsx` and `LocationHours.tsx` interpolate `props.phone` and `props.email` directly into `tel:` / `mailto:` `href`s; updated `SiteHeaderPropsSchema`, `LocationHoursPropsSchema`, `SiteFooterPropsSchema`, and `SectionSchema.superRefine` to validate `phone` and `email` via `validateTelTarget` and `validateMailtoTarget`.
3. **Client Bundle Check:** Confirmed via recursive search that zero `'use client'` modules import `src/lib/env.ts` or `src/lib/http.ts`.

---

## F. Regression Verification

Verified that existing valid workflows and fixtures continue working with zero regressions:
- All 3 website fixtures (`demo-website-clinic.json`, `demo-website-editorial.json`, `demo-website-creative.json`) and `demo-business-clinic.json` pass updated Zod schemas (`tests/schema.test.ts`).
- Inference (`tests/inference.test.ts`, 7 tests), adaptive questions (`tests/adaptive-questions.test.ts`, 4 tests), budget (`tests/budget.test.ts`, 3 tests), editor (`tests/editor.test.ts`, 3 tests), QA (`tests/qa.test.ts`, 4 tests), publish adapter (`tests/publish.test.ts`, 2 tests), generation (`tests/generation.test.ts`, 3 tests), renderer (`tests/renderer.test.ts`, 4 tests), and HTTP smoke tests (`tests/smoke.js`, 3 checks) all pass.

---

## G. Remaining Work (Future Phases)

- **Phase 2 (`TASK-01` remainder, `TASK-02`):** Supabase SSR authentication (`KC-01`), distributed rate limiting & idempotency (`KC-02`), Postgres/RLS persistence (`KC-12`).
- **Phase 3 (`TASK-04`, `TASK-05`):** Single Gemini model locking & benchmarking, three-system accounting separation (`KA-01`..`KA-05`, `KA-11`), removal of `ledger` / `Est. Provider Cost` / model strings from customer APIs/UI (`NEW-016`), strict `validateSectionProps` in `SectionSchema` + `FixtureProvider`/`pipeline.ts` fix (`KA-09`, `KA-07`, `KA-08`, `KA-10`, `KC-13`).
- **Phase 4 (`TASK-06`, `TASK-07`):** Purge fabricated business defaults (`KB-01`), add 10 missing question IDs (`NEW-001`), category vs. sales-model separation (`KB-02`, `KB-03`, `KC-11`, `NEW-004`).
- **Phase 5 (`TASK-03` upload endpoint, `TASK-08`, `TASK-09`):** `POST /api/assets` with magic-byte raster upload validation (`KC-15`), asset binding (`KB-04`, `NEW-006`), `styleOverrides`, `SectionErrorBoundary`, responsive grid fixes (`NEW-002`, `NEW-007`, `KC-07`).
- **Phase 6 (`TASK-10`):** Functional CTAs, `/api/enquiries`, 2-credit AI edits, social links (`KB-05`..`KB-10`, `KC-06`, `NEW-003`).
- **Phase 7 (`TASK-11`):** Unified QA gate (`KC-10`, `NEW-009`), persisted `/api/publish` and `/sites/[slug]` (`KC-05`).
- **Phase 8 (`TASK-12`, `TASK-13`):** Mocked `tests/gemini.test.ts` (`NEW-011`), Playwright + axe-core E2E (`KC-08`, `KC-09`), ESLint + dependency patching (`NEW-012`), docs sync (`NEW-013`).

---

## H. Git Status

```text
 M src/app/api/generate/route.ts
 M src/app/api/plan/route.ts
 M src/engine/generation/gemini-provider.ts
 M src/engine/schemas/business-profile.ts
 M src/engine/schemas/site-plan.ts
 M src/engine/schemas/website-document.ts
 M tests/env.test.ts
 M tests/schema.test.ts
?? FULL-REPOSITORY-AUDIT-AND-REMEDIATION-PLAN.md
?? PHASE-1-IMPLEMENTATION-AND-VERIFICATION-REPORT.md
?? PROPOSED-PRODUCTION-ARCHITECTURE.md
?? REMEDIATION-ISSUES.json
?? src/lib/
?? tests/http.test.ts
?? tests/url-safety.test.ts
```

No unrelated work was overwritten or discarded, and no commits, pushes, or production infrastructure changes were performed.
