# PHASE 1 CORRECTION AND VERIFICATION REPORT

**Project:** Website Studio 2.0 (`website-builder-2.0`)  
**Phase:** 1 Correction Pass  
**Date:** 2026-12-07  
**Final Assessment:** **PASS — Phase 1 corrections complete** *(with credentialed live Gemini integration suite cleanly separated and explicitly documented as unrun without API credentials)*

---

## A. Findings

### 1. Correction A — Strict Boolean & Protocol Validation in Server Environment Config
- **Original Root Cause:** In `src/lib/env.ts`, `parseBooleanFlag` coerced any non-`'true'` string (e.g., `'tru'`, `'yes'`, `'1'`, `'flase'`) silently to `false`, allowing typos to fail open/closed without throwing `EnvConfigurationError`. Additionally, production HTTPS enforcement used `.startsWith('http://')` string prefix checks instead of inspecting `new URL(val).protocol`.
- **Files Affected:** [src/lib/env.ts](file:///e:/website-builder-2.0/src/lib/env.ts), [tests/env.test.ts](file:///e:/website-builder-2.0/tests/env.test.ts).
- **Correction Implemented:** Replaced `parseBooleanFlag` with `parseStrictBooleanEnv` + `strictBooleanFlag`, accepting only `'true'` / `'false'` (case-insensitive trimmed) when defined and rejecting any malformed boolean string with a clear, secret-free error. Replaced `.startsWith('http://')` with `parseUrlProtocol(...) !== 'https:'` via `new URL(...)`, catching `'http://'`, `'HTTP://'`, `'Http://'`, or any non-HTTPS protocol.
- **Why It Addresses the Root Cause:** Invalid boolean flags fail closed with explicit validation errors rather than silently disabling security/integration flags, and URL protocol parsing relies on the standards-compliant WHATWG `URL` parser.

### 2. Correction B — Canonical Phone and Email Contract
- **Original Root Cause:** `validateTelTarget` and `validateMailtoTarget` accepted prefixed strings (`tel:+123456789`, `mailto:user@example.com`) without stripping them in Zod schemas (`superRefine` does not transform values), while `SiteHeader.tsx` (`href={\`tel:...\``) and `LocationHours.tsx` (`href={\`tel:...\`` / `href={\`mailto:...\``) unconditionally prepended `tel:` and `mailto:`, creating `tel:tel:...` and `mailto:mailto:...` links.
- **Files Affected:** [src/lib/url-safety.ts](file:///e:/website-builder-2.0/src/lib/url-safety.ts), [src/engine/schemas/business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts), [src/engine/schemas/website-document.ts](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts), [src/engine/renderer/components/SiteHeader.tsx](file:///e:/website-builder-2.0/src/engine/renderer/components/SiteHeader.tsx), [src/engine/renderer/components/LocationHours.tsx](file:///e:/website-builder-2.0/src/engine/renderer/components/LocationHours.tsx), [tests/url-safety.test.ts](file:///e:/website-builder-2.0/tests/url-safety.test.ts), [tests/renderer.test.ts](file:///e:/website-builder-2.0/tests/renderer.test.ts), [tests/schema.test.ts](file:///e:/website-builder-2.0/tests/schema.test.ts).
- **Correction Implemented:** Enforced one canonical contract:
  - Stored phone fields and `tel` actions must hold raw phone values (`validatePhoneNumber`, rejecting `tel:` prefixes and schemes).
  - Stored email fields and `mailto` actions must hold raw email addresses (`validateEmailAddress`, rejecting `mailto:` prefixes and `?`/newlines).
  - Added single canonical boundary helpers `normalizePhoneInput` and `normalizeEmailInput` (stripping at most one leading prefix and rejecting duplicate `tel:tel:` / `mailto:mailto:` prefixes).
  - Updated `SiteHeader.tsx` and `LocationHours.tsx` to build links exclusively through `buildTelHref()` and `buildMailtoHref()`, adding `tel:` / `mailto:` once and omitting `href` if invalid/prefixed.
- **Why It Addresses the Root Cause:** Validation and rendering now enforce the exact same data contract, eliminating double-prefixing and scattered ad-hoc string replacement.

### 3. Correction C — Schema-Driven Component Security Validation
- **Original Root Cause:** `SectionSchema.superRefine` manually enumerated selected property names (`props.logoUrl`, `props.mediaUrl`, `props.cta`, etc.), creating a bypass risk whenever new component fields or components are added.
- **Files Affected:** [src/engine/schemas/website-document.ts](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts), [tests/schema.test.ts](file:///e:/website-builder-2.0/tests/schema.test.ts).
- **Correction Implemented:**
  - Marked centralized security schemas (`SafeImageUrlSchema`, `SafeInternalSlugSchema`, `SafePhoneOptionalSchema`, `SafeEmailOptionalSchema`, `SafeActionSchema`) in `SECURITY_VALIDATED_SCHEMAS` (`WeakSet`).
  - Applied `.strict()` across all 12 component prop schemas and their nested item/link/action schemas, and exported exhaustive `SECTION_PROP_SCHEMAS: Record<SectionType, z.ZodTypeAny>`.
  - Replaced manual property checks in `SectionSchema.superRefine` with recursive schema-driven AST traversal (`validateValueAgainstSchemaSecurity`) that walks `SECTION_PROP_SCHEMAS[section.type]`, rejects unknown keys on `.strict()` objects, enforces every tagged security schema at any depth, and applies a fail-closed central validator if an untagged URL/contact-named string field is ever introduced.
- **Why It Addresses the Root Cause:** Security validation is driven directly by the authoritative component schema registry rather than a brittle manual property list, while `validateSectionProps` in `registry.tsx` validates full component schemas prior to rendering.

### 4. Correction D — Separation of User-Facing URL Validation from Server-Side Fetch SSRF Protection
- **Original Root Cause:** `src/lib/url-safety.ts` previously exported `validateFetchableUrl` claiming SSRF protection using hostname string checks alone, without DNS resolution, IP-pinning, port restriction, or redirect checks.
- **Files Affected:** [src/lib/url-safety.ts](file:///e:/website-builder-2.0/src/lib/url-safety.ts), [src/engine/schemas/business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts), [tests/url-safety.test.ts](file:///e:/website-builder-2.0/tests/url-safety.test.ts).
- **Correction Implemented:**
  - Recursive search across `src/` (`Get-ChildItem -Path src -Recurse -File | Select-String -Pattern "fetch\(|node:http|node:https|node:dns..."`) confirmed **zero** server-side external URL fetching exists in the codebase (`IntakeModal.tsx:196` only performs a client-side relative `fetch('/api/generate')`).
  - Separated **Layer A (User-Facing URL Validation)** (`validateUserFacingHttpUrl`, `validateDisplayWebsiteUrl`, `validateImageUrl`, `validateSocialUrl`) — explicitly documented as display/rendering validation only, not SSRF protection — from **Layer B (Server-Side Fetch Security Boundary)** (`validateServerFetchTarget`, `validateServerRedirectTarget`, `isRestrictedIpAddress`).
  - Layer B validates HTTPS/HTTP schemes, restricts ports to `80`/`443`, blocks restricted host literals and obfuscated IPv4/IPv6 forms, resolves DNS via injectable `DnsResolver` (returning `resolvedIps` for socket pinning against DNS rebinding), and validates redirect `Location` targets independently. Documented explicitly that server-side external fetching remains unauthorized until a full pinned-socket wrapper with timeouts, size caps, and content-type allowlists is built when a fetch feature is introduced.
- **Why It Addresses the Root Cause:** Eliminates false SSRF safety claims on user-facing links and provides a genuine, testable SSRF security boundary for any future server-side fetch feature.

### 5. Correction E & Existing `tests/gemini.test.ts` Investigation
- **Unrelated Git Changes:** `git diff next-env.d.ts BrandScalers-Design-Library-292-looks.html` returned empty output; neither file is modified in the current working tree (`git status` confirmed).
- **Existing `tests/gemini.test.ts` Failure:** Previously failed offline (`provider.isAvailable` is `false` when `.env` `GEMINI_API_KEY` is empty) while tests 2–3 relied on an error-swallowing `catch` block / fallback. Refactored `tests/gemini.test.ts` into deterministic offline unit tests mocking `@google/genai` with strict assertions (unconfigured error, mocked valid plan + ledger commit, mocked 503 failure + 0 committed credits), and separated the genuine credentialed integration test (without fake `catch` blocks) into [tests/integration/gemini.live.spec.ts](file:///e:/website-builder-2.0/tests/integration/gemini.live.spec.ts).

---

## B. Changes

### Modified Files
- [src/lib/env.ts](file:///e:/website-builder-2.0/src/lib/env.ts) — Strict boolean env parsing and `URL.protocol`-based HTTPS validation.
- [src/lib/url-safety.ts](file:///e:/website-builder-2.0/src/lib/url-safety.ts) — Canonical phone/email contract (`validatePhoneNumber`, `validateEmailAddress`, `normalizePhoneInput`, `normalizeEmailInput`, `buildTelHref`, `buildMailtoHref`) and separated Layer A user-facing validation vs. Layer B server-fetch SSRF boundary (`validateServerFetchTarget`, `validateServerRedirectTarget`, `isRestrictedIpAddress`).
- [src/engine/schemas/business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts) — Updated `ContactInfoSchema`, `ReferenceSiteSchema`, and `existingWebsiteUrl` to use canonical phone/email and Layer A user-facing URL validators.
- [src/engine/schemas/website-document.ts](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts) — Added `SECTION_PROP_SCHEMAS`, `.strict()` component/nested schemas, `SECURITY_VALIDATED_SCHEMAS` registry, and schema-driven AST security validation (`validateValueAgainstSchemaSecurity`).
- [src/engine/renderer/components/SiteHeader.tsx](file:///e:/website-builder-2.0/src/engine/renderer/components/SiteHeader.tsx) — Replaced inline `tel:` interpolation with `buildTelHref(props.phone)`.
- [src/engine/renderer/components/LocationHours.tsx](file:///e:/website-builder-2.0/src/engine/renderer/components/LocationHours.tsx) — Replaced inline `tel:`/`mailto:` interpolation with `buildTelHref(props.phone)` and `buildMailtoHref(props.email)`.
- [tests/env.test.ts](file:///e:/website-builder-2.0/tests/env.test.ts) — Added regression tests for strict booleans and case-insensitive `URL.protocol` HTTPS checks.
- [tests/url-safety.test.ts](file:///e:/website-builder-2.0/tests/url-safety.test.ts) — Added regression tests for canonical phone/email, single/duplicate prefixes, idempotency, and mocked DNS/redirect/port/IPv6 SSRF checks.
- [tests/schema.test.ts](file:///e:/website-builder-2.0/tests/schema.test.ts) — Added 1:1 registry parity, per-component security coverage across all 12 components, strict unknown-property checks, and untagged URL/contact-field anti-bypass tests.
- [tests/renderer.test.ts](file:///e:/website-builder-2.0/tests/renderer.test.ts) — Added renderer regression tests verifying single `tel:`/`mailto:` prefixes and omission of invalid/prefixed links.
- [tests/gemini.test.ts](file:///e:/website-builder-2.0/tests/gemini.test.ts) — Converted to deterministic mocked `@google/genai` unit tests without catch-all workarounds.

*(Plus prior Phase 1 files: [src/lib/http.ts](file:///e:/website-builder-2.0/src/lib/http.ts), [src/app/api/plan/route.ts](file:///e:/website-builder-2.0/src/app/api/plan/route.ts), [src/app/api/generate/route.ts](file:///e:/website-builder-2.0/src/app/api/generate/route.ts), [src/engine/generation/gemini-provider.ts](file:///e:/website-builder-2.0/src/engine/generation/gemini-provider.ts), [src/engine/schemas/site-plan.ts](file:///e:/website-builder-2.0/src/engine/schemas/site-plan.ts), [tests/http.test.ts](file:///e:/website-builder-2.0/tests/http.test.ts).)*

### New Files (This Correction Pass)
- [tests/integration/gemini.live.spec.ts](file:///e:/website-builder-2.0/tests/integration/gemini.live.spec.ts) — Separated credential-dependent live Gemini integration test suite.
- [PHASE-1-CORRECTION-AND-VERIFICATION-REPORT.md](file:///e:/website-builder-2.0/PHASE-1-CORRECTION-AND-VERIFICATION-REPORT.md) — This report.

### Unrelated Changes Restored
- None required; `next-env.d.ts` and `BrandScalers-Design-Library-292-looks.html` had zero modifications in `git status`.

### Intentionally Deferred Issues (Outside Phase 1 Scope)
- **Phase 2 (`TASK-01`, `TASK-02`):** Customer auth (`@supabase/ssr`), distributed rate limiting (Upstash Redis), Postgres/RLS persistence.
- **Phase 3 (`TASK-04`, `TASK-05`):** Stripping `ledger`/`Est. Provider Cost`/model names from `/api/generate` & `BuilderPage` (`NEW-016`), `250/2/0` billing policy & official Gemini pricing, single-model hardening, atomic static fallback, and resolving the pre-existing `KA-09` `FixtureProvider` mismatch where `demo-business-clinic.json` `hours` (`51` chars) exceeds `LocationHoursPropsSchema` `max(40)` (masked by `pipeline.ts:117`).
- **Phase 5 (`TASK-03` uploads, `TASK-08`, `TASK-09`):** `POST /api/assets` upload handler with magic-byte validation (`KC-15`).

---

## C. Verification (Complete Outputs After Final Edit)

### 1. Recursive Source Search (Corrected PowerShell Enumeration)
- **Command:** `Get-ChildItem -Path src -Recurse -File | Select-String -Pattern "fetch\(|node:http|node:https|node:dns|process\.env|tel:|mailto:|wa\.me" | Select-Object Path, LineNumber, Line | Format-Table -AutoSize -Wrap`
- **Exit Code:** `0` (**PASS**)
- **Output:** Confirmed `IntakeModal.tsx:196` (`fetch('/api/generate')` only), `LocationHours.tsx:48,55`, `SiteHeader.tsx:80,134`, `src/lib/env.ts:207,223,230`, `src/lib/url-safety.ts:12,179,187,206,214,227,240`. Zero server-side outbound HTTP calls exist.

### 2. Client Import Audit
- **Command:** `Get-ChildItem -Path src -Recurse -File | Select-String -Pattern "lib/env|lib/http|lib/url-safety" | Select-Object Path, LineNumber, Line | Format-Table -AutoSize -Wrap`
- **Exit Code:** `0` (**PASS**)
- **Output:**
```text
Path                                                                    LineNumber Line
----                                                                    ---------- ----
E:\website-builder-2.0\src\app\api\generate\route.ts                             6 import { apiError, apiSuccess, parseBoundedJson } from '@/lib/http';
E:\website-builder-2.0\src\app\api\plan\route.ts                                 7 import { apiError, apiSuccess, parseBoundedJson } from '@/lib/http';
E:\website-builder-2.0\src\engine\generation\gemini-provider.ts                  9 import { getServerEnv } from '../../lib/env';
E:\website-builder-2.0\src\engine\renderer\components\LocationHours.tsx          3 import { buildMailtoHref, buildTelHref } from '../../../lib/url-safety';
E:\website-builder-2.0\src\engine\renderer\components\SiteHeader.tsx             3 import { buildTelHref } from '../../../lib/url-safety';
E:\website-builder-2.0\src\engine\schemas\business-profile.ts                    9 } from '../../lib/url-safety';
E:\website-builder-2.0\src\engine\schemas\site-plan.ts                           3 import { validateSafeActionTarget } from '../../lib/url-safety';
E:\website-builder-2.0\src\engine\schemas\website-document.ts                    9 } from '../../lib/url-safety';
```

### 3. TypeScript, Focused Tests & Full Test Suite
- **Commands:**
  1. `npx tsc --noEmit` → **Exit Code `0` (PASS)**
  2. `npx vitest run tests/env.test.ts tests/http.test.ts tests/url-safety.test.ts tests/schema.test.ts tests/renderer.test.ts tests/gemini.test.ts` → **Exit Code `0` (PASS — 6 files, 45/45 tests)**
  3. `npm test` (`vitest run`) → **Exit Code `0` (PASS — 13 files, 71/71 tests)**
- **Complete Captured Output:**
```text
TSC_EXIT=0

 RUN  v3.2.7 E:/website-builder-2.0

 ✓ tests/url-safety.test.ts (10 tests) 19ms
 ✓ tests/env.test.ts (9 tests) 25ms
 ✓ tests/gemini.test.ts (4 tests) 22ms
 ✓ tests/http.test.ts (9 tests) 31ms
 ✓ tests/renderer.test.ts (5 tests) 84ms
 ✓ tests/schema.test.ts (8 tests) 115ms

 Test Files  6 passed (6)
      Tests  45 passed (45)
   Start at  01:21:49
   Duration  1.27s (transform 739ms, setup 0ms, collect 2.20s, tests 297ms, environment 2ms, prepare 1.21s)

FOCUSED_EXIT=0

> website-builder-2.0@0.1.0 test
> vitest run


 RUN  v3.2.7 E:/website-builder-2.0

 ✓ tests/inference.test.ts (7 tests) 13ms
 ✓ tests/env.test.ts (9 tests) 23ms
 ✓ tests/adaptive-questions.test.ts (4 tests) 15ms
 ✓ tests/editor.test.ts (3 tests) 26ms
 ✓ tests/publish.test.ts (2 tests) 27ms
 ✓ tests/qa.test.ts (4 tests) 45ms
 ✓ tests/gemini.test.ts (4 tests) 26ms
 ✓ tests/generation.test.ts (3 tests) 57ms
 ✓ tests/http.test.ts (9 tests) 56ms
 ✓ tests/url-safety.test.ts (10 tests) 19ms
 ✓ tests/budget.test.ts (3 tests) 9ms
 ✓ tests/renderer.test.ts (5 tests) 136ms
 ✓ tests/schema.test.ts (8 tests) 170ms

 Test Files  13 passed (13)
      Tests  71 passed (71)
   Start at  01:21:52
   Duration  1.89s (transform 2.00s, setup 0ms, collect 5.98s, tests 622ms, environment 4ms, prepare 3.98s)

VITEST_EXIT=0
```

### 4. Production Build & Git Checks
- **Commands:** `npm run build`, `git diff --check`, `git ls-files ".env*"`, `git status --short`
- **Exit Codes:** `BUILD_EXIT=0` (**PASS**), `DIFF_CHECK_EXIT=0` (**PASS**)
- **Complete Captured Output:**
```text
> website-builder-2.0@0.1.0 build
> next build

   ▲ Next.js 15.5.28
   - Environments: .env

   Creating an optimized production build ...
 ✓ Compiled successfully in 2.8s
   Linting and checking validity of types ...
   Collecting page data ...
   Generating static pages (0/6) ...
   Generating static pages (1/6) 
   Generating static pages (2/6) 
   Generating static pages (4/6) 
 ✓ Generating static pages (6/6)
   Finalizing page optimization ...
   Collecting build traces ...

Route (app)                                 Size  First Load JS
┌ ○ /                                    53.9 kB         157 kB
├ ○ /_not-found                            992 B         104 kB
├ ƒ /api/generate                          126 B         103 kB
└ ƒ /api/plan                              126 B         103 kB
+ First Load JS shared by all             103 kB
  ├ chunks/255-b1e2483a7e02feee.js       46.6 kB
  ├ chunks/4bd1b696-c023c6e3521b1417.js  54.2 kB
  └ other shared chunks (total)          1.97 kB


○  (Static)   prerendered as static content
ƒ  (Dynamic)  server-rendered on demand

BUILD_EXIT=0
DIFF_CHECK_EXIT=0
.env.example
 M src/app/api/generate/route.ts
 M src/app/api/plan/route.ts
 M src/engine/generation/gemini-provider.ts
 M src/engine/renderer/components/LocationHours.tsx
 M src/engine/renderer/components/SiteHeader.tsx
 M src/engine/schemas/business-profile.ts
 M src/engine/schemas/site-plan.ts
 M src/engine/schemas/website-document.ts
 M tests/env.test.ts
 M tests/gemini.test.ts
 M tests/renderer.test.ts
 M tests/schema.test.ts
?? FULL-REPOSITORY-AUDIT-AND-REMEDIATION-PLAN.md
?? PHASE-1-IMPLEMENTATION-AND-VERIFICATION-REPORT.md
?? PROPOSED-PRODUCTION-ARCHITECTURE.md
?? REMEDIATION-ISSUES.json
?? src/lib/
?? tests/http.test.ts
?? tests/integration/
?? tests/url-safety.test.ts
```

### 5. HTTP Smoke Tests (Demo Mode)
- **Command:** `node node_modules/next/dist/bin/next start -p 3000` + `node tests/smoke.js`
- **Exit Code:** `0` (**PASS**)
- **Complete Captured Output:**
```text
   ▲ Next.js 15.5.28
   - Local:        http://localhost:3000
   - Network:      http://192.168.29.68:3000

 ✓ Starting...
 ✓ Ready in 613ms
=== STARTING HTTP SMOKE TESTS ===

Test 1: GET / (Main Builder Application UI)
Status: 200
✓ GET / successfully returned interactive application with .bs styling.

Test 2: POST /api/plan (Brief planning route)
Status: 200
Plan generated: Family=local-service, Preset=Warm clinic, Pages=4
✓ POST /api/plan passed.

Test 3: POST /api/generate (Full website generation route)
Status: 200
Document ID: proj-mxc9d180
Pages generated: home, about, services, contact
Actual credits charged: 233 / 250 credits
Is Mocked/Demo Mode: true
✓ POST /api/generate passed with valid schema and budget safety.

=== ALL HTTP SMOKE TESTS PASSED! ===
SMOKE_EXIT=0
```

### 6. Credential-Dependent Live Gemini Integration Suite (Not Run)
- **File:** [tests/integration/gemini.live.spec.ts](file:///e:/website-builder-2.0/tests/integration/gemini.live.spec.ts)
- **Status:** **NOT RUN / BLOCKED BY ENVIRONMENT** — `.env` has no active `GEMINI_API_KEY`, and live paid AI calls are disallowed without explicit authorization.

---

## D. Regression Coverage

- **`tests/env.test.ts` (9 tests):** Prevents boolean env typos (`'tru'`, `'yes'`, `'1'`) from failing open/closed silently; prevents `HTTP://`/`Http://` protocol bypasses in production; verifies secret values never appear in error strings; verifies client-bundle guard (`window` defined).
- **`tests/http.test.ts` (9 tests):** Prevents memory exhaustion from oversized bodies (>64 KB) even when `Content-Length` spoofs `10` bytes; verifies `400` malformed JSON, `400` validation errors, and sanitized `500` errors without leaking keys, bearer tokens, stack traces, or filesystem paths.
- **`tests/url-safety.test.ts` (10 tests):** Prevents dangerous URI schemes (`javascript:`, `data:`, `vbscript:`, `file:`, `ftp:`), protocol-relative (`//`) bypasses, prefixed/duplicate-prefixed phone & email fields (`tel:tel:`, `mailto:mailto:`), and validates Layer B SSRF guards across localhost, private IPv4, IPv6 loopback/ULA/link-local/IPv4-mapped, non-80/443 ports, mocked DNS rebinding, and redirect targets.
- **`tests/schema.test.ts` (8 tests):** Proves 1:1 parity between `COMPONENT_REGISTRY` and `SECTION_PROP_SCHEMAS`; verifies all 12 components reject unknown properties and dangerous/nested URLs/actions/contacts; proves an untagged newly added URL-bearing or phone-bearing field cannot bypass `validateValueAgainstSchemaSecurity`.
- **`tests/renderer.test.ts` (5 tests):** Proves `SiteHeader` and `LocationHours` emit single `tel:` / `mailto:` hrefs for valid inputs and never emit `tel:tel:` or `mailto:mailto:` even if malformed/prefixed values reach the component directly.
- **`tests/gemini.test.ts` (4 tests):** Proves `GeminiProvider` unavailability, unconfigured rejection, mocked `SitePlan` parsing + ledger commit, and failure rollback (`0` credits) deterministically offline.

---

## E. Remaining Risks

1. **Unauthenticated & Unthrottled API Routes (`KC-01`, `KC-02`, Phase 2):** `/api/plan` and `/api/generate` remain unauthenticated and unthrottled until Supabase Auth and Upstash rate limiting are wired in Phase 2.
2. **Server-Side Fetching Not Authorized:** Layer B (`validateServerFetchTarget` / `validateServerRedirectTarget`) validates URLs, ports, DNS resolution, and redirects, but any future live outbound fetcher must also pin the resolved socket IP, enforce connect/total timeouts, cap response bytes, and restrict content types.
3. **Pre-Existing `KA-09` `FixtureProvider` Hours Length Mismatch (Phase 3):** `FixtureProvider` maps 51-char `demo-business-clinic.json` `hours` into `LocationHours.schedule[0].hours` (`max(40)`), currently masked by `pipeline.ts:117` (render-time caught by `registry.tsx`); left untouched per Phase 1 scope restrictions.
4. **Live Gemini Credentials & Archive Secret Hygiene:** `tests/integration/gemini.live.spec.ts` has not been executed because `.env` has no active `GEMINI_API_KEY`. Because `.env` was included in a shared project archive outside Git, any real secret values (such as a previously populated `GEMINI_API_KEY`) that existed in that archive should be rotated before production deployment.
5. **Runtime `NODE_ENV` vs. `.env`:** `.env` is excluded from Git (`git ls-files ".env*"` lists only `.env.example`), and `npm audit --omit=dev` production advisories (`next`, `postcss`, `ws`, `zod`) remain deferred to Phase 8 (`TASK-13`).

---

## F. Final Assessment

**PASS — Phase 1 corrections complete**
