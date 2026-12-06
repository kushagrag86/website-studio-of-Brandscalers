# FULL REPOSITORY AUDIT AND REMEDIATION PLAN (REVISED)

**Project:** Website Studio 2.0 (`website-builder-2.0`) — Lovable-Style Business Website Builder  
**Repository Path:** `e:\website-builder-2.0`  
**Revision Date:** 2026-12-07  
**Inspected Git HEAD:** `87b145c` (`Complete Website Studio 2.0 evolution: deterministic local inference, adaptive questions, candidate QA publishing gating, and USD telemetry`)  
**Companion Documents:**
- [PROPOSED-PRODUCTION-ARCHITECTURE.md](file:///e:/website-builder-2.0/PROPOSED-PRODUCTION-ARCHITECTURE.md)
- [REMEDIATION-ISSUES.json](file:///e:/website-builder-2.0/REMEDIATION-ISSUES.json)

> [!CAUTION]
> **STRICT EXECUTION RESTRICTION HONORED:** Zero application source files, tests, dependencies, or environment configurations were modified. Only `FULL-REPOSITORY-AUDIT-AND-REMEDIATION-PLAN.md`, `REMEDIATION-ISSUES.json`, and `PROPOSED-PRODUCTION-ARCHITECTURE.md` were created/updated.

---

## A. Executive Summary

### 1. Verified Repository Health & Readiness
- **Product Readiness Verdict:** **NOT PRODUCTION READY (NO-GO).**
- **Verified Architectural State:** The repository currently implements an isolated, unauthenticated Next.js 15 / React 19 / TypeScript vertical slice with strong Zod schemas, local deterministic business-archetype inference, a 32-question catalog, a 12-component BrandScalers `.bs` renderer, an in-place section editor, and 13 QA checks.
- **Why It Is Not Yet a Complete Lovable-Like Product:**
  1. **No Accounts, Persistence, or Multi-Tenant Isolation (`KC-01`, `KC-12`):** All projects, edits, and ledgers vanish on reload; `/api/plan` and `/api/generate` are open public endpoints.
  2. **Confidential Internal Accounting Exposed to Customers (`NEW-016`, `KA-01`..`KA-05`):** `/api/generate` sends raw `ledger` entries (`tokenUsage`, `estimatedCostUsd`, `model`) to the browser, `BuilderPage` renders `Est. Provider Cost: $...` and `GEMINI 3.5 FLASH-LITE (LIVE)`, customer credits are wrongly tied to `totalTokens / 75` instead of the approved `250 / 2 / 0` billing policy, section tokens are capped at `300/600`, and `gemini-3.5-flash-lite` pricing is hardcoded 4×–8.3× too low.
  3. **AI Reliability & Validation Bypasses (`KA-06`..`KA-10`, `KC-13`):** `GeminiProvider` loops across 3 models without `responseJsonSchema`, `pipeline.ts` leaks timers without `AbortController`, mixes partial AI output with `FixtureProvider` sections, and allows unvalidated `rawProps` into `WebsiteDocument`.
  4. **Fabricated Business Data & Incomplete Onboarding/Conversions (`KB-01`..`KB-10`, `NEW-001`..`NEW-004`):** Fake phones, emails, credentials, and `verified: true` reviews are injected by defaults/fixtures; 10 `recommendedQuestionIds` in `rules.ts` are missing from `QUESTION_CATALOG`; CTAs only trigger preview toasts; contact forms have no backend delivery; assets are hardcoded to `[]`; publishing only exports a local JSON bundle.
  5. **Baseline Suite Failure & Missing E2E/Lint (`NEW-011`, `KC-08`, `KC-09`, `NEW-012`):** `npm test` fails on `tests/gemini.test.ts`; ESLint and Playwright are absent; `npm audit` flags production and dev advisories.

### 2. Revised Issue & Task Counts (Distinguishing Tracked Issues from Root-Cause Tasks)
- **Total Tracked Issues:** **52** (`36` previously identified known issues — all `36` confirmed still existing — plus `16` newly discovered issues including `NEW-016`)
  - **P0 (Critical security, data-integrity, or application-breaking):** **13**
  - **P1 (Major functionality, reliability, or production-readiness):** **32**
  - **P2 (Important quality and maintainability):** **5**
  - **P3 (Optimisation and cleanup):** **2**
- **Unique Consolidated Root-Cause Tasks:** **13** (`TASK-01` through `TASK-13`)
  - **P0 Tasks:** **7** (`TASK-01`, `TASK-02`, `TASK-03`, `TASK-04`, `TASK-05`, `TASK-06`, `TASK-11`)
  - **P1 Tasks:** **5** (`TASK-07`, `TASK-08`, `TASK-09`, `TASK-10`, `TASK-12`)
  - **P2 Tasks:** **1** (`TASK-13`)

### 3. Priority Adjustments Since First Audit
| Issue ID | Previous Priority | Revised Priority | Rationale |
| :--- | :--- | :--- | :--- |
| **`KC-15`** | P1 | **P0** | Unvalidated file upload design + unvalidated `mediaUrl` rendered directly in `<img>` creates critical XSS/unsafe-upload exposure. |
| **`KA-05`** | P1 | **P0** | Coupling customer credits to `totalTokens / 75` violates the approved `250 / 2 / 0` billing policy and corrupts customer balance integrity. |
| **`NEW-002`** | P0 | **P1** | Ignored `styleOverrides` breaks section card-style customization, which is a major editor defect rather than critical security, data-integrity, or app-breaking failure. |
| **`NEW-016`** | *(New)* | **P0** | `/api/generate`, `BuilderPage`, and exports leak internal AI usage ledgers, token counts, model names, and USD costs directly to customers. |

---

## B. Verified Architecture vs. Recommended Production Architecture

### 1. Verified Current Repository State (Evidence-Based)
- **Entrypoints & UI (`src/app/`, `src/components/`):** `page.tsx`, `layout.tsx`, `IntakeModal.tsx`, `SectionEditor.tsx`, `QaPanel.tsx`, `ExportModal.tsx`, `PublishModal.tsx`.
- **API Routes:** `POST /api/plan`, `POST /api/generate` (no auth, no rate limits, no DB writes).
- **Engine Modules (`src/engine/`):** `inference/rules.ts`, `adaptive-questions/catalog.ts`, `schemas/*.ts`, `generation/{provider,gemini-provider,fixture-provider,pipeline,budget}.ts`, `design/{presets,tokens}.ts`, `editor/editor-core.ts`, `qa/checks.ts`, `export/{export-project,publish-adapter}.ts`, `renderer/{WebsiteRenderer,registry,components/*}.tsx`.
- **Verified Absent:** Auth (`@supabase/ssr`/`next-auth`), DB/ORM (`@supabase/supabase-js`/`prisma`/`drizzle`), object storage, `/api/enquiries`, `/api/assets`, `/api/edit`, `/api/publish`, `/sites/[slug]`, ESLint, Playwright.

### 2. Recommended Minimum Production Architecture
Full capability-by-capability evaluation (existing vs. missing, simplest architecture, dependencies, free-tier options, and deployment analysis) is documented in **[PROPOSED-PRODUCTION-ARCHITECTURE.md](file:///e:/website-builder-2.0/PROPOSED-PRODUCTION-ARCHITECTURE.md)**:
- **Recommended Deployment:** **Vercel** (Next.js 15 App Router, SSR/ISR for `/sites/[slug]`, zero container ops) + **Supabase Free/Pro** (Auth, Postgres with RLS, Storage bucket for customer assets) + optional **Upstash Redis** (rate limiting) + optional **Resend** (enquiry email notifications, always persisted in Postgres first).
- **Offline Testability:** All DB/Storage/Auth calls sit behind typed repository interfaces in `src/lib/persistence/` with an in-memory/local test implementation so Vitest and Playwright run 100% offline with zero external accounts or paid AI requests.

---

## C. Approved Billing Policy & Three-System Internal Accounting Design

### 1. Fixed Customer Billing Policy
| Operation | Customer Credits |
| :--- | ---: |
| Successful AI website build | **250 credits** |
| AI-powered edit | **2 credits per edit** |
| Static reusable-template fallback | **0 credits** |
| Failed AI build or failed AI edit | **0 credits** |

### 2. Strict Three-System Separation & Confidentiality Boundary
1. **System A — Customer Credit Accounting (`credit_accounts` + `credit_transactions`):** Tracks customer balance, atomic pre-flight reservation (`idempotency_key`), commit (`-250` / `-2`), or rollback (`0`). Never derived from tokens or USD.
2. **System B — Internal AI Usage Accounting (`internal_ai_usage_logs` — server `service_role` only):** Records exact `prompt_tokens`, `candidates_tokens`, `thoughts_tokens`, `total_tokens`, `model_id`, `attempt_number`, `status`, `latency_ms`, and `raw_usage_available` for every build, edit, retry, and failed attempt.
3. **System C — Internal AI Provider Expenditure (server `service_role` only):** Computes USD expenditure from verified official Gemini API pricing and actual tokens (`prompt_tokens * input_rate + (candidates_tokens + thoughts_tokens) * output_rate`).

> [!IMPORTANT]
> **Verified Official Gemini Pricing & Model Evidence (Primary Source: Gemini API Docs):**
> - `gemini-3.5-flash-lite` (Standard Paid Tier): **$0.30 / 1M input tokens**, **$2.50 / 1M output tokens (including thinking tokens)**.
> - `gemini-3.1-flash-lite` (Standard Paid Tier): **$0.25 / 1M input tokens**, **$1.50 / 1M output tokens (including thinking tokens)**.
> - `gemini-3` (cited in `README.md`, `.env.example`, `DECISIONS.md`, `fixtures/*.json`, `tests/budget.test.ts`) is **not** a valid Gemini API model endpoint in the official models table (`gemini-3-flash-preview`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite` exist).
> - `@google/genai` `GenerateContentResponseUsageMetadata` exposes `thoughtsTokenCount?: number` and notes `abortSignal` is client-side only (does not confirm server-side billing cancellation).

**Strict Confidentiality Rule (`NEW-016`):** Customer-facing APIs, React state, UI toolbars, error messages, and exported JSON bundles must **never** include `tokenUsage`, `estimatedCostUsd`, `model`, pricing rates, retry logs, or internal ledgers.

---

## D. Consolidated Known & Newly Discovered Issues (52 Issues → 13 Root-Cause Tasks)

### Traceability Matrix: Root-Cause Tasks to Original Issue IDs

| Task ID | Priority | Root-Cause Task Summary | Consolidated Issue IDs |
| :--- | :--- | :--- | :--- |
| **TASK-01** | **P0** | Server config validation, auth guard, rate limiting & request hardening | `KC-14`, `KC-01`, `KC-02`, `KC-03` |
| **TASK-02** | **P0** | Persistent multi-tenant database, revisions & credit ledger storage | `KC-12` |
| **TASK-03** | **P0** | Strict protocol-allowlisted URL validation & secure asset upload pipeline | `KC-04`, `KC-15` |
| **TASK-04** | **P0** | Three-system accounting separation, official Gemini pricing & internal privacy enforcement | `KA-03`, `KA-01`, `KA-04`, `KA-05`, `KA-11`, `NEW-016` |
| **TASK-05** | **P0** | Single-model Gemini hardening, strict Zod section validation & atomic static fallback | `KA-02`, `KA-06`, `KA-07`, `KA-08`, `KA-09`, `KA-10`, `KC-13`, `NEW-010` |
| **TASK-06** | **P0** | Purge fabricated business facts & complete adaptive question catalog (10 missing IDs) | `KB-01`, `NEW-001` |
| **TASK-07** | **P1** | Category vs. sales-model separation, onboarding wizard alignment & page policy unification | `KB-02`, `KB-03`, `KC-11`, `NEW-004` |
| **TASK-08** | **P1** | Customer asset library UI & original photo/logo binding | `KB-04`, `NEW-006` |
| **TASK-09** | **P1** | Renderer reliability, `styleOverrides`, responsive fixes & domain components | `NEW-002`, `NEW-007`, `KC-07`, `KB-08`, `NEW-005`, `NEW-008` |
| **TASK-10** | **P1** | Real conversion integrations (CTAs, enquiries, WhatsApp/booking/ecommerce, socials) & editor sync | `KB-05`, `KB-06`, `KC-06`, `KB-07`, `KB-09`, `KB-10`, `NEW-003` |
| **TASK-11** | **P0** | Unified QA gate, non-bypassable publish validation & persistent live publishing (`/sites/[slug]`) | `KC-10`, `KC-05`, `NEW-009` |
| **TASK-12** | **P1** | Deterministic mocked unit suite, accessibility hardening & Playwright E2E suite | `NEW-011`, `KC-08`, `KC-09` |
| **TASK-13** | **P2** | Dependency hardening, ESLint setup, font/root cleanup & documentation sync | `NEW-012`, `NEW-013`, `NEW-014`, `NEW-015` |

### Key Verified Evidence Per Cluster
- **Duplicate Pair Consolidations Verified:**
  - `KB-06` + `KC-06` → both point to `src/engine/renderer/components/ContactForm.tsx` lacking an `/api/enquiries` persistence/delivery integration (unified into `TASK-10`).
  - `KB-03` + `KC-11` → both reflect inconsistent page-count policies across `IntakeModal.tsx` (1+ pages), `SitePlanSchema`/`WebsiteDocumentSchema` (`.min(3)`), `FixtureProvider` (4 hardcoded), and `QA-NAV-01` (4 fixed slugs) (unified into `TASK-07`).
  - `KA-01` + `KA-04` + `KA-05` (+ `KA-03`, `KA-11`, `NEW-016`) → all trace to the flawed `UsageLedger` / `gemini-provider.ts` / `page.tsx` accounting & exposure design (unified into `TASK-04`).
- **Business Categories & Operating Models Verified (`rules.ts`, `catalog.ts`, `IntakeModal.tsx`):**
  - `rules.ts` supports 13 explicit archetype rules (`healthcare`, `restaurant`, `ecommerce`, `catalogue`, `local-service`, `agency`, `portfolio`, `education`, `hospitality`, `event-venue`, `nonprofit`, `personal-brand`, `lead-gen`) plus `mixed-other`.
  - **Gaps Verified:** (a) Retail/physical stores vs. WhatsApp catalogue vs. online checkout are conflated (`rules.ts:307-309` zeroes `ecommerce` if `offer` lacks keywords even when user selects Ecommerce category); (b) 10 `recommendedQuestionIds` (`common_primary_goal`, `edu_enrollment_goal`, `hosp_property_type`, `hosp_booking_channel`, `venue_capacity_type`, `venue_primary_events`, `np_mission_focus`, `np_contribution_channel`, `pb_primary_discipline`, `pb_key_topics`) are missing from `catalog.ts`; (c) `IntakeModal` drops `ecom_*`, `rest_reservation_channel`, and `port_creative_cta` mappings, never collects WhatsApp/booking/social URLs, and injects fake defaults; (d) `LocationHours` hardcodes `"Practice Address & Contact"` for all archetypes.

---

## E. Baseline Test Results & Verified Dependency Advisories

### 1. Executed Baseline Commands (Unmodified Workspace, `GEMINI_API_KEY` Empty)
| Check | Command | Outcome | Observed Result |
| :--- | :--- | :--- | :--- |
| TypeScript | `npx tsc --noEmit` | **PASS** | Exit code `0`, 0 compiler errors |
| Production Build | `npm run build` | **PASS** | Exit code `0` (10.4s); routes `/`, `/_not-found`, `/api/generate`, `/api/plan` |
| Unit/Integration Suite | `npm test` (`vitest run`) | **FAIL** | 40 passed, **1 failed** (`tests/gemini.test.ts:10` `isAvailable` false); tests 2–3 mask failure via `catch`/fallback |
| HTTP Smoke (Demo Mode) | `node node_modules/next/dist/bin/next start -p 3000` + `node tests/smoke.js` | **PASS (Fixture Mode)** | `GET /` 200; `POST /api/plan` 200; `POST /api/generate` 200 (`233 / 250` credits, `isMocked: true`) |
| Production Audit | `npm audit --omit=dev` | **FAIL** | **4 production vulnerabilities** (3 High, 1 Moderate) |
| Full Audit (incl. Dev) | `npm audit --json` | **FAIL** | **7 vulnerable packages** (2 Critical in dev, 3 High, 2 Moderate) |
| ESLint / Browser E2E / Live AI | — | **MISSING / BLOCKED** | No ESLint config/deps, no Playwright/axe-core, `.env` key empty & live paid calls unauthorized |

### 2. Verified Dependency Vulnerabilities (`npm audit --json`)
- **Production Dependencies (`--omit=dev`):**
  - `next` (`15.5.28`, Moderate): `GHSA-7qx7-33qx-rqx2` (SVG rejection bypass), `GHSA-f3mh-rxg3-f5g2` (HttpOnly cookie exposure on Edge routes), `GHSA-pc58-hwjq-p385` (Cross-client response injection). Fix available via `npm audit fix` (Next.js `>15.5.28` / `16.x`).
  - `postcss` (transitive via `next`, `<=8.5.22`, High): `GHSA-qx2v-qp2m-jg93` (CSS stringify XSS), `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849` (arbitrary `.map` file read via `sourceMappingURL`). Fix available via `npm audit fix`.
  - `ws` (transitive, `8.0.0 - 8.22.2`, High): `GHSA-37g9-w4hg-h9qr` (DoS via unbounded pong responses). Fixed in `>=8.23.0` via `npm audit fix`.
  - `zod` (`3.25.76`, High): `GHSA-mrhx-c7xc-m3w5` (memory exhaustion on oversized constrained collections, `<4.6.6`). Fixed in `zod@4.6.7` (SemVer major breaking change — requires migration evaluation vs. strict payload/array `.max()` bounds).
- **Development-Only Dependencies:**
  - `vitest` (`3.2.7`, Critical), `tinypool` (`<=2.1.1`, Critical: `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr`), `@vitest/mocker` (Moderate: `GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8`). Fixed in `vitest@5.1.2` (SemVer major).

---

## F. Dependency-Aware 8-Phase Implementation Sequence

1. **Phase 1 — Repository Architecture Decisions & Security Foundation (`TASK-01` partial, `TASK-03` schema half):**
   - *Why first:* Establishes server env validation (`KC-14`), byte-size request limits (`KC-03`), strict protocol-allowlisted URL validation (`KC-04`), and sanitized HTTP error handling before writing any DB, auth, or AI handlers.
2. **Phase 2 — Authentication, Database & Persistence (`TASK-01` auth/rate-limit, `TASK-02`):**
   - *Why second:* Locks down `/api/*` behind `requireAuthenticatedUser()` (`KC-01`), rate limiting (`KC-02`), and persistent multi-tenant storage + atomic credit balance RPCs (`KC-12`) so all downstream AI builds, edits, assets, enquiries, and publishes have a secure persistence target.
3. **Phase 3 — AI Generation, Validation & Internal Accounting (`TASK-04`, `TASK-05`):**
   - *Why third:* Fixes token capping/pricing (`KA-01`, `KA-03`, `KA-04`), enforces the `250 / 2 / 0` billing policy (`KA-05`), removes internal accounting exposure from APIs/UI (`NEW-016`), locks one Gemini model with `responseJsonSchema` + `AbortController` (`KA-02`, `KA-06`, `KA-08`, `KA-10`), enforces `validateSectionProps` in `WebsiteDocumentSchema` (`KA-09`), and implements atomic zero-credit static fallback (`KA-07`, `KA-11`, `KC-13`).
4. **Phase 4 — Business Information & Onboarding (`TASK-06`, `TASK-07`):**
   - *Why fourth:* Purges fabricated facts (`KB-01`), adds the 10 missing question IDs (`NEW-001`), separates business category from operating/sales model (`KB-02`), unifies required-page rules (`KB-03`, `KC-11`), and wires `IntakeModal` to `/api/plan` (`NEW-004`) on top of validated schemas.
5. **Phase 5 — Asset Management & Renderer Functionality (`TASK-03` upload half, `TASK-08`, `TASK-09`):**
   - *Why fifth:* Implements validated `POST /api/assets` (`KC-15`) and binds customer photos/logos into generators and `SiteHeader` (`KB-04`, `NEW-006`), fixes `styleOverrides` (`NEW-002`), adds `SectionErrorBoundary` (`NEW-007`), resolves mobile overflow (`KC-07`, `NEW-005`), and adds domain components (`KB-08`, if approved).
6. **Phase 6 — Editor, Social Links & Conversion Integrations (`TASK-10`):**
   - *Why sixth:* Wires real CTAs (`KB-07`), `POST /api/enquiries` (`KB-06`, `KC-06`), social links (`KB-05`), WhatsApp/booking/ecommerce actions (`KB-09`, `KB-10`), and `SectionEditor` page sync + 2-credit AI edit (`NEW-003`) once renderer and persistence are ready.
7. **Phase 7 — Publishing & Version Management (`TASK-11`):**
   - *Why seventh:* Unifies QA gate (`KC-10`, `NEW-009`) and wires `POST /api/publish` + `/sites/[slug]` permanent URLs (`KC-05`) once all renderable sections, enquiries, and assets are valid.
8. **Phase 8 — Automated Browser Testing, QA, DevOps & Production Verification (`TASK-12`, `TASK-13`):**
   - *Why last:* Refactors `tests/gemini.test.ts` to mocked offline unit tests (`NEW-011`), runs Playwright + axe-core E2E (`KC-08`, `KC-09`), configures ESLint + patches dependencies (`NEW-012`), updates docs (`NEW-013`), and generates `IMPLEMENTATION-AND-VERIFICATION-REPORT.md`.

---

## G. Strengthened Definition of Done (Per Consolidated Task)

Every implementation task in [REMEDIATION-ISSUES.json](file:///e:/website-builder-2.0/REMEDIATION-ISSUES.json) (`consolidatedTasks`) defines:
- Exact original issue IDs (`KA-*`, `KB-*`, `KC-*`, `NEW-*`), root cause, affected files, expected behavior, and implementation strategy.
- Required **Unit Tests**, **Integration Tests**, **Regression Tests** (each reproducing the original defect first, confirming failure, then proving the fix passes), and **Browser Tests** where applicable.
- **Security Implications** and a **Confidentiality Verification Check** proving internal AI token usage, model identifiers, pricing tables, USD expenditure, and internal ledgers never leak through any customer API, React state, DOM text, error payload, or export bundle.

---

## H. Fact Classification Summary

- **Verified Repository Findings:** All line numbers, file paths, schemas, test outputs (`npm test`, `tsc`, `build`, `smoke.js`, `npm audit`), and official Gemini pricing/model specs cited above were directly observed in repo files, command outputs, and official Gemini API docs.
- **Proposed Solutions:** All code refactor designs in `consolidatedTasks` (`TASK-01`..`TASK-13`).
- **Architecture Recommendations:** Vercel + Supabase + optional Upstash Redis/Resend stack in `PROPOSED-PRODUCTION-ARCHITECTURE.md`.
- **Assumptions Requiring Approval:** Listed in `PROPOSED-PRODUCTION-ARCHITECTURE.md` Section 4 (hosting/DB vendor approval, single `GEMINI_MODEL` choice, initial signup credit balance, and scope of `KB-08` new domain components).

**Awaiting your explicit approval of the revised remediation plan and architecture decisions before beginning Phase 1 implementation.**
