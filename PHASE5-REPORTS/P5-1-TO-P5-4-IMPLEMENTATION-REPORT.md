# Phase 5 (P5.1–P5.4) Implementation Report

**Repository:** `kushagrag86/website-studio-of-Brandscalers` (`e:\website-builder-2.0`)  
**Branch / Base Commit:** `main` @ `079ace0c10a513a3c855144302f26d6c925d92c1`  
**Scope Executed:** Combined P5.1 + P5.2 + P5.3 + P5.4 (Supabase Storage, Secure Upload Pipeline, Customer Asset Library, Website Asset Binding)  
**Scope Excluded (Deferred):** P5.5 (Renderer image optimization & public asset delivery), P5.6 (Scheduled cleanup worker), P5.7 (Full public hosting/CDN delivery beyond schema readiness)

---

## 1. Summary of Implemented Architecture

### P5.1 — Private Storage Bucket, PostgreSQL Schema & Atomic Quotas
- **Migration:** [202612130002_phase5_customer_assets.sql](file:///e:/website-builder-2.0/supabase/migrations/202612130002_phase5_customer_assets.sql) (additive only; historical Phase 1–4 migrations unmodified).
- **Private Bucket (`customer-assets`):** `public = false`, `file_size_limit = 5242880` (5 MB), allowed MIME types restricted to `image/jpeg`, `image/png`, `image/webp`, `image/avif`.
- **Storage RLS (`storage.objects`):**
  - `customer_assets_storage_select_own`: `bucket_id = 'customer-assets'`, `(storage.foldername(name))[1] = auth.uid()::text`.
  - `customer_assets_storage_insert_own`: restricts client direct writes strictly to `<uid>/<assetId>/original` owned by `auth.uid()`.
  - No `UPDATE` or `DELETE` granted directly to `authenticated` or `anon` on `storage.objects`.
- **PostgreSQL Tables & RLS:**
  - `public.customer_storage_quotas`: `104857600` (100 MB) per-customer limit (`used_bytes`, `reserved_bytes`, constraint `used_bytes + reserved_bytes <= quota_limit_bytes`).
  - `public.customer_assets`: tracks `owner_id`, `project_id` (`ON DELETE SET NULL`), normalized `original_filename`, `display_name`, `alt_text`, internal paths (`storage_path`, `web_storage_path`, `thumb_storage_path`), verified dimensions, byte totals, `asset_category`, `processing_status`, `content_hash`, `quota_released`, `reservation_expires_at`, `deleted_at`, and `storage_deleted_at`.
  - Ownership trigger `trg_customer_assets_verify_project_owner` validates `project_id` belongs to `owner_id` and blocks cross-owner transfers.
  - Only `SELECT` is granted to `authenticated`; all quota mutations and state transitions execute inside `SECURITY DEFINER` RPCs (`search_path = pg_catalog, public`) restricted strictly to `service_role`.
- **Repository Abstraction:** [repository.ts](file:///e:/website-builder-2.0/src/lib/assets/repository.ts), [supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts), [local-memory-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/local-memory-asset-store.ts), [index.ts](file:///e:/website-builder-2.0/src/lib/assets/index.ts).

### P5.2 — Direct Signed Upload Pipeline & Binary Validation (`sharp`)
- **Validation & Processing ([validation.ts](file:///e:/website-builder-2.0/src/lib/assets/validation.ts)):**
  - Magic-byte inspection (`detectImageMagicMime`) verifies JPEG (`FF D8 FF`), PNG, WebP (`RIFF....WEBP`), and AVIF (`ftypavif` / `ftypavis` ISO BMFF brands) and rejects SVG, HTML, XML, PDF, GIF, executables, empty files, and MIME spoofing.
  - `sharp` (`^0.35.6`) decodes the uploaded original, normalizes EXIF orientation (`.rotate()`), strips EXIF/IPTC/GPS metadata, enforces `<= 8000 px` dimension bounds (`limitInputPixels`), extracts true dimensions, hashes the binary (`SHA-256`), and generates:
    - `web` variant: WebP (`<= 1920 px` width, `withoutEnlargement: true`, quality `82`)
    - `thumb` variant: WebP (`<= 400 px` width, `withoutEnlargement: true`, quality `78`)
  - Stores optimized variants cleanly without modifying historical revisions; rolls back uploaded raw binary and releases `reserved_bytes` on validation failure.
- **API Routes:**
  - `POST /api/assets/upload-url` ([upload-url/route.ts](file:///e:/website-builder-2.0/src/app/api/assets/upload-url/route.ts)) — auth + `asset_upload` rate limit (`20 / 15 min`), reserves quota, issues single-use signed upload URL (`x-upsert: false`).
  - `POST /api/assets/[assetId]/finalize` ([finalize/route.ts](file:///e:/website-builder-2.0/src/app/api/assets/[assetId]/finalize/route.ts)) — downloads raw object server-side, validates & optimizes via `sharp`, commits `used_bytes`, releases `reserved_bytes`, and detects duplicate `content_hash` safely (`duplicateOfAssetId`). Idempotent on replay.
  - `GET /api/assets/[assetId]/preview` ([preview/route.ts](file:///e:/website-builder-2.0/src/app/api/assets/[assetId]/preview/route.ts)) — issues short-lived signed URLs (`600s` default) per customer.
  - `GET /api/assets/[assetId]/content` ([content/route.ts](file:///e:/website-builder-2.0/src/app/api/assets/[assetId]/content/route.ts)) — authenticated image proxy with `X-Content-Type-Options: nosniff`.
  - `GET / PATCH / DELETE /api/assets/[assetId]` ([route.ts](file:///e:/website-builder-2.0/src/app/api/assets/[assetId]/route.ts)) & `GET /api/assets` ([assets/route.ts](file:///e:/website-builder-2.0/src/app/api/assets/route.ts)).

### P5.3 — Customer Asset Library UI
- **Browser Signed Upload Client ([browser-upload.ts](file:///e:/website-builder-2.0/src/lib/assets/browser-upload.ts)):** Pre-validates format/size (`<= 5 MB`), requests signed upload authorization, performs direct `XMLHttpRequest` `PUT` (`FormData` matching Supabase Storage signed upload protocol) with progress tracking and `AbortController` cancellation (automatically calling `DELETE /api/assets/[id]` on cancel/failure to release reservations).
- **Modal Component ([AssetLibraryModal.tsx](file:///e:/website-builder-2.0/src/components/assets/AssetLibraryModal.tsx)):**
  - Dual mode (`manage` from header `🖼️ Assets`, `select` from `SectionEditor` / `IntakeModal`).
  - Storage quota bar (`used + reserved / 100 MB`), drag-and-drop multi-file uploader with retry & cancel, category tagging, project association, search, category/scope filters (`All My Assets`, `This Project Only`, `Reusable / Unassigned`), sorting, pagination, signed-URL `onError` preview auto-refresh, metadata editing (`displayName`, `altText`, `assetCategory`, `projectId`), **Replace with New Upload** (creates a new immutable `assetId` safely without overwriting binaries needed by older revisions), and reference-aware **Delete / Archive** messaging.

### P5.4 — Website Asset Binding & Server Ownership Integrity
- **Schema Updates ([website-document.ts](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts) & [business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts)):**
  - Added `AssetRoleEnum`, registered `AssetReferenceSchema` (`assetId` UUID, optional `role`, `alt`, `objectPosition`), `SiteHeader.logoAsset`, `HeroSplit.mediaAsset`, `HeroCentered.backgroundAsset`, `ServiceGrid.services[].mediaAsset`, `FeatureRow.mediaAsset`, `GalleryGrid.items[].mediaAsset` (allowing `mediaUrl` or `mediaAsset`), `TestimonialList.testimonials[].avatarAsset`, and `WebsiteDocument.brandAssets` (`logoAsset`, `faviconAsset`).
  - Signed URLs are strictly prohibited in schemas (`strict()` rejects URLs/extra properties on `AssetReferenceSchema`).
  - Extended `BusinessProfile` `AssetSchema` (`assetId?: string`) and updated [static-fallback.ts](file:///e:/website-builder-2.0/src/engine/generation/static-fallback.ts) & [profile-mapper.ts](file:///e:/website-builder-2.0/src/engine/onboarding/profile-mapper.ts).
- **Server-Side Binding Validation:** `verifyAssetsOwnedAndReady(userId, assetIds)` is enforced before persistence across:
  - `POST /api/projects` ([projects/route.ts](file:///e:/website-builder-2.0/src/app/api/projects/route.ts))
  - `PATCH /api/projects/[projectId]` ([projects/[projectId]/route.ts](file:///e:/website-builder-2.0/src/app/api/projects/[projectId]/route.ts))
  - `POST /api/projects/[projectId]/revisions` ([revisions/route.ts](file:///e:/website-builder-2.0/src/app/api/projects/[projectId]/revisions/route.ts))
  - `runPhase3BuildGeneration` & `runPhase3AiEdit` ([phase3-pipeline.ts](file:///e:/website-builder-2.0/src/engine/generation/phase3-pipeline.ts))
- **Builder & Onboarding UI Integration:** Updated [SectionEditor.tsx](file:///e:/website-builder-2.0/src/components/editor/SectionEditor.tsx), [IntakeModal.tsx](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx), and [page.tsx](file:///e:/website-builder-2.0/src/app/page.tsx).
- **Zero-Credit Guarantee:** All upload, finalize, browse, metadata update, binding, replacement, and delete/archive actions charge `0` AI credits (`1,000` balance invariant preserved).

---

## 2. Modified & Added Files Inventory

- **Database Migration:** `supabase/migrations/202612130002_phase5_customer_assets.sql`
- **Core Asset Library:** `src/lib/assets/{types,validation,repository,supabase-asset-store,local-memory-asset-store,browser-upload,index}.ts`
- **API Routes:** `src/app/api/assets/{route,upload-url/route,[assetId]/route,[assetId]/finalize/route,[assetId]/preview/route,[assetId]/content/route}.ts`
- **Validation & Persistence Guard Integrations:** `src/lib/env.ts`, `src/lib/rate-limit.ts`, `src/engine/schemas/website-document.ts`, `src/engine/schemas/business-profile.ts`, `src/engine/onboarding/profile-mapper.ts`, `src/engine/generation/static-fallback.ts`, `src/engine/generation/phase3-pipeline.ts`, `src/app/api/projects/route.ts`, `src/app/api/projects/[projectId]/route.ts`, `src/app/api/projects/[projectId]/revisions/route.ts`
- **UI Components:** `src/components/assets/AssetLibraryModal.tsx`, `src/components/editor/SectionEditor.tsx`, `src/components/intake/IntakeModal.tsx`, `src/app/page.tsx`
- **Dependencies:** `package.json`, `package-lock.json` (`sharp@^0.35.6`)
- **Tests:** `tests/phase5/assets.test.ts`, `tests/rls-sql-audit.test.ts`, `tests/integration/supabase.local.spec.ts`
