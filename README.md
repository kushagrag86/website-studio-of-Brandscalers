# Website Studio 2.0

A multi-tenant business website builder powered by Next.js, Supabase, and structured Google Gemini AI generation with strict schema validation, immutable revision history, and fixed customer credit accounting.

---

## 1. Purpose & Supported Business Use Cases

Website Studio 2.0 builds multi-page, section-driven business websites tailored to verified business profiles without allowing AI models to emit arbitrary code or fabricate business claims.

Supported categories and goals include:
- Retail stores, online catalogues, and ecommerce brands
- Healthcare clinics and wellness practices
- Restaurants, cafes, hospitality venues, and events
- Local trades, service-area businesses, agencies, and professional services
- Education providers, creators, portfolios, and nonprofits
- Customer conversion paths strictly grounded in verified inputs: contact enquiries, phone calls, WhatsApp conversations, bookings, and physical locations

---

## 2. Production Architecture (Vercel + Supabase)

- **Web & API Application:** Next.js App Router (targeted for Vercel hosting) with centralized Zod server environment validation (`src/lib/env.ts`), bounded 64 KB JSON parsing (`src/lib/http.ts`), and strict URL/action safety validation (`src/lib/url-safety.ts`).
- **Authentication & Multi-Tenant Persistence:** Supabase Auth (`@supabase/ssr`) and Supabase PostgreSQL with forced Row-Level Security (`auth.uid() = user_id`), optimistic draft revision locking, immutable `website_revisions`, and per-user/IP rate limiting (`supabase/migrations/`).
- **AI Provider (Gemini Only):** Google Gemini API via `@google/genai` with server-side model routing (`src/engine/generation/model-routing.ts`) and bounded retry/backoff/timeout handling (`src/engine/generation/retry-policy.ts`). No third-party AI fallback providers or silent cross-model switching are used.
- **UI & Design Tokens:** Scoped `.bs` component renderer supporting 12 schema-validated core section components across responsive viewports (`WebsiteRenderer.tsx`).

---

## 3. Five-Stage Generation Pipeline & Model Allocation

Every website build runs through an explicit five-stage workflow:

| Stage | Responsibility | Server Assignment | Approval Status |
|---|---|---|---|
| Stage 1 | Business understanding & verified fact extraction | `gemini-3.8-flash` (`low` thinking) | Benchmark-approved |
| Stage 2 | Generation brief & conversion prompt synthesis | `gemini-3.8-flash` (`low` thinking) | Benchmark-approved |
| Stage 3 | Structured site plan & page/section allocation | `gemini-3.5-flash-lite` (`minimal` thinking) | Benchmark-approved |
| Stage 4 | Strict schema-validated section content generation | `gemini-3.5-flash-lite` (`minimal` thinking) | Benchmark-approved |
| Stage 5 | Deterministic website assembly, completeness gate & QA | Deterministic workflow (no AI call) | Deterministic |
| Edit / Repair | Targeted single-section edits & bounded repair | Configurable (`GEMINI_EDIT_MODEL` / `GEMINI_REPAIR_MODEL`, default `gemini-3.5-flash-lite`) | Unbenchmarked configurable default |

### Static Reusable-Template Fallback
When a customer selects the static template mode (or when explicit fallback recovery is requested after an AI failure), `static-fallback.ts` assembles a complete multi-page website exclusively from verified customer details and supplied assets without fabricating testimonials, ratings, credentials, opening hours, addresses, or phone numbers.

---

## 4. Customer Credit Policy & Internal Accounting Separation

Customer credit rules are fixed and completely independent of AI token counts or provider billing:

| Operation | Customer Credits |
|---|---:|
| New verified account grant | `+1,000` credits |
| Successful AI website build (`/api/generate`) | `250` credits |
| Successful AI section edit (`/api/edit`) | `2` credits |
| Complete static reusable-template build | `0` credits |
| Failed AI build or edit | `0` credits (reserved credits refunded automatically) |

AI builds and edits settle website revisions, credit commits, and generation state updates atomically in PostgreSQL (`finalize_generation_settlement`). Server-side AI telemetry (`ai_usage_events`), provider expenditure records (`ai_cost_events`), stage audit events (`generation_stage_events`), and reconciliation findings (`generation_reconciliation_findings`) remain strictly internal behind `service_role` database access and are never exposed in customer APIs or browser state.

---

## 5. Local Development Setup

### Prerequisites
- Node.js `v20+`
- Docker Desktop + Supabase CLI (for local PostgreSQL integration testing)
- Environment file copied from `.env.example`

```powershell
# Install dependencies
npm install

# Start local development server (offline in-memory mode when authorized via .env)
npm run dev

# Start local Supabase stack and apply migrations
npx supabase start
npx supabase migration up
```

---

## 6. Testing & Verification Commands

```powershell
# TypeScript typecheck
npx tsc --noEmit

# Full offline Vitest unit, schema, security, and failure-injection suite
npm test

# Production Next.js build check
npm run build

# Live local Supabase PostgreSQL integration suite
npx supabase status -o env
# Export RUN_LOCAL_SUPABASE_TESTS=true, LOCAL_SUPABASE_URL, LOCAL_SUPABASE_ANON_KEY, LOCAL_SUPABASE_SERVICE_ROLE_KEY
npx vitest run tests/integration/supabase.local.spec.ts
```

---

## 7. Current Status & Limitations

- Core security boundaries, authentication, multi-tenant PostgreSQL persistence, atomic AI generation/edit settlement, internal accounting isolation, and automated test suites are implemented up through Phase 3.
- Customer asset uploads, form enquiry delivery, website publishing/custom domains, and production deployment remain scheduled for upcoming phases and are not yet enabled for production use.
