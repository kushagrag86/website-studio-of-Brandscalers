# Phase 5 — Final Remediation Report (B1–B4)

**Date:** 2026-12-14  
**Repository:** `kushagrag86/website-studio-of-Brandscalers` (`e:\website-builder-2.0`)  
**Branch / Base Commit:** `main` @ `079ace0`  
**Technical Verdict:** **CONDITIONAL PASS** *(all B1–B4 code findings resolved and verified in unit/integration/browser tests; live Docker/Supabase migration re-run pending Docker Engine startup)*

---

## 1. Technical Findings Fixed (B1–B4)

### B1 — Archived-but-Retained Asset References Across Edits & Restores
- **Root Cause:** `verifyAssetsOwnedAndReady` previously rejected every asset with `deletedAt !== null`. Deleting a referenced asset archives it (`deleted_at = NOW()`, `storage_deleted_at = NULL`) to keep older revisions intact, which subsequently blocked unrelated manual/AI/profile edits carrying forward the already-bound asset ID — and in `runPhase3AiEdit` this ran *after* calling Gemini.
- **Implemented Fix:**
  - Extended `AssetRepository.verifyAssetsOwnedAndReady(ownerId, assetIds, options?: { allowedArchivedIds?: Iterable<string> })` across [repository.ts](file:///e:/website-builder-2.0/src/lib/assets/repository.ts#L1-L40), [supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts#L700-L760), and [local-memory-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/local-memory-asset-store.ts#L620-L670).
  - Previously saved references on the active project profile / active revision (and prior revisions when `changeSource === 'restore'`) are allowed when owned by `userId`, `processingStatus === 'ready'`, and `storageDeletedAt === null`.
  - Newly introduced archived assets, cross-user assets, and physically purged assets (`storageDeletedAt !== null`) remain rejected with HTTP `400 INVALID_ASSET_REFERENCE`.
  - Enforced across [revisions/route.ts](file:///e:/website-builder-2.0/src/app/api/projects/%5BprojectId%5D/revisions/route.ts#L55-L85), [projects/[projectId]/route.ts](file:///e:/website-builder-2.0/src/app/api/projects/%5BprojectId%5D/route.ts#L67-L95), and both pre-Gemini and pre-persistence gates in [phase3-pipeline.ts](file:///e:/website-builder-2.0/src/engine/generation/phase3-pipeline.ts#L430-L450) & [phase3-pipeline.ts](file:///e:/website-builder-2.0/src/engine/generation/phase3-pipeline.ts#L1370-L1385).
- **Test Coverage:** All 8 required scenarios verified in [assets.test.ts](file:///e:/website-builder-2.0/tests/phase5/assets.test.ts).

### B2 — Quota Reservation Release on `QUOTA_EXCEEDED` Overflow
- **Root Cause:** In `202612130002_phase5_customer_assets.sql`, unhandled `RAISE EXCEPTION 'QUOTA_EXCEEDED'` (`P0001`) rolled back the `UPDATE` statements inside `finalize_customer_asset`, and `SupabaseAssetStore.finalizeUpload` did not call `release_customer_asset_reservation()` afterward.
- **Implemented Fix:**
  - Updated [supabase-asset-store.ts](file:///e:/website-builder-2.0/src/lib/assets/supabase-asset-store.ts#L325-L385) so on `finalize` failure (`P0001` or DB error), if a concurrent request did not already finalize to `'ready'`, all uploaded/generated variants (`storagePath`, `webPath`, `thumbPath`) are safely deleted and `admin.rpc('release_customer_asset_reservation', ...)` runs idempotently via `service_role`.
  - Added forward migration [202612140001_phase5_remediation.sql](file:///e:/website-builder-2.0/supabase/migrations/202612140001_phase5_remediation.sql) removing dead rolled-back updates inside `finalize_customer_asset` and adding atomic `finalize_customer_asset_checked` (`replayed` boolean + `SECURITY DEFINER` / `service_role`-only grants).

### B3 — Pre-Query UUID Validation (`22P02` Elimination)
- **Root Cause:** `brand.logoAssetId` allowed arbitrary strings (`z.string().optional()`), letting malformed strings hit Postgres `.in('id', uniqueIds)` (`22P02` -> `503`).
- **Implemented Fix:** Added `isStrictAssetUuid()` in [types.ts](file:///e:/website-builder-2.0/src/lib/assets/types.ts#L155-L162), tightened `brand.logoAssetId` to `.uuid()` in [business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts#L298), and validated every requested ID before querying storage/DB in both `SupabaseAssetStore` and `LocalMemoryAssetStore`.

### B4 — Reconciliation Lock Order, Replay Flag & Modal State
- **SQL Forward Migration ([202612140001_phase5_remediation.sql](file:///e:/website-builder-2.0/supabase/migrations/202612140001_phase5_remediation.sql)):** Updated `reconcile_expired_asset_reservations()` to lock `customer_storage_quotas FOR UPDATE` first (matching `reserve`/`finalize`/`release`/`archive_or_delete`) and sum `coalesce(ca.reserved_bytes, 0)`. Added `finalize_customer_asset_checked()` returning exact `replayed` boolean on concurrent retries.
- **UI State ([AssetLibraryModal.tsx](file:///e:/website-builder-2.0/src/components/assets/AssetLibraryModal.tsx), [SectionEditor.tsx](file:///e:/website-builder-2.0/src/components/editor/SectionEditor.tsx), [page.tsx](file:///e:/website-builder-2.0/src/app/page.tsx)):** Reset `categoryFilter`, `searchInput`, `scopeFilter`, `sortBy`, `page`, and selection cleanly when opening/switching modal modes, and added `activeDraftAssetIds` warnings when replacing or archiving assets referenced by open drafts.

---

## 2. Files Changed in Part B Remediation

- Added forward migration: `supabase/migrations/202612140001_phase5_remediation.sql`
- Modified assets/validation/API/UI: `src/lib/assets/{types,repository,supabase-asset-store,local-memory-asset-store}.ts`, `src/engine/schemas/business-profile.ts`, `src/app/api/projects/[projectId]/route.ts`, `src/app/api/projects/[projectId]/revisions/route.ts`, `src/engine/generation/phase3-pipeline.ts`, `src/components/assets/AssetLibraryModal.tsx`, `src/components/editor/SectionEditor.tsx`, `src/app/page.tsx`
- Updated tests: `tests/phase5/assets.test.ts`, `tests/rls-sql-audit.test.ts`

---

## 3. Verification Summary

- `tests/rls-sql-audit.test.ts` + `tests/phase5/assets.test.ts`: **11 / 11 passed**.
- `npx tsc --noEmit`: **0 errors**.
- `npm test`: **27 / 27 files, 163 / 163 tests passed** (`9.52s`).
- `npm run build`: Next.js `15.5.28` build passed (`19/19` pages, all `/api/assets*` routes built).
- **Post-B4 Chrome Browser E2E (`http://localhost:3106` offline local-memory mode):** Passed (verified modal filter/search/sort reset on reopen & `Header Logo` picker `categoryFilter=""`, `uploadCategory="logo"`, zero JS/API errors).
- **Remaining Condition:** Re-applying `202612140001_phase5_remediation.sql` and re-running `tests/integration/supabase.local.spec.ts` against live local Docker Supabase remains blocked until Docker Desktop Engine starts.
