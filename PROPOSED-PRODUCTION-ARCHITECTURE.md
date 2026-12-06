# PROPOSED PRODUCTION ARCHITECTURE — WEBSITE STUDIO 2.0

**Project:** Website Studio 2.0 (`website-builder-2.0`)  
**Document Status:** **PROPOSED FOR APPROVAL — NO INFRASTRUCTURE BUILT OR MODIFIED**  
**Date:** 2026-12-07

---

## Executive Summary

Website Studio 2.0 currently runs as an **unauthenticated, in-memory Next.js 15 App Router prototype** (`src/app/page.tsx`, `/api/plan`, `/api/generate`). While the core Zod schemas, local business-inference rules, 12-component BrandScalers renderer, and deterministic QA checks provide a strong application nucleus, the repository lacks every foundational production capability required for a Lovable-like SaaS website builder: customer authentication, tenant isolation, persistent storage, version history, server-authoritative billing, asset uploads, enquiry delivery, rate limiting, and permanent published URLs.

### Recommended Minimum Production Architecture
- **Application & Hosting:** **Next.js 15 App Router deployed on Vercel** (zero-config SSR, API routes, dynamic published site routes `/sites/[siteSlug]`, and wildcard/custom domain support).
- **Auth, Database & Object Storage:** **Supabase (Free Tier → Pro as needed)** providing:
  - **Supabase Auth** (email/password + OAuth) with HTTP-only SSR cookies (`@supabase/ssr`).
  - **Supabase Postgres with Row-Level Security (RLS)** for customers, projects, website revisions, credit transactions, enquiries, and **internal-only** AI telemetry tables (inaccessible to client/public roles).
  - **Supabase Storage** for customer-uploaded logos/photos (`customer-assets` bucket) with server-side MIME/magic-byte validation.
- **Local & Test Isolation:** Wrap persistence behind a thin server-side repository interface (`src/lib/persistence/`) with a **local file/in-memory adapter for offline tests**, ensuring `npm test` runs deterministically without external services or paid API calls.
- **AI Provider:** **One explicitly configured Google Gemini model** via `@google/genai` (no multi-provider or multi-model switching), paired with an **atomic, zero-credit static reusable-template fallback**.
- **Billing & Privacy:** Strictly separate **Customer Credits** (`250` build / `2` AI edit / `0` static fallback), **Actual AI Token Usage**, and **Actual Provider USD Expenditure** in server-only tables; **never expose AI tokens, model names, or USD costs to customers**.

### First Implementation Phase
Begin with **Phase 1: Repository Architecture Decisions & Security Foundation** (`TASK-01`, `TASK-03`), locking down centralized server environment validation, strict URL/upload allowlists, sanitized error handling, and rate-limiting interfaces before wiring persistence and auth in Phase 2.

---

## 1. Existing Repository Foundations vs. Missing Pieces

### Verified Existing Foundations (Observed in Current Repo)
- **Framework:** Next.js `15.5.28` (App Router) + React `19.3.1` + TypeScript `5.9.3` (`strict: true`).
- **Domain Schemas (`src/engine/schemas/`):** `BusinessProfileSchema`, `MinimalIntakeSchema`, `BusinessInferenceSchema`, `AdaptiveQuestionSchema`, `SitePlanSchema`, `WebsiteDocumentSchema`.
- **Deterministic Inference & Questions:** `inferBusinessProfile()` (`src/engine/inference/rules.ts`) and `QUESTION_CATALOG` (`src/engine/adaptive-questions/catalog.ts`).
- **AI Adapter Skeleton (`src/engine/generation/`):** `@google/genai` SDK wrapper (`GeminiProvider`), `UsageLedger`, `generateWebsiteFromProfile()` pipeline.
- **Renderer & Design System (`src/engine/renderer/`, `src/styles/brandscalers-library.css`):** Scoped `.bs` tokens + 12 React components.
- **QA & Export Contracts (`src/engine/qa/checks.ts`, `src/engine/export/`):** `runWebsiteQa()`, `StudioExportBundle` v1.0, `publishWebsiteDocument()`.

### Verified Absent Foundations
- Zero authentication packages (`@supabase/ssr`, `next-auth`, etc.) or session checks.
- Zero database packages (`@supabase/supabase-js`, `prisma`, `drizzle-orm`, `better-sqlite3`), migrations, or persistent repositories.
- Zero file upload routes, enquiry endpoints, AI-edit endpoints, or published site routes (`/sites/...`).
- Zero rate limiting, idempotency storage, or server-side credit balance enforcement.
- Zero ESLint or Playwright browser test tooling.

---

## 2. Capability-by-Capability Minimum Architecture

### 2.1 Customer Registration & Authentication
- **Exists:** None. API routes (`/api/plan`, `/api/generate`) are public.
- **Missing:** Sign-up, login, logout, password reset, session verification in Server Components and API Route Handlers, and test-auth bypass guard (strictly non-prod).
- **Simplest Architecture:** **Supabase Auth** via `@supabase/ssr` with HTTP-only cookies and a single `requireAuthenticatedUser()` server helper used by all mutating/AI API routes.
- **Dependencies:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- **Cost:** Free tier supports up to 50,000 monthly active users.

### 2.2 Secure Multi-Customer Project Isolation
- **Exists:** None. `BuilderPage` holds one active `WebsiteDocument` in client React state.
- **Missing:** `owner_id` / `tenant_id` ownership columns, server-side authorization checks, and database isolation policies.
- **Simplest Architecture:** Every customer-owned table (`projects`, `website_revisions`, `project_assets`, `credit_transactions`, `enquiries`) includes `user_id uuid NOT NULL REFERENCES auth.users(id)`. Enforce both **Postgres Row-Level Security (`auth.uid() = user_id`)** and **explicit `.eq('user_id', user.id)` checks** in server handlers. Never trust client-supplied `userId`, `balance`, or `projectId` ownership.
- **Dependencies:** Supabase Auth (`2.1`) + Postgres (`2.3`).

### 2.3 Persistent Project & Generated Website Storage
- **Exists:** Static JSON fixtures (`src/fixtures/*.json`) and React `useState`.
- **Missing:** Project list/dashboard, draft saving, returning-user resume, and business profile persistence.
- **Simplest Architecture:** Two core Postgres tables:
  - `projects`: `id`, `user_id`, `name`, `slug` (unique public handle), `business_profile_json`, `status` (`draft` | `published`), `active_draft_revision_id`, `published_revision_id`, `created_at`, `updated_at`.
  - Plus local JSON/in-memory mock repository for offline unit/E2E tests.
- **Dependencies:** `2.1`, `2.2`.

### 2.4 Website Revisions & Version History
- **Exists:** `Section.version` integer incremented in `editor-core.ts`; `publish-adapter.ts` hardcodes `version = previousDoc ? 2 : 1`.
- **Missing:** Immutable revision history, undo/restore to prior revision, draft vs. live separation (editing a published site must not mutate the live version until republished).
- **Simplest Architecture:** Append-only `website_revisions` table: `id`, `project_id`, `user_id`, `version_number` (monotonic per project), `document_json` (validated `WebsiteDocument`), `change_source` (`ai_build` | `ai_edit` | `manual_edit` | `static_fallback` | `restore`), `is_published_snapshot`, `created_at`. Updating a section creates/updates a draft revision while `published_revision_id` stays untouched until explicit publish.
- **Dependencies:** `2.3`.

### 2.5 Customer Credit Balance & Transaction Records (Strict Internal Separation)
- **Exists:** `UsageLedger` (`src/engine/generation/budget.ts`) runs per-request in memory and erroneously couples credits (`totalTokens / 75`) to tokens while exposing `ledger` and USD cost to `/api/generate` and `page.tsx`.
- **Missing:** Persistent customer balance, atomic debit/refund, idempotency keys, and separation of internal AI usage/USD expenditure from customer credits.
- **Simplest Architecture — Three Strictly Isolated Server-Side Systems:**
  1. **Customer Credit Accounting (Customer-Visible Balance Only):**
     - `credit_accounts`: `user_id`, `balance`, `updated_at`.
     - `credit_transactions`: `id`, `user_id`, `project_id`, `idempotency_key` (unique), `operation_type` (`initial_grant` | `ai_build` | `ai_edit` | `static_fallback` | `refund` | `admin_adjustment`), `credits_delta` (**`-250` on successful AI build, `-2` on successful AI edit, `0` on static fallback or failure**), `status` (`reserved` | `committed` | `rolled_back`), `created_at`.
     - Executed atomically via Postgres stored function (`reserve_credits` / `commit_credits` / `refund_credits`) with `SELECT ... FOR UPDATE` and `idempotency_key` uniqueness so concurrent duplicate clicks cannot double-charge.
  2. **Actual AI Usage Accounting (INTERNAL ONLY — Never Sent to Client):**
     - `internal_ai_usage_logs` (RLS: `service_role` only — **zero `anon` or `authenticated` SELECT policies**): `id`, `correlation_id`, `user_id`, `project_id`, `operation` (`ambiguity` | `plan` | `build_sections` | `ai_edit`), `model_id`, `attempt_number`, `status` (`success` | `failed` | `timed_out` | `validation_failed`), `prompt_tokens`, `candidates_tokens`, `thoughts_tokens`, `total_tokens`, `latency_ms`, `raw_usage_available` (boolean), `created_at`.
  3. **Actual AI Provider Expenditure (INTERNAL ONLY — Never Sent to Client):**
     - `internal_provider_costs` (or columns on `internal_ai_usage_logs`, `service_role` only): `pricing_version`, `input_rate_per_1m`, `output_rate_per_1m`, `calculated_cost_usd` computed server-side from verified official Gemini pricing (`prompt_tokens * input_rate + (candidates_tokens + thoughts_tokens) * output_rate`), including retries and failed attempts where usage metadata was returned.
- **Strict Privacy Boundary:** Public/customer API responses (`/api/plan`, `/api/generate`, `/api/edit`, `/api/projects`, `ExportModal`, `PublishModal`) **never** return `ledger`, token counts, model identifiers, retry counts, pricing rates, or USD costs. Customer endpoints return only customer credit balance / transaction summary (`-250`, `-2`, `0`).

### 2.6 Original Customer Image & Asset Storage
- **Exists:** `AssetSchema` in `business-profile.ts`; `IntakeModal` hardcodes `assets: []`; `SiteHeader` ignores `logoUrl`.
- **Missing:** Upload endpoint, file validation, object storage, and binding of customer photos/logos into generated sites.
- **Simplest Architecture:** `POST /api/assets` accepts `multipart/form-data` (authenticated, rate-limited), enforces **JPEG/PNG/WebP allowlist** via magic-byte inspection (explicitly blocking SVG/HTML/executables), max 5 MB per file, stores in **Supabase Storage** (`customer-assets/{user_id}/{project_id}/{uuid}.{ext}`), and records metadata in `project_assets` (`id`, `project_id`, `user_id`, `kind`, `storage_path`, `public_url`, `alt_text`, `created_at`). Generation pipelines prioritize `project_assets` over placeholders and never overwrite customer photos with random stock photos.
- **Dependencies:** `2.1`, `2.2`, `TASK-03`.
- **Cost:** Supabase Storage free tier includes 1 GB storage + 2 GB bandwidth.

### 2.7 AI Generation & Editing
- **Exists:** `GeminiProvider` (`@google/genai`), `generateWebsiteFromProfile()`, manual `SectionEditor` (0 credits).
- **Missing:** Single explicit model enforcement, `responseJsonSchema`, `AbortController` timeouts, atomic static fallback, and **2-credit AI-powered section/site edit endpoint** (`POST /api/edit`).
- **Simplest Architecture:**
  - Configure one explicit model via `GEMINI_MODEL` (server env). No cross-provider or multi-model fallback.
  - Bounded transient retry (max 1 retry on 429/503/network timeout) with per-attempt internal telemetry.
  - **Atomic Fallback:** If planning or section generation fails after bounded retry/validation, discard any partial AI output, refund/avoid any credit charge (`0` credits), and generate a **complete static website** from category-specific reusable templates populated strictly with verified customer data and customer-uploaded assets.
  - **AI Edit (`POST /api/edit`):** Reserves `2` credits via `idempotency_key`, sends only the targeted section schema + customer edit prompt to Gemini, Zod-validates the patched section, commits `2` credits only on valid save (or `0` credits + preserves prior revision on failure). Manual `SectionEditor` edits remain `0` credits and make zero AI calls.
- **Dependencies:** `2.4`, `2.5`, `TASK-05`.

### 2.8 Rate Limiting & Abuse Prevention
- **Exists:** None.
- **Missing:** Request rate limits, payload size caps, concurrency locks.
- **Simplest Architecture:**
  - Enforce 64 KB JSON body size limit (`413 Payload Too Large`) on JSON endpoints and 5 MB on `POST /api/assets`.
  - Sliding-window / token-bucket rate limiter backed by **Upstash Redis** (free tier: 10,000 commands/day) when `UPSTASH_REDIS_REST_URL` is set, with a Postgres/in-memory fallback for single-instance/dev use (e.g., max 5 AI builds/hour and 20 AI edits/hour per user; max 10 contact form submissions/hour per IP).
- **Dependencies:** `2.1` (user key) and IP extraction for public enquiry form.

### 2.9 Enquiry Storage & Delivery
- **Exists:** `ContactForm.tsx` sets local state `submitted = true` with `isDemoMode: true`.
- **Missing:** Server-side enquiry submission endpoint, persistence, spam throttling, and email notification.
- **Simplest Architecture:**
  - `POST /api/enquiries`: Public rate-limited endpoint accepting `{ projectId, websiteSlug, fields }` for published sites, validating against the site's form schema + honeypot field, and persisting into Postgres `enquiries` (`id`, `project_id`, `owner_user_id`, `payload_json`, `delivery_status`, `created_at`).
  - **Delivery:** If `RESEND_API_KEY` is configured and business contact email is verified/present, send email via **Resend** (free tier: 3,000 emails/month) and set `delivery_status = 'emailed'`; otherwise set `delivery_status = 'stored_in_inbox'` and show enquiries in the customer's project dashboard (never claiming email was sent if unconfigured).
- **Dependencies:** `2.3`, `2.8`.

### 2.10 Website Publishing & Permanent URLs
- **Exists:** `publishWebsiteDocument()` outputs downloadable JSON bundle (`StudioExportBundle`).
- **Missing:** Server-side QA verification before publish, persisted live snapshot, permanent shareable URLs, and rollback safety.
- **Simplest Architecture:**
  - `POST /api/publish`: Authenticated endpoint that loads candidate draft revision, executes `runWebsiteQa()` server-side, **blocks if any Blocker or critical P0/P1 failure exists**, marks revision `is_published_snapshot = true`, updates `projects.published_revision_id` atomically, and serves the published multi-page site permanently at **`/sites/[slug]`** (and `/sites/[slug]/[pageSlug]`) via Next.js App Router dynamic routes using `WebsiteRenderer` in read-only live mode.
  - On publish failure, `projects.published_revision_id` remains unchanged. Custom domains/DNS remain explicitly labeled `"Not connected"` unless a verified domain registrar/Vercel Domains API integration is added later.
- **Dependencies:** `2.3`, `2.4`, `TASK-11`.

---

## 3. Deployment Options Evaluation

| Option | Fit with Existing Repo | Pros | Cons | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Option A: Vercel (Next.js App) + Supabase (Auth/Postgres/Storage)** | **Native fit** — existing repo is Next.js 15 App Router; `DECISIONS.md` and `spec.md` already specify Supabase contracts | Zero DevOps/Docker overhead; Hobby/Free tiers cover MVP (`Vercel Hobby` + `Supabase Free` + `Resend Free`); native Next.js SSR/ISR for `/sites/[slug]`; Postgres RLS enforces tenant isolation at DB layer | Requires configuring external Supabase env vars for production (local test adapter still keeps CI/unit tests offline) | **RECOMMENDED** |
| **Option B: Single VPS / Container (Next.js + SQLite + local disk uploads)** | Moderate — requires adding `Dockerfile`, reverse proxy, volume backups, SQLite locking | Single box, zero external DB vendor | No managed Auth/OAuth, manual TLS/backups/custom-domain routing, single-node scaling bottleneck, local disk uploads complicate multi-instance scaling | Not recommended for production SaaS |
| **Option C: Netlify / Cloudflare Workers + External Postgres** | Moderate — Next.js App Router + `@google/genai` Node runtime features need adapter tuning | Good edge CDN | Edge runtime incompatibilities with Node `crypto`/file/SDK features; extra adapter complexity over Vercel | Unnecessary friction |

---

## 4. Assumptions Requiring Owner Approval Before Implementation

1. **Platform Choice:** Approve **Vercel + Supabase (Postgres, Auth, Storage)** (plus optional **Resend** for enquiry emails and **Upstash Redis** for multi-instance rate limiting), paired with a local in-memory/file persistence adapter for offline Vitest & Playwright tests.
2. **Canonical Gemini Model ID:** Approve the exact single Gemini model endpoint string to lock into `GEMINI_MODEL` (recommended: `gemini-3.5-flash-lite` at official rates `$0.30 / 1M` input and `$2.50 / 1M` output+thinking, or `gemini-3.1-flash-lite` at `$0.25 / 1M` input and `$1.50 / 1M` output+thinking).
3. **New Account Starting Credit Grant:** Confirm initial credit allocation for newly registered accounts (e.g., `spec.md` mentions `1,000` credits for new accounts; requires explicit confirmation before coding signup trigger).
4. **Domain-Specific Component Scope (`KB-08`):** Confirm whether Phase 4 should add new manifest components (`product-catalogue`, `menu-list`) now or restrict the initial production release to the 12 core components plus verified external booking/WhatsApp/catalogue action flows.
