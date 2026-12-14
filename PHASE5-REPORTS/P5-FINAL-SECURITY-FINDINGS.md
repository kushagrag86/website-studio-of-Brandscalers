# Phase 5 (P5.1–P5.4) — Final Security & Code Findings

Detailed findings from line-by-line source inspection of `supabase/migrations/202612130002_phase5_customer_assets.sql`, `src/lib/assets/`, `src/app/api/assets/`, `src/components/assets/AssetLibraryModal.tsx`, and modified binding/API paths.

---

## FINDING-P5-01 — Post-Processing Quota Overflow Does Not Immediately Release `reserved_bytes` in PostgreSQL

- **Severity:** **Medium** (Quota Accounting Integrity / Temporary User DoS up to 15 min)
- **Locations:**
  - [202612130002_phase5_customer_assets.sql](file:///e:/website-builder-2.0/supabase/migrations/202612130002_phase5_customer_assets.sql#L441-L457) (`finalize_customer_asset`)
  - [supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts#L345-L355) (`SupabaseAssetStore.finalizeUpload`)
- **Impact:**  
  When an image passes initial reservation (`used_bytes + reserved_bytes + file_size_bytes <= 100 MB`), `reserve_customer_asset_upload` reserves `file_size_bytes`. If generating `web.webp` + `thumb.webp` causes `actual + web + thumb` to push past `quota_limit_bytes`, lines 442–453 of `finalize_customer_asset` update `customer_storage_quotas.reserved_bytes` and `customer_assets` (`status = 'failed'`), and then execute `RAISE EXCEPTION 'QUOTA_EXCEEDED' USING ERRCODE = 'P0001'`. In PL/pgSQL, an uncaught `RAISE EXCEPTION` rolls back every statement inside the RPC call. Meanwhile, `SupabaseAssetStore.finalizeUpload` (lines 346–352) deletes storage objects and throws `409 STORAGE_QUOTA_EXCEEDED` without calling `release_customer_asset_reservation()`. Consequently, `reserved_bytes` remains locked in PostgreSQL until `reservation_expires_at` (15 minutes later). *(Contrast `LocalMemoryAssetStore` lines 302–308, which explicitly calls `releaseUploadReservation` before throwing `409`.)*
- **Reproduction Evidence:**  
  1. Inspect SQL lines 441–457: `UPDATE` statements immediately precede unhandled `RAISE EXCEPTION 'QUOTA_EXCEEDED'`.
  2. Inspect TypeScript lines 345–353: `finErr.code === 'P0001'` removes objects (`admin.storage.remove`) and throws `409` with zero `release_customer_asset_reservation` RPC invocation.
- **Recommended Fix:**  
  In `SupabaseAssetStore.finalizeUpload` (`catch`/error branch at lines 346–353), call `await admin.rpc('release_customer_asset_reservation', { p_owner_id: ownerId, p_asset_id: asset.id, p_reason: 'Processed image variants exceed remaining customer storage quota.' })` before throwing `409 STORAGE_QUOTA_EXCEEDED`.

---

## FINDING-P5-02 — Archiving a Referenced Asset Blocks Unrelated Subsequent Edits & Runs Post-Gemini in AI Edit

- **Severity:** **Medium** (Functional Workflow Regression / Wasted AI Call)
- **Locations:**
  - [revisions/route.ts](file:///e:/website-builder-2.0/src/app/api/projects/%5BprojectId%5D/revisions/route.ts#L50-L60)
  - [projects/[projectId]/route.ts](file:///e:/website-builder-2.0/src/app/api/projects/%5BprojectId%5D/route.ts#L67-L72)
  - [phase3-pipeline.ts](file:///e:/website-builder-2.0/src/engine/generation/phase3-pipeline.ts#L430-L435) & [phase3-pipeline.ts](file:///e:/website-builder-2.0/src/engine/generation/phase3-pipeline.ts#L1568-L1574)
  - [supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts#L720-L722)
- **Impact:**  
  1. When a customer deletes an asset still referenced by a saved revision or profile, `archive_or_delete_customer_asset` sets `deleted_at = NOW()` (`action: 'archived'`, keeping storage intact). If the customer then edits *unrelated* text in `SectionEditor` (`POST /revisions`), edits unrelated fields via `PATCH /projects/[projectId]`, or runs `/api/edit`, the full document/profile still carries forward the previously-bound archived `assetId`. Because `verifyAssetsOwnedAndReady` rejects **every** `deletedAt !== null` asset unconditionally, all unrelated saves fail `400 INVALID_ASSET_REFERENCE` until that archived binding is manually stripped.
  2. In `runPhase3AiEdit`, `verifyAssetsOwnedAndReady` runs at line 1572 *after* executing the Gemini model edit call (incurring provider tokens/latency before aborting and refunding customer credits).
- **Reproduction Evidence:**  
  Inspected [assets.test.ts](file:///e:/website-builder-2.0/tests/phase5/assets.test.ts#L649-L660): saving `parsedDoc` again after archiving `assetLogo` returns HTTP `400` (`INVALID_ASSET_REFERENCE`). Inspected `phase3-pipeline.ts` lines 1480–1575 (`editRes` runs at line 1480; `verifyAssetsOwnedAndReady` runs at line 1572).
- **Recommended Fix:**  
  Differentiate *newly introduced* asset IDs (must have `deletedAt === null && processingStatus === 'ready'`) from asset IDs already present in the prior `activeRevision`/`businessProfile` (allow if `ownerId` matches and `storageDeletedAt === null`), OR check pre-edit readiness before calling Gemini in `runPhase3AiEdit`.

---

## FINDING-P5-03 — Permissive `brand.logoAssetId` Schema Causes HTTP `503` Instead of `400` on Malformed Input in Supabase Mode

- **Severity:** **Low-Medium** (Input Validation / Error Hygiene Parity)
- **Locations:**
  - [business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts#L180-L196) & [business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts#L298)
  - [supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts#L692-L708)
- **Impact:**  
  `BusinessProfileSchema.brand.logoAssetId` is typed `z.string().optional()` (non-UUID strings pass Zod validation). `extractAssetIdsFromBusinessProfile` extracts `brand.logoAssetId` and passes it directly into `SupabaseAssetStore.verifyAssetsOwnedAndReady`, where `.in('id', uniqueIds)` causes PostgreSQL UUID cast error `22P02` (`invalid input syntax for type uuid`), mapping to HTTP `503 ASSET_STORAGE_UNAVAILABLE` rather than deterministic `400 INVALID_ASSET_REFERENCE`. *(Offline `LocalMemoryAssetStore` returns `400`.)*
- **Reproduction Evidence:**  
  Inspected `business-profile.ts` line 298 (`logoAssetId: z.string().optional()`) and `supabase-asset-store.ts` lines 700–708 (no UUID format pre-check before Postgres `.in('id', uniqueIds)`).
- **Recommended Fix:**  
  Validate UUID syntax for each `reqId` at the start of `SupabaseAssetStore.verifyAssetsOwnedAndReady` and throw `400 INVALID_ASSET_REFERENCE` cleanly when any ID fails UUID validation (keeping legacy non-UUID fixture safety intact if needed, or tightening `brand.logoAssetId` if fixtures do not use arbitrary strings).

---

## FINDING-P5-04 — Minor SQL Lock Order, Concurrent Replay Flag & Modal Filter/Replace State Parity

- **Severity:** **Low**
- **Locations:**
  - [202612130002_phase5_customer_assets.sql](file:///e:/website-builder-2.0/supabase/migrations/202612130002_phase5_customer_assets.sql#L214-L238) (`reconcile_expired_asset_reservations`)
  - [supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts#L331-L365) (`finalizeUpload` concurrent replay flag)
  - [AssetLibraryModal.tsx](file:///e:/website-builder-2.0/src/components/assets/AssetLibraryModal.tsx#L81-L108) & [AssetLibraryModal.tsx](file:///e:/website-builder-2.0/src/components/assets/AssetLibraryModal.tsx#L239-L259)
- **Details:**
  1. `reconcile_expired_asset_reservations` updates `customer_assets` before `customer_storage_quotas` without acquiring `FOR UPDATE` on `customer_storage_quotas` first (unlike `reserve`/`finalize`/`release`, creating an inverted lock order only if `getQuota` and `finalize` race on the same expired row) and sums `ca.file_size_bytes` instead of `ca.reserved_bytes`.
  2. When two concurrent `/finalize` requests arrive while `processingStatus === 'pending'`, the second caller passes line 225, completes the RPC idempotently at line 429 without double-charging `used_bytes`, and returns `replayed: false` at line 363.
  3. `AssetLibraryModal` does not reset `categoryFilter`/`searchInput`/`page` when kept mounted across mode/defaultCategory transitions, and `Replace with New Upload` in `manage` mode does not display a reminder if an open editor draft still holds the archived ID.
- **Recommended Fix:**  
  Lock `customer_storage_quotas FOR UPDATE` first inside `reconcile_expired_asset_reservations` (forward migration), compare `prev_status` vs returned row in `finalizeUpload` for `replayed`, and reset modal filters on `isOpen`/`mode` transitions.
