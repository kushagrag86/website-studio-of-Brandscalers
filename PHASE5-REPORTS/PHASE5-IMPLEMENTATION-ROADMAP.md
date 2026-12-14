# Phase 5 — Implementation Roadmap

Recommended sequence reuses all Phase 1–4 foundations cleanly and keeps each subphase independently testable and reversible.

---

### Subphase P5.1 — Storage & Security Foundation
- **Goal:** Establish private Supabase Storage bucket, RLS policies, `customer_assets` Postgres table, repository interfaces (`AssetRepository`), and offline `LocalMemoryAssetStore`.
- **Reuse:** `src/lib/persistence/`, `src/lib/auth.ts`, `src/lib/supabase/server.ts`, `src/lib/supabase/admin.ts`, `src/lib/rate-limit.ts`.
- **Expected New Modules:**
  - Forward SQL migration `supabase/migrations/<timestamp>_phase5_customer_assets.sql` (bucket `customer-assets`, storage RLS, `public.customer_assets`, `user_id` RLS, immutable ownership triggers, reference-check helper RPC).
  - `src/lib/assets/types.ts`, `src/lib/assets/repository.ts`, `src/lib/assets/supabase-asset-store.ts`, `src/lib/assets/local-memory-asset-store.ts`.
- **Changes:** Add `asset_upload`, `asset_read`, `asset_write` to `RATE_LIMIT_POLICIES`; extend `src/lib/env.ts` if configurable upload caps added.
- **Dependencies:** None (Phase 4 closed).
- **Tests:** Unit + SQL RLS audit + live local Supabase test proving cross-user bucket/table isolation, trigger checks, and quota queries.
- **Acceptance Criteria:** Authenticated user creates/lists only own asset metadata; cross-tenant read/delete blocked at RLS; unauthenticated storage access blocked.

### Subphase P5.2 — Upload, Validation & Serving Pipeline
- **Goal:** Server-validated binary upload (`POST /api/assets`), magic-byte MIME verification, dimension extraction/EXIF normalization, quota check, and authenticated binary read proxy (`GET /api/assets/[assetId]/content`).
- **Reuse:** `src/lib/http.ts`, `src/lib/auth.ts`, `src/lib/rate-limit.ts`, P5.1 store.
- **Expected New Modules:**
  - `src/lib/assets/validation.ts` (magic-byte signatures for JPEG/PNG/WebP/AVIF, empty/corrupt guards, SHA-256 hashing).
  - `src/app/api/assets/route.ts` (`GET` library list/search/filter, `POST` validated multipart upload).
  - `src/app/api/assets/[assetId]/content/route.ts` (authenticated private preview streaming / signed redirect with `X-Content-Type-Options: nosniff`).
- **Dependencies:** P5.1.
- **Tests:** Auth (`401`), wrong MIME / spoofed `.jpg` with HTML payload (`400`), SVG rejection (`400`), oversized (`413`), empty/corrupt (`400`), duplicate SHA-256 handling, compensated storage rollback on DB error, rate limit (`429`).

### Subphase P5.3 — Asset Library UI (Manage, Preview, Rename, Replace, Delete)
- **Goal:** Build dark-themed Asset Library drawer/modal supporting upload progress, retry on failure, thumbnail grid, list view, kind filtering (`logo`/`photo`), search, sort, rename, `alt` edit, replace, and delete confirmation with retention warnings.
- **Reuse:** `src/styles/builder-ui.css` visual tokens (`#1e293b`, `#0f172a`, `#38bdf8`).
- **Expected New Modules:**
  - `src/app/api/assets/[assetId]/route.ts` (`PATCH` rename/`alt`/replace metadata, `DELETE` safe archive-or-delete check).
  - `src/components/assets/AssetLibraryModal.tsx`, `src/components/assets/AssetUploader.tsx`.
- **Dependencies:** P5.2.
- **Tests:** Component SSR/unit tests, `PATCH` cross-tenant `404`, Chrome CDP upload/rename/delete/filter E2E.

### Subphase P5.4 — Onboarding, Editor & AI Pipeline Asset Binding
- **Goal:** Replace `assets: []` stubs so customers bind logos/photos during onboarding Step 4 and inside [`SectionEditor.tsx`](file:///e:/website-builder-2.0/src/components/editor/SectionEditor.tsx) (`site-header.logoUrl` / `logoAssetId`, `hero-split`, `feature-row`, `gallery-grid` multi-item picker, `objectPosition`, `alt` text), and ensure Phase 3 AI build + static fallback + `/api/edit` preserve & utilize real asset references cleanly.
- **Reuse:** `IntakeModal.tsx`, `SectionEditor.tsx`, `profile-mapper.ts`, `phase3-pipeline.ts`, `static-fallback.ts`, `editor-core.ts`.
- **Schema Changes:** Additive optional `assetId` / `logoAssetId` / `mediaAssetId` / `objectPosition` fields + extend `validateImageUrl` in [`url-safety.ts`](file:///e:/website-builder-2.0/src/lib/url-safety.ts) to authorize strict UUID `/api/assets/{uuid}/content` relative paths (preserving SSRF guards cleanly).
- **Dependencies:** P5.3.
- **Tests:** Strict Zod security traversal passes on asset-bound sections; `SectionEditor` preserves sibling sections bitwise identical (`0` credits); `/api/generate` static fallback binds uploaded logo & photo cleanly without inventing unprovided assets.

### Subphase P5.5 — Renderer Upgrades, Accessibility & QA Checks
- **Goal:** Fix [`SiteHeader.tsx`](file:///e:/website-builder-2.0/src/engine/renderer/components/SiteHeader.tsx) to render `logoUrl` cleanly alongside brand name; upgrade `HeroSplit.tsx`, `FeatureRow.tsx`, `GalleryGrid.tsx` with `width`/`height`, `objectPosition`, `loading="lazy"`, hero `fetchPriority="high"`, `decoding="async"`, `onError` resilient fallback card (if asset deleted/unavailable), optional site `favicon` support, and add `QA-ASSET-01` (`alt` text & broken asset ref check) to [`checks.ts`](file:///e:/website-builder-2.0/src/engine/qa/checks.ts).
- **Dependencies:** P5.4 (partially parallelizable with P5.4).
- **Tests:** Renderer SSR + viewport `1440`/`768`/`390`/`360` checks, missing-image `onError` fallback rendering, XSS escaping of `alt` text, QA blocker/warning verification.

### Subphase P5.6 — Lifecycle, Retention & Orphan Cleanup
- **Goal:** Enforce revision-reference protection (`archive_or_delete_asset`), cleanup stale `'uploading'` rows older than 1 hour, and purge unreferenced `'archived'` storage objects idempotently on project deletion or maintenance cleanup.
- **Dependencies:** P5.1, P5.4.
- **Tests:** Deleting an asset referenced by revision v1 preserves historical render integrity (soft-archive); deleting last referencing project/revision allows idempotent cleanup; double-cleanup is safe.

### Subphase P5.7 — Full Integration, Security Audit & Browser E2E Sign-off
- **Goal:** Complete offline suite (`tsc`, `vitest`, `next build`), live local Supabase RLS + Storage integration tests, full Chrome CDP browser E2E covering upload → library → bind → render → reload → replace → delete protection → Phase 1–4 regression check, and `PHASE5-REPORTS/` final evidence package.
