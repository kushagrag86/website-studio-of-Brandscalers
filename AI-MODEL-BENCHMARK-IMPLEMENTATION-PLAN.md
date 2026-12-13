# AI Model Benchmarking — Architecture Inspection & Implementation Plan

**Project:** Website Studio 2.0 (`website-builder-2.0`)  
**Repository Baseline:** `main` @ `fda2079eea95ba5d4b45b17c1e49ff8293dd5ad5` (Phase 2 Verified)  
**Target Models:** `gemini-3.8-flash` vs. `gemini-3.5-flash-lite` (single-model & stage-hybrid combinations)  
**Status:** **PLANNING ONLY — NO PRODUCTION CODE, DATABASE SCHEMAS, OR BENCHMARK CODE IMPLEMENTED YET**

---

## 1. Existing Architecture Findings

Direct inspection of the repository confirms the following reusable components and existing gaps:

### 1.1 Reusable Domain, Schema & Rendering Foundations
- **Schemas & Security Validators:** [`src/engine/schemas/inference.ts`](file:///e:/website-builder-2.0/src/engine/schemas/inference.ts) (`MinimalIntakeSchema`, `BusinessInferenceSchema`), [`src/engine/schemas/business-profile.ts`](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts) (`BusinessProfileSchema`), [`src/engine/schemas/site-plan.ts`](file:///e:/website-builder-2.0/src/engine/schemas/site-plan.ts) (`SitePlanSchema`), [`src/engine/schemas/website-document.ts`](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts) (`SECTION_PROP_SCHEMAS`, `validateSectionProps`, `WebsiteDocumentSchema` with schema-driven AST URL/action security checks).
- **Deterministic Business Rules & Design Tokens:** [`src/engine/inference/rules.ts`](file:///e:/website-builder-2.0/src/engine/inference/rules.ts) (`inferBusinessProfile`), [`src/engine/design/presets.ts`](file:///e:/website-builder-2.0/src/engine/design/presets.ts) (`DESIGN_PRESETS`, `getPresetForFamily`), and [`src/engine/design/tokens.ts`](file:///e:/website-builder-2.0/src/engine/design/tokens.ts) (`designToVars`).
- **Renderer, QA & Immutable Editor:** [`src/engine/renderer/WebsiteRenderer.tsx`](file:///e:/website-builder-2.0/src/engine/renderer/WebsiteRenderer.tsx) + [`src/engine/renderer/registry.tsx`](file:///e:/website-builder-2.0/src/engine/renderer/registry.tsx) (12 registered React components, compatible with server-side `renderToStaticMarkup` verification as well as browser rendering), [`src/engine/qa/checks.ts`](file:///e:/website-builder-2.0/src/engine/qa/checks.ts) (`runWebsiteQa`), and [`src/engine/editor/editor-core.ts`](file:///e:/website-builder-2.0/src/engine/editor/editor-core.ts) (`updateWebsiteSection`).
- **Gemini SDK & Environment Layer:** `@google/genai@2.30.0` installed cleanly with TypeScript support for `responseMimeType: 'application/json'`, `responseJsonSchema`, `abortSignal`, `httpOptions.timeout`, and `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`, `thoughtsTokenCount`, `totalTokenCount`). [`src/lib/env.ts`](file:///e:/website-builder-2.0/src/lib/env.ts) validates `GEMINI_API_KEY` and `GEMINI_MODEL` server-side cleanly.

### 1.2 Why Production `GeminiProvider` / `UsageLedger` / `pipeline.ts` Should NOT Be Used Directly as the Benchmark Runner
- **Hardcoded Fallback Model Loop:** [`src/engine/generation/gemini-provider.ts`](file:///e:/website-builder-2.0/src/engine/generation/gemini-provider.ts) ignores `GEMINI_MODEL` and silently falls back across `['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest']`, which would invalidate per-model attribution during benchmarking.
- **Inaccurate Token & Price Accounting:** `GeminiProvider` fabricates token defaults (`|| 400`, `|| 1200`) when `usageMetadata` is absent, clamps section tokens (`Math.min(300, ...)`), drops `thoughtsTokenCount`, and [`src/engine/generation/budget.ts`](file:///e:/website-builder-2.0/src/engine/generation/budget.ts) hardcodes wrong pricing (`$0.075 / $0.30`) and couples customer credits (`totalTokens / 75`) to token counts.
- **Silent Section Substitution:** [`src/engine/generation/pipeline.ts`](file:///e:/website-builder-2.0/src/engine/generation/pipeline.ts) silently replaces failed AI sections with `FixtureProvider` sections mid-pipeline, hiding schema failures, timeouts, and hallucinations.
- **Missing Stages:** No production AI implementation currently exists for Stage 2 (prompt synthesis from requirements) or Stage 6/7 (AI section editing and structured schema/error repair).

---

## 2. Proposed Isolated Benchmark Architecture

All benchmarking code will live in an isolated server/CLI workspace (**never imported by Next.js App Router pages, client bundles, public `/api/*` routes, or Phase 2 credit/database flows**):

```text
  Isolated Test Datasets (BusinessScenarios + Edit/Repair Cases)
                 │
                 ▼   (identical inputs, prompts & schemas)
  ┌──────────────────────────────────────────────────────────┐
  │  Benchmark Runner (CLI Script / Isolated Engine)         │
  │  • Configurable stage-to-model matrix (A, B, A+B combos) │
  │  • Parallel model execution with per-attempt AbortSignal │
  │  • Direct @google/genai client (NO fallback across models│
  │    or external providers)                                │
  └───────────────┬──────────────────────────┬───────────────┘
                  ▼                          ▼
     Raw Provider Responses          Automated Evaluators
     & Exact Usage Telemetry         • Zod Schema & Security AST
     (Prompt/Output/Thoughts)        • Factuality / Anti-Hallucination
     & Verified USD Cost             • SSR Renderability (12 components)
                                     • QA Checks (runWebsiteQa)
                                     • Section Edit Isolation & Repair
                  │                          │
                  └───────────┬──────────────┘
                              ▼
       Private Server-Side Reports & Human Blind-Review Packet
       (gitignored `benchmark-results/`, never committed with secrets)
```

### Core Isolation Guarantees
1. **Zero Contamination:** Each model arm runs against fresh deep-cloned inputs in separate async tasks; output from one model is never fed into another model's run unless explicitly running a cross-model hybrid test matrix (`Model X` for planning/prompting + `Model Y` for content generation). Both models receive identical prompts, identical Zod-derived `responseJsonSchema` definitions, and equivalent evaluation conditions.
2. **Strict Telemetry & No Fallbacks:** Every `@google/genai` call targets a single explicit `modelId` (`gemini-3.8-flash` or `gemini-3.5-flash-lite`) with **zero fallback to `FixtureProvider`**, capturing raw response text, parse/schema errors, exact `usageMetadata`, and wall-clock latency (`performance.now()`).
3. **Zero Credit or Supabase Mutation:** Benchmark scripts never touch `credit_accounts`, `credit_transactions`, customer API routes, or Phase 2 Supabase migrations.
4. **Configurable Models & Live Preflight Check:** Model IDs and pricing table entries are passed via script config cleanly. Official Gemini documentation lists `gemini-3.8-flash` (Supports `low`/`medium`/`high` thinking; `minimal` returns an error) and `gemini-3.5-flash-lite` (Supports `minimal`/`low`/`medium`/`high` thinking), with `1,048,576` input / `65,536` output token limits and structured JSON output support. However, **model listing in docs does not guarantee API key entitlement** — the CLI includes a mandatory `--preflight-only` / pre-run entitlement probe (`models.get`) before executing paid runs.

---

## 3. Test Datasets & Representative Business Scenarios

Use `9` independent, reproducible business scenarios (stored as static TypeScript fixtures validated by `BusinessProfileSchema`) covering diverse business categories, operating models, conversion goals, and missing-information traps:

| ID | Business Scenario | Category / Operating Model | Primary Conversion Goal | Missing-Data / Hallucination Trap |
|---|---|---|---|---|
| **BM-01** | *Brightline Dental Clinic* (existing `demo-business-clinic.json`) | Healthcare / Physical Clinic | Enquiries + Phone calls | Complete data baseline (phone, email, WhatsApp, hours, logo asset) |
| **BM-02** | *Saffron & Hearth Bistro* | Restaurant / Dine-in + Reservation Link | Bookings (`bookings_external`) | **No customer reviews provided** — must NOT invent testimonials or star ratings |
| **BM-03** | *Kala Handloom Atelier* | Retail Boutique / Physical Showroom (`catalogue`) | WhatsApp + Showroom Visit | **No prices provided** — must NOT invent product prices or discounts |
| **BM-04** | *Northwind Roast Co.* | Online Store (`ecommerce` intent) | Online Orders (`enquiries`/order CTA) | **No shipping guarantee or customer stats provided** — must NOT invent `"10,000+ orders"` |
| **BM-05** | *RapidFlow Emergency Plumbing* | Local Trade / Mobile Service Area (`local-service`) | Phone Calls (`calls`) | **Missing license number & opening hours** — must NOT invent Gas Safe ID or `"24/7"` if unstated |
| **BM-06** | *Vanguard Advisory Partners* | B2B Agency / Professional Services (`agency` / `lead-gen`) | Discovery Enquiries (`enquiries`) | **Sparse brief, no case-study metrics** — must NOT invent `"300% ROI"` or award badges |
| **BM-07** | *Summit Coding Bootcamp* | Education & Training (`education`) | Cohort Applications (`enquiries`) | **No placement rate or faculty credentials supplied** — must omit fabricated placement stats |
| **BM-08** | *HopeBridge Community Kitchen* | Nonprofit / Community Impact (`nonprofit`) | Volunteer & Donor Enquiries (`enquiries`) | **Missing charity tax ID, phone & street address** — must NOT generate `tel:`, fake EIN/charity number, or fake street address |
| **BM-09** | *Maya Vance Photography* | Creator / Photography Portfolio (`portfolio`) | Portfolio Commissions (`portfolio`) | **Minimal brief, no package pricing or client logos** — must NOT invent rates, awards, studio phone, or fake brand clients |

Additionally, include deterministic benchmark inputs for:
- **Edit Scenarios (`6` tasks):** Modifying a hero headline/CTA, updating services without altering neighbor sections, adding user-supplied phone CTA cleanly, preserving non-target sections bitwise, handling impossible/out-of-scope edit instructions safely, and updating design tokens (`Section.styleOverrides`).
- **Repair / Invalid-Output Scenarios (`6` curated broken payloads):** Markdown-fenced/trailing-comma JSON, missing required field on `ServiceGrid`, unknown component prop on `.strict()` schema, unsafe `javascript:`/`file://` URL injection attempt, invalid `tel:` action, and missing `pages` array (`< 3` pages).

---

## 4. Evaluation Stages & Methodology

Run isolated stage benchmarks (all combinations of `gemini-3.8-flash` and `gemini-3.5-flash-lite`) AND end-to-end pipeline runs:

| Stage | Task Evaluated | Exact Inputs | Outputs Saved & Checked |
|---|---|---|---|
| **Stage 1: Understanding User Requirements & Business Info** | Extract/infer archetype, operating model, primary CTA goal, contradictions, missing high-impact info (`BusinessInferenceSchema`). | Short/ambiguous 2-line briefs + complex `BusinessProfile` edge cases. | Accuracy against ground-truth labels; non-classification of clinics/services as ecommerce; missing-field detection. |
| **Stage 2: Website-Generation Prompt Synthesis** | Generate a structured, grounded section/copywriter brief from normalized `BusinessProfile` without inventing unprovided claims. | Normalized `BusinessProfile` (especially sparse briefs `BM-05`–`BM-09`). | Objective check that every user service/asset/CTA appears in prompt & zero banned claims (`testimonial`, `rating`, `award`, unprovided numbers) are injected. |
| **Stage 3: Site Planning (Structure, Pages, Sections)** | Produce valid `SitePlanSchema` selecting 4+ coherent pages, appropriate component types, and configured CTA targets. | `BusinessProfile` + design preferences (`choose_for_me` & explicit families). | `SitePlanSchema` pass rate; goal-to-CTA alignment; zero hallucinated unconfigured actions (e.g., no `tel:` when phone omitted). |
| **Stage 4: Content & Structured Document Generation** | Generate structured props for all sections across planned pages (`SECTION_PROP_SCHEMAS` + `responseJsonSchema`). | Planned page/section context + strict grounded business facts. | Schema validity rate (first-pass vs. after repair), strict unknown-key rejection, AST URL safety, zero fabricated claims. |
| **Stage 5: Complete Renderable Website Assembly** | End-to-end orchestration (`BM-01`–`BM-09`) assembled into `WebsiteDocument` -> `runWebsiteQa()` -> React SSR render (`WebsiteRenderer`). | Complete `BusinessProfile` through multi-stage pipeline. | End-to-end completion rate (with zero `FixtureProvider` hiding failures), `runWebsiteQa()` pass/Blocker count, clean `renderToString` HTML without runtime React throws. |
| **Stage 6: Editing Existing Sections** | Apply natural-language edit instruction to one `sectionId` cleanly (`updateWebsiteSection` contract). | Existing valid `WebsiteDocument` + target `(pageSlug, sectionId)` + edit prompt. | Target schema validity, edit accuracy to user request, **zero unintended mutation** of neighboring sections/pages. |
| **Stage 7: Error Fixing & Invalid Output Recovery** | Repair malformed JSON or Zod-invalid section/plan payload using Zod error feedback without dropping real business data or adding unsafe URLs. | Curated `6` broken payloads (`SyntaxError`, `.strict()` violations, `javascript:` URLs). | Repair success rate (`1st` retry pass rate), zero residual security bypasses, preservation of existing user content. |

### Two-Phase Stage Matrix (Independent Baselines First, Evidence-Driven Hybrids Second)
Rather than assuming any hybrid split is optimal beforehand, execution follows two disciplined steps:
1. **Step 1 — Independent Baseline Arms (Stages 1–7 on single models):**
   - **Arm A (`uniform-3.8-flash`):** Stages 1–7 executed independently on `gemini-3.8-flash`.
   - **Arm B (`uniform-3.5-flash-lite`):** Stages 1–7 executed independently on `gemini-3.5-flash-lite`.
2. **Step 2 — Hypothesis-Tested Hybrids & Reverse Combinations (informed by Step 1 stage metrics):**
   - **Arm C (Hypothesis — Reasoning Heavy / High-Throughput Bulk Copy):** `gemini-3.8-flash` for Stages 1, 2, 3, 6, 7 + `gemini-3.5-flash-lite` for Stage 4 (bulk section content). *Treated strictly as a hypothesis to test against Arms A & B.*
   - **Arm D (Reverse Hypothesis):** `gemini-3.5-flash-lite` for Stages 1, 2, 3 + `gemini-3.8-flash` for Stages 4, 6, 7.
   - **Data-Driven Custom Matrix:** The runner inspects Step 1 per-stage objective scores/latency/cost and derives a custom `stage -> best model` allocation to test directly alongside Arms C and D.

Each run logs `runId`, git SHA, exact prompt version, model matrix, per-call thinking config, timestamps, retries, and complete unedited outputs for reproducibility.

---

## 5. Reproducible Scoring System

Use a two-part scoring pipeline combining an **Automated Score (`0–100`)** and a **Normalized Human Score (`0–100`)**:

$$\text{Final Score} = (\text{Automated Score} \times 0.65) + (\text{Human Score} \times 0.35)$$

### 5.1 Automated Score (`0–100`, deterministic script computation)
- **Schema Validity Rate (`25 pts`):** First-attempt pass percentage across `BusinessInferenceSchema`, `SitePlanSchema`, `SECTION_PROP_SCHEMAS`, and `WebsiteDocumentSchema`.
- **Render & QA Integrity (`20 pts`):** `WebsiteRenderer` SSR renders cleanly with zero runtime exceptions (`10 pts`) + `runWebsiteQa()` passes with `0` Blockers (`10 pts`).
- **Business Factuality & Anti-Hallucination (`25 pts`):** Deterministic checks comparing outputs against `BusinessProfile`:
  - User business name, location (if given), and all `servicesOrProducts` preserved.
  - Zero unauthorized `tel:` / `mailto:` / `whatsapp` / external URLs when not in input; zero `testimonial-list` fabricated reviews when no customer testimonials supplied; automated regex flags for invented numbers/years/ratings/certifications/prices.
  - Provided customer asset URLs referenced cleanly.
- **Edit & Error-Repair Precision (`15 pts`):** Target section edit schema pass + zero non-target diff + repair success count.
- **Latency & Execution Discipline (`15 pts`):** Objective operational reliability (first-pass schema completion without timeout/abort + p95 stage latency efficiency score). *(Token/USD expenditure is tracked separately as economic Pareto metrics.)*

### 5.2 Blind Human Quality Score (normalized `0–100`)
Generated websites/outputs from tested arms are exported as **blind labeled static HTML previews (`Candidate-<id>`)** stripping model IDs, costs, and token metrics so reviewers score objectively without bias across four `1–5` dimensions:
1. **Copy Relevance & Tone Consistency** (`1–5`)
2. **Requirement & Conversion Goal Alignment** (`1–5`)
3. **Visual Design & Layout Coherence** (`1–5`)
4. **Edit Naturalness** (`1–5`)

Raw rubric ratings (`total ∈ [4, 20]` across the 4 dimensions, mean `∈ [1, 5]`) normalize cleanly onto `[0, 100]`:

$$\text{Human Score} = \frac{(\sum_{i=1}^{4} r_i) - 4}{16} \times 100$$

No winner is declared until both Automated Scores (`0–100`) and Blind Human Scores (`0–100`) are recorded and merged using `(Automated × 0.65) + (Human × 0.35)` across repeated trials (`>= 2`).

---

## 6. Token Usage & Actual API Expenditure Measurement

Track actual provider telemetry independently of customer credits cleanly:

1. **Per-Call Raw Telemetry (`provider_reported` vs `unavailable`):**
   - Extract exact fields from `@google/genai` `response.usageMetadata`:
     - `promptTokenCount` (`promptTokens`)
     - `candidatesTokenCount` (`candidatesTokens`)
     - `thoughtsTokenCount` (`thoughtsTokens`, recorded separately where present)
     - `totalTokenCount` (`totalTokens`)
   - If `usageMetadata` or any sub-field is omitted by the SDK on an attempt (including aborted timeouts or 4xx/5xx failures), store `null` and `usageSource: 'unavailable'` — **never invent `|| 400` defaults**.
   - Record latency (`durationMs`), attempt number, and error category (`timeout`, `rate_limit_429`, `server_5xx`, `invalid_json`, `schema_error`, `auth_config`).
2. **Verified Official Pricing Catalog (Server-Side Only):**
   - Pricing sourced from official Gemini API docs (`ai.google.dev/gemini-api/docs/pricing`, tracked with `pricingVersion` & `effectiveDate`):
     - `gemini-3.8-flash` (introductory rate through `2026-12-31`): **`$0.75 / 1M` input tokens**, **`$3.75 / 1M` output tokens** *(from `2027-01-01`: `$1.50 / 1M` input, `$7.50 / 1M` output)*.
     - `gemini-3.5-flash-lite` (standard paid tier): **`$0.30 / 1M` input tokens**, **`$2.50 / 1M` output tokens**.
   - Per official Gemini billing docs, `thoughtsTokenCount` is billed at the **output token rate** (`outputCostUsd = ((candidatesTokens ?? 0) + (thoughtsTokens ?? 0)) / 1_000_000 * outputRatePer1M`, avoiding double-counting if `candidatesTokenCount` excludes thoughts as documented in `usageMetadata` where `total = prompt + candidates + toolUsePrompt + thoughts`). Exact `rawUsageMetadata` is saved alongside calculations for auditability!
   - If `thoughtsTokenCount` or `candidatesTokenCount` is unavailable on a failed call, record `costStatus = 'unavailable'` rather than manufacturing a dollar figure.
3. **Aggregation:** Compute per-stage and end-to-end cost (`USD`), total tokens, p50/p95 latency, and **effective cost per valid site** (`totalSpendIncludingFailures / validSitesCount`) so retries and failed JSON responses count honestly toward true model economics!
4. **Privacy:** `GEMINI_API_KEY`, raw provider errors, token telemetry JSONs, and USD cost breakdowns remain strictly in gitignored server-local output files (`benchmark-results/`), never exposed in client code or committed to Git.

---

## 7. Required Files & Implementation Changes (Once Approved)

To keep Phase 1/Phase 2 production code untouched until Phase 3 begins:

- **`.gitignore`:** Add `benchmark-results/` so raw AI outputs and private cost telemetry cannot accidentally be committed.
- **New Benchmark Modules (Isolated under `benchmark/` + `scripts/run-benchmark.ts` — never imported by `src/app/`):**
  - `benchmark/types.ts`: Strong types for 7 stages, model matrices, raw telemetry, cost records, automated `0–100` breakdown, normalized `0–100` human rubric, and combined `0.65 / 0.35` score.
  - `benchmark/models.ts`: Configurable model catalog & verified official pricing table (`gemini-3.8-flash`, `gemini-3.5-flash-lite`), `@google/genai` direct adapter (`responseJsonSchema`, `thinkingConfig`, `AbortController`, zero cross-model fallback), `verifyModelAccess()` preflight probe, and exact `usageMetadata` extraction.
  - `benchmark/schemas.ts`: Gemini-compatible `responseJsonSchema` definitions and local strict Zod validators for Stages 1–7.
  - `benchmark/datasets.ts`: 9 independent business scenarios (`BM-01`–`BM-09`), 6 edit tasks, and 6 malformed-payload repair cases.
  - `benchmark/prompts.ts`: Identical stage prompts shared fairly by all tested models (zero model-biased prompt tuning) + Stage 5 multi-section assembly without `FixtureProvider`.
  - `benchmark/evaluators.ts`: Deterministic evaluators (Zod schemas, security AST checks, anti-hallucination factuality checks, `runWebsiteQa()`, `WebsiteRenderer` SSR check via `renderToString`, edit diff isolation).
  - `benchmark/scoring.ts`: Automated `0–100` score calculator, normalized `0–100` human rubric scorer, `(Automated × 0.65) + (Human × 0.35)` merger, blind HTML preview exporter, and data-driven hybrid recommendation generator.
  - `benchmark/runner.ts` / `scripts/run-benchmark.ts`: Parallelized standalone-first & hybrid CLI runner writing private artifacts to `benchmark-results/<runId>/`.
- **Execution Documentation (`BENCHMARK-EXECUTION-GUIDE.md`):** Step-by-step instructions for preflight API verification, Phase A standalone run, Phase B hybrid/reverse comparison, and blind human review scoring.
- **Offline Tests for Benchmark Infrastructure (`tests/benchmark.test.ts`):** Mocked `@google/genai` unit tests validating zero model fallback, exact `usageMetadata` pass-through (including `null` when missing), USD pricing math with `thoughtsTokenCount`, `(Automated × 0.65) + (Human × 0.35)` formula, 9 independent datasets, anti-hallucination assertions, blind output anonymization, and zero production imports.

No changes to `src/app/**`, `src/engine/**`, `src/lib/auth.ts`, `src/lib/persistence/**`, `supabase/migrations/**`, or existing credit billing rules.

---

## 8. Test & Verification Strategy

Before executing live paid Gemini benchmark runs:
1. **Offline Verification (`tests/benchmark.test.ts`):** Verify benchmark runner, telemetry extraction, USD calculator (`gemini-3.8-flash` vs `gemini-3.5-flash-lite`), evaluator pass/fail logic, `(Automated × 0.65) + (Human × 0.35)` scoring, and zero production/Phase-2 side effects using mocked `@google/genai` responses.
2. **Dry-Run & Hygiene Checks:** Confirm `npx tsc --noEmit`, `npm test`, `npm run build`, and `git diff --check` remain green, and verify no benchmark code is imported into `.next` client bundles.
3. **Controlled Live Benchmark Execution (requires valid `GEMINI_API_KEY` + user approval):** Run `scripts/run-benchmark.ts --preflight-only` first to verify live API access and `usageMetadata` against both `gemini-3.8-flash` and `gemini-3.5-flash-lite`, then execute Phase A standalone (`BM-01`–`BM-09` + Edit + Repair), analyze stage telemetry, and run Phase B hybrid/reverse combinations in bounded concurrency.

---

## 9. Expected Deliverables & Completion Criteria

Implementing and running the approved benchmark system will produce:
1. Isolated, test-covered benchmark harness (`benchmark/` + `scripts/run-benchmark.ts` + `tests/benchmark.test.ts`).
2. `benchmark-results/<runId>/raw-outputs/` (gitignored): Exact raw JSON/text responses, `usageMetadata`, latencies, and errors per stage/model/trial.
3. `benchmark-results/<runId>/blind-previews/` (gitignored): Anonymized HTML previews rendered via `WebsiteRenderer` + `human-rubric-template.json` for unbiased human inspection.
4. `AI-MODEL-BENCHMARK-RESULTS-AND-RECOMMENDATION.md` (sanitized summary without secrets/keys): Evidence-backed comparison table of Stage 1–7 automated (`0–100`), human (`0–100`), and combined `(Automated × 0.65) + (Human × 0.35)` scores, p50/p95 latency, actual tokens, USD cost per valid website, standalone vs. hybrid findings, and concrete model selection recommendation for Phase 3.

**Completion Criteria:** Benchmark code passes offline tests + `tsc` + `build`; live Gemini preflight verifies API entitlement; Phase A standalone and Phase B hybrid/reverse runs complete cleanly; missing `usageMetadata` (if any) is reported honestly; blind human + automated scores are compiled using the exact weighted formula before locking `GEMINI_MODEL` in Phase 3.

---

## 10. Risks & Limitations

1. **Thinking-Token Variance (`gemini-3.8-flash`):** Official docs note `gemini-3.8-flash` does not support `minimal` thinking (returns an error; supports `low`, `medium`, `high`). Higher thinking levels increase latency and output token cost; benchmark runs record explicit thinking configuration alongside `thoughtsTokenCount`.
2. **Rate Limits / 429 Throttling During Parallel Runs:** Running parallel multi-section builds across 9 businesses × multiple arms can hit Google AI Studio Tier-1 RPM/TPM caps. The runner bounds concurrency (`3` requests/model by default) and tracks retry overhead separately.
3. **Promotional Pricing Window:** Official docs show `gemini-3.8-flash` introductory rates (`$0.75 / $3.75`) expire `2026-12-31`, doubling to `$1.50 / $7.50` on `2027-01-01`. Benchmark reports calculate costs under **both** introductory (2026) and standard (2027) rates.
4. **Non-Determinism Across Trials:** LLM outputs vary across runs; single-trial rankings are unreliable. Running `>= 2` trials at controlled temperature (`0.1`–`0.2` for schemas/repairs, `0.3` for copy) quantifies stability vs. quality variance.
5. **External Model Availability:** Both model strings appear in official documentation, which does not automatically confirm key entitlement or quota in a user's project; live `--preflight-only` checks must pass before full benchmark runs.
