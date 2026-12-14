# Phase 5 (P5.1–P5.4) — Final Independent Source Audit

**Audit Date:** 2026-12-14  
**Repository:** `kushagrag86/website-studio-of-Brandscalers` (`e:\website-builder-2.0`)  
**Base Commit:** `079ace0` (`fix: finalize phase 4 onboarding remediation`, `main`)  
**Audited Scope:** Phase 5 Combined P5.1–P5.4 (Supabase Storage, Signed Upload Pipeline, Customer Asset Library, Website Asset Binding)  
**Final Verdict:** **CONDITIONAL PASS**

---

## 1. Executive Verdict Rationale

The P5.1–P5.4 core architecture satisfies security isolation, private bucket enforcement, magic-byte + `sharp` pixel decoding, EXIF stripping, zero-credit accounting, and stable `assetId` binding without signed-URL persistence in immutable revisions.

Verdict is **CONDITIONAL PASS** (rather than `PASS`) for two factual reasons:
1. **Two Medium-severity source defects identified during independent code inspection** (see [P5-FINAL-SECURITY-FINDINGS.md](file:///e:/website-builder-2.0/PHASE5-REPORTS/P5-FINAL-SECURITY-FINDINGS.md)):
   - **FINDING-P5-01 (Medium):** Post-processing quota overflow (`QUOTA_EXCEEDED` `P0001`) inside `finalize_customer_asset` rolls back its SQL reservation cleanup on exception, while `SupabaseAssetStore.finalizeUpload` does not invoke `release_customer_asset_reservation()`, temporarily stranding `reserved_bytes` until 15-minute expiry.
   - **FINDING-P5-02 (Medium):** Archiving a referenced asset blocks unrelated subsequent edits (`POST /revisions`, `PATCH /projects/[id]`, `/api/edit`) carrying that existing bound `assetId` forward, and `runPhase3AiEdit` validates asset readiness only *after* executing the Gemini edit call.
2. **Post-Restart Live Local Supabase Re-run Blocked by Docker Engine Availability:**
   - The targeted Chrome browser regression of the `AssetLibraryModal` `categoryFilter` fix, search/filter/scope/sort controls, and `SectionEditor` Header Logo picker **completed and passed** on the final working tree (`http://localhost:3106` in offline local-memory mode).
   - Live Supabase Storage signed upload + `tests/integration/supabase.local.spec.ts` re-execution remain blocked on this restarted host because Docker Desktop Engine (`npipe:////./pipe/dockerDesktopLinuxEngine`) could not be started cleanly (though DB/migration/storage backend code did not change since the pre-restart 9/9 live Supabase run).

---

## 2. Independent Verification by Critical Domain

### 2.1 Storage & Signed Upload Protocol
- **Bucket Configuration ([202612130002_phase5_customer_assets.sql](file:///e:/website-builder-2.0/supabase/migrations/202612130002_phase5_customer_assets.sql#L8-L19)):** Private bucket `customer-assets` (`public = false`, `file_size_limit = 5242880`, MIME allowlist `image/jpeg`, `image/png`, `image/webp`, `image/avif`).
- **Storage RLS Policies ([202612130002_phase5_customer_assets.sql](file:///e:/website-builder-2.0/supabase/migrations/202612130002_phase5_customer_assets.sql#L26-L47)):** Client `SELECT` requires `(storage.foldername(name))[1] = auth.uid()::text`. Direct client `INSERT` requires `owner = auth.uid()` and exact regex `^<uid>/<uuid>/original$`. No `UPDATE` or `DELETE` policies exist for `authenticated`/`anon`.
- **Browser Signed Upload Protocol ([browser-upload.ts](file:///e:/website-builder-2.0/src/lib/assets/browser-upload.ts#L88-L151)):** Matches `@supabase/storage-js` `uploadToSignedUrl` (`PUT` `FormData` with `cacheControl: '3600'` and empty-key binary part `''`, `x-upsert: 'false'`). Confirmed in `supabase-asset-store.ts` line 195 (`createSignedUploadUrl(..., { upsert: false })`) and verified in pre-restart live Supabase + Chrome tests (`sharp` decoded exact pixel dimensions from stored `/original`).
- **Server Processing ([validation.ts](file:///e:/website-builder-2.0/src/lib/assets/validation.ts#L56-L238)):** Rejects SVG, HTML, XML, PDF, GIF, PE/EXE, empty buffers, oversized (> 5 MB / > 8000 px), and MIME mismatches via leading magic bytes (`detectImageMagicMime`) + full `sharp` decode (`failOn: 'error'`, `.rotate()`, no `.withMetadata()` so EXIF/GPS are stripped), writing `web.webp` (≤ 1920 px) and `thumb.webp` (≤ 400 px).

### 2.2 Quota Integrity & Lifecycle
- **Reservation Concurrency & Ceiling ([202612130002_phase5_customer_assets.sql](file:///e:/website-builder-2.0/supabase/migrations/202612130002_phase5_customer_assets.sql#L303-L326)):** `reserve_customer_asset_upload` locks `customer_storage_quotas` `FOR UPDATE`, reconciles expired reservations, and enforces `(used_bytes + reserved_bytes + p_file_size_bytes) <= quota_limit_bytes` (`chk_customer_quota_ceiling`).
- **Duplicate Hashes & Replay ([supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts#L225-L364)):** Identical SHA-256 uploads store independent assets safely while returning `duplicateOfAssetId`. Re-finalizing a `ready` asset returns idempotently without double-charging `used_bytes`. *(Minor race & overflow release caveat documented in `FINDING-P5-01` & `FINDING-P5-04`.)*
- **Physical Variant Deletion ([202612130002_phase5_customer_assets.sql](file:///e:/website-builder-2.0/supabase/migrations/202612130002_phase5_customer_assets.sql#L639-L647), [supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts#L679-L681)):** When unreferenced, `archive_or_delete_customer_asset` returns all non-null paths (`storage_path`, `web_storage_path`, `thumb_storage_path`), decrements `used_bytes` once (`storage_deleted_at IS NULL`), and `admin.storage.from('customer-assets').remove(...)` deletes all 3 objects.

### 2.3 Database Security & API Boundaries
- **Table Security ([202612130002_phase5_customer_assets.sql](file:///e:/website-builder-2.0/supabase/migrations/202612130002_phase5_customer_assets.sql#L65-L197)):** Both `customer_storage_quotas` and `customer_assets` enable and force RLS, grant `SELECT`-only to `authenticated`, prevent owner transfer and foreign `project_id` attachment via `trg_customer_assets_verify_project_owner`, and lock all 5 `SECURITY DEFINER` RPCs with `SET search_path = pg_catalog, public` and `REVOKE ALL ... FROM public, anon, authenticated`.
- **Credential & Path Privacy ([supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts#L60-L85)):** Browser never receives service-role credentials or raw internal bucket/path columns; `toPublicAssetSummary()` projects safe fields only. `/api/assets/[assetId]/content` streams bytes with `X-Content-Type-Options: nosniff`.
- **API Route Coverage (`src/app/api/assets/**`):** Every route calls `authenticateRequest`, `enforceUserRateLimit`, `cookieContext.applyToResponse`, and returns `404 ASSET_NOT_FOUND` on cross-tenant lookups.

### 2.4 Retention, Replacement & Website Document Integration
- **Schema Validation ([website-document.ts](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts#L77-L115), [business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts#L144-L196)):** `AssetReferenceSchema` is `.strict()` and registered via `registerSecuritySchema`, permitting only `assetId` (UUID), optional `role`, `alt`, and `objectPosition`. Arbitrary URLs or signed URLs are rejected. Supported across `brandAssets`, `SiteHeader`, `HeroSplit`, `HeroCentered`, `ServiceGrid`, `FeatureRow`, `GalleryGrid` (`mediaUrl` optional when `mediaAsset` is present), and `TestimonialList`.
- **Readiness/Ownership Guards:** Verified present on `POST /api/projects`, `PATCH /api/projects/[projectId]`, `POST /api/projects/[projectId]/revisions`, `runPhase3BuildGeneration`, and `runPhase3AiEdit`. *(See `FINDING-P5-02` & `FINDING-P5-03` for archived carry-forward UX and non-UUID `logoAssetId` error mapping.)*
- **Immutable History Preservation:** Replacing an image uploads a brand-new `assetId` and invokes archive-safe deletion on the old ID; old revisions keep referencing the original `assetId` and `/api/assets/[id]/content` streams non-purged (`storageDeletedAt === null`) binaries.

---

## 3. Repository State (Preserved, Unstaged, Historical Migrations Unchanged)

- **Branch / HEAD:** `main` at `079ace0` (`fix: finalize phase 4 onboarding remediation`)
- **Historical Phase 1–4 migrations:** Unmodified.

### Tracked Modified Files (`git diff --stat`: 17 files, +1173 / -146 lines)
`package-lock.json`, `package.json`, `src/app/api/projects/[projectId]/revisions/route.ts`, `src/app/api/projects/[projectId]/route.ts`, `src/app/api/projects/route.ts`, `src/app/page.tsx`, `src/components/editor/SectionEditor.tsx`, `src/components/intake/IntakeModal.tsx`, `src/engine/generation/phase3-pipeline.ts`, `src/engine/generation/static-fallback.ts`, `src/engine/onboarding/profile-mapper.ts`, `src/engine/schemas/business-profile.ts`, `src/engine/schemas/website-document.ts`, `src/lib/env.ts`, `src/lib/rate-limit.ts`, `tests/integration/supabase.local.spec.ts`, `tests/rls-sql-audit.test.ts`.

### Untracked New Files & Directories (`git ls-files --others --exclude-standard`)
- **Migration:** `supabase/migrations/202612130002_phase5_customer_assets.sql`
- **Asset Library (`src/lib/assets/`):** `browser-upload.ts`, `index.ts`, `local-memory-asset-store.ts`, `repository.ts`, `supabase-asset-store.ts`, `types.ts`, `validation.ts`
- **API Routes (`src/app/api/assets/`):** `route.ts`, `upload-url/route.ts`, `[assetId]/route.ts`, `[assetId]/finalize/route.ts`, `[assetId]/preview/route.ts`, `[assetId]/content/route.ts`
- **UI (`src/components/assets/`):** `AssetLibraryModal.tsx`
- **Tests:** `tests/phase5/assets.test.ts`
- **Reports (`PHASE5-REPORTS/`):** 15 planning/implementation/audit markdown & JSON artifacts.
