# Phase 4 Persistence & Security Report

## 1. Persistence & API Architecture
- Added `updateProjectProfile(input: UpdateProjectProfileInput)` to [`WorkspaceRepository`](file:///e:/website-builder-2.0/src/lib/persistence/repository.ts), implemented by:
  - [`SupabaseWorkspaceStore`](file:///e:/website-builder-2.0/src/lib/persistence/supabase-store.ts) (queries `this.userClient.from('projects').update(...)` protected by RLS `projects_update_own` and existing column grant on `business_profile_json`, `name`, `updated_at`).
  - [`LocalMemoryWorkspaceStore`](file:///e:/website-builder-2.0/src/lib/persistence/local-memory-store.ts) (enforces ownership check and validates with `BusinessProfileSchema`).
- Added `PATCH /api/projects/[projectId]` in [`route.ts`](file:///e:/website-builder-2.0/src/app/api/projects/[projectId]/route.ts):
  - Enforces server-verified auth (`authenticateRequest(req, cookieContext)`).
  - Enforces per-user write rate limiting (`enforceUserRateLimit(user.id, 'project_write')`).
  - Enforces bounded JSON parsing (64 KB ceiling via `parseBoundedJson` -> `413` on overshoot, `400` on invalid UTF-8/JSON or invalid `BusinessProfileSchema` fields).
  - Propagates refreshed auth cookies across all success and error responses via `cookieContext.applyToResponse` / `apiError`.
  - Preserves active draft revisions, published revision pointers, and customer credit balances (`0` credits charged on profile updates).

## 2. Database Migrations
- **No SQL migrations were modified or added.** Existing `supabase/migrations/202612070003_rls_and_grants.sql` already authorizes column-restricted `authenticated` updates to `(name, slug, business_profile_json, updated_at)` on user-owned rows (`auth.uid() = user_id`), and `202612070001_projects_and_revisions.sql` blocks ownership transfers via trigger `trg_projects_prevent_owner_change`.

## 3. URL & Contact Validation Integrity
- Step 4 validation (`validateOnboardingAnswers` in `src/engine/onboarding/profile-mapper.ts`) validates phone, email, WhatsApp, website URL, and social URLs using `src/lib/url-safety.ts` before Step 5 review.
- `BusinessProfileSchema` re-validates all URLs, emails, phones, and WhatsApp targets on `PATCH /api/projects/[projectId]` and `POST /api/generate`.

## 4. Verification Summary
- Unauthenticated `PATCH`: `401` (verified in `tests/phase4/onboarding.test.ts`).
- Cross-tenant User B `PATCH` on User A project: `404 PROJECT_NOT_FOUND` (verified in `tests/phase4/onboarding.test.ts` and live PostgreSQL RLS test in `tests/integration/supabase.local.spec.ts`).
- Validation error (`400`) and payload size overflow (`413`): verified in `tests/phase4/onboarding.test.ts`.
- Billing policy unchanged: onboarding + profile saves charge `0` credits; AI build = `250`, AI edit = `2`, static fallback = `0`, new signup grant = `1,000`.
