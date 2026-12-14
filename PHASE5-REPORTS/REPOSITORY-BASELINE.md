# Phase 5 — Repository Baseline

**Audit Date:** 2026-12-13  
**Mode:** Read-Only Audit & Planning (No application code, migrations, config, or storage modified)

## 1. Git & Working Tree State
- **Branch:** `main`
- **HEAD Commit:** `079ace0c10a513a3c855144302f26d6c925d92c1` (`fix: finalize phase 4 onboarding remediation`)
- **Working Tree Status:** Clean prior to creating `PHASE5-REPORTS/` (`git status --short` returned empty).

## 2. Installed Dependencies & Scripts (`package.json`)
- **Runtime Dependencies:**
  - `next`: `^15.1.7` (runtime observed in build logs: `15.5.28`)
  - `react` / `react-dom`: `^19.0.0`
  - `typescript`: `^5.7.3` (devDependency)
  - `zod`: `^3.24.2`
  - `@supabase/supabase-js`: `^2.120.0`
  - `@supabase/ssr`: `^0.12.7`
  - `@google/genai`: `^2.30.0`, `@google/generative-ai`: `^0.24.1`
  - `clsx`: `^2.1.1`, `lucide-react`: `^0.475.0`, `tailwind-merge`: `^3.0.1`
- **Dev & Test Dependencies:**
  - `vitest`: `^3.0.5`, `@types/node`: `^22.13.4`, `@types/react`: `^19.0.8`, `@types/react-dom`: `^19.0.3`
  - **Absent:** `sharp`, `file-type`, `playwright`, `eslint`
- **Scripts:** `dev` (`next dev`), `build` (`next build`), `start` (`next start`), `test` (`vitest run`).

## 3. Configuration & Environment (`next.config.mjs`, `supabase/config.toml`, `src/lib/env.ts`)
- [`next.config.mjs`](file:///e:/website-builder-2.0/next.config.mjs): Minimal config `{ reactStrictMode: true }` — no `images.remotePatterns` configured.
- [`supabase/config.toml`](file:///e:/website-builder-2.0/supabase/config.toml): Configures `[api]` (port `54321`, schema `public`), `[db]` (port `54322`, PG `15`), `[studio]` (port `54323`), `[auth]`, `[auth.email]`. Contains **no `[storage]` configuration block** (uses local Supabase defaults on port `54321/storage/v1` when started).
- [`src/lib/env.ts`](file:///e:/website-builder-2.0/src/lib/env.ts): Centralized Zod validation for Gemini, Supabase (`ENABLE_SUPABASE`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), Upstash Redis, Resend, and rate-limit secrets. Contains **no storage-specific environment variables** (`SUPABASE_STORAGE_BUCKET`, asset max size overrides, etc.).
- **Static Public Folder:** `public/` does **not** exist in the repository root.

## 4. Existing Application & Persistence Layout (`src/`, `supabase/`)
- **API Routes (`src/app/api/`):** `auth/*`, `credits/route.ts`, `projects/route.ts`, `projects/[projectId]/route.ts`, `projects/[projectId]/revisions/route.ts`, `plan/route.ts`, `generate/route.ts`, `edit/route.ts`.
- **Database Migrations (`supabase/migrations/`):** 7 immutable existing migrations (`202612070001`–`0005`, `202612120001`, `202612130001`) establishing `projects`, `website_revisions`, `credit_accounts`, `credit_transactions`, `rate_limit_buckets`, `generation_runs`, `generation_stage_events`, `ai_usage_events`, `ai_cost_events`, and `generation_reconciliation_findings`.
- **Persistence Adapters (`src/lib/persistence/`):** [`WorkspaceRepository`](file:///e:/website-builder-2.0/src/lib/persistence/repository.ts) implemented by [`SupabaseWorkspaceStore`](file:///e:/website-builder-2.0/src/lib/persistence/supabase-store.ts) and [`LocalMemoryWorkspaceStore`](file:///e:/website-builder-2.0/src/lib/persistence/local-memory-store.ts).
- **UI & Engine Modules:**
  - Auth & Workspace UI: [`src/app/page.tsx`](file:///e:/website-builder-2.0/src/app/page.tsx), [`src/components/auth/AuthScreen.tsx`](file:///e:/website-builder-2.0/src/components/auth/AuthScreen.tsx), [`src/components/intake/IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx), [`src/components/editor/SectionEditor.tsx`](file:///e:/website-builder-2.0/src/components/editor/SectionEditor.tsx), [`src/components/qa/QaPanel.tsx`](file:///e:/website-builder-2.0/src/components/qa/QaPanel.tsx), [`src/components/export/ExportModal.tsx`](file:///e:/website-builder-2.0/src/components/export/ExportModal.tsx), [`src/components/export/PublishModal.tsx`](file:///e:/website-builder-2.0/src/components/export/PublishModal.tsx).
  - Domain & Renderer Engine (`src/engine/`): `schemas/`, `inference/`, `adaptive-questions/`, `onboarding/`, `generation/`, `renderer/`, `editor/`, `qa/`, `export/`, `design/`.
- **Test Infrastructure (`tests/`):** 26 offline test suites (`vitest`) plus 1 live local Supabase suite ([`supabase.local.spec.ts`](file:///e:/website-builder-2.0/tests/integration/supabase.local.spec.ts)) and Headless Chrome CDP E2E tooling.
