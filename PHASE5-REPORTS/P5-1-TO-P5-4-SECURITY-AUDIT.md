# Phase 5 (P5.1–P5.4) Security & Data Integrity Audit

**Scope:** P5.1 Private Storage & Quota Ledger, P5.2 Signed Upload & Binary Processing, P5.3 Asset Library API/UI, P5.4 Document Binding & Retention Safety

---

## 1. Security Controls Verified

| Control Domain | Requirement | Implemented Control | Verification Status |
|---|---|---|---|
| **Bucket Visibility** | Private customer bucket only | `storage.buckets` `public = false`, `file_size_limit = 5242880`, MIME allowlist `JPEG/PNG/WebP/AVIF` | Verified via SQL migration + live local Supabase Storage |
| **Storage Path Isolation** | Tenant folder scoping, no direct UPDATE/DELETE | `storage.objects` INSERT/SELECT policies check `(storage.foldername(name))[1] = auth.uid()::text` & `<uid>/<assetId>/original` | Verified against local Supabase (`User B` blocked from `User A` object) |
| **PostgreSQL Row-Level Security** | Strict per-customer rows & server-only quota mutations | `ENABLE/FORCE ROW LEVEL SECURITY` on `customer_assets` & `customer_storage_quotas`; `authenticated` granted `SELECT` only; all `SECURITY DEFINER` RPCs revoked from `public/anon/authenticated` | Verified by [rls-sql-audit.test.ts](file:///e:/website-builder-2.0/tests/rls-sql-audit.test.ts) & live [supabase.local.spec.ts](file:///e:/website-builder-2.0/tests/integration/supabase.local.spec.ts) |
| **Cross-Tenant Non-Disclosure** | Foreign asset/project lookups never confirm existence | Cross-user `GET/PATCH/DELETE/finalize/preview/content` return `404` (`ASSET_NOT_FOUND` / `PROJECT_NOT_FOUND`) rather than `403` | Verified in [assets.test.ts](file:///e:/website-builder-2.0/tests/phase5/assets.test.ts) |
| **Binary Magic-Byte & Codec Validation** | Never trust browser MIME/extension; strip EXIF/GPS | `detectImageMagicMime` checks leading binary headers; `sharp` decodes full pixel stream (`limitInputPixels: 8000^2`), `.rotate()`, strips metadata, re-encodes `web.webp` & `thumb.webp` | Verified against JPEG w/ EXIF, PNG, WebP, AVIF, SVG+XSS, HTML, PDF, GIF, PE/EXE, empty & MIME-spoofed files |
| **XSS / SVG / Content Sniffing** | Block executable uploads & browser MIME sniffing | SVG/HTML/XML explicitly blocked at reserve, magic-byte, and decoder layers; proxy `/content` sets `X-Content-Type-Options: nosniff` | Verified in [assets.test.ts](file:///e:/website-builder-2.0/tests/phase5/assets.test.ts) |
| **Quota Race & Leak Prevention** | 100 MB ceiling, expiry cleanup, idempotent release/finalize | Row lock (`FOR UPDATE`) on `customer_storage_quotas`, `reconcile_expired_asset_reservations()`, `quota_released` idempotency guard | Verified under concurrent reservations, double-release, expiry, and invalid upload cleanup |
| **Signed URL Hygiene** | Never persist ephemeral signed URLs into immutable revisions | Only `AssetReferenceSchema` (`{ assetId, role, alt, objectPosition }`) stored in revisions; strict Zod rejects URL/extra properties | Verified in [assets.test.ts](file:///e:/website-builder-2.0/tests/phase5/assets.test.ts) & Chrome reload persistence |
| **Reference-Aware Deletion & Replacement** | Never corrupt historical website revisions | `is_customer_asset_referenced` checks `website_revisions.document_json` & `projects.business_profile_json`; referenced assets archive softly (`deleted_at` set, storage bytes preserved); unreferenced assets delete binaries & credit `used_bytes`; `verifyAssetsOwnedAndReady` blocks newly binding archived/deleted/pending assets | Verified in offline tests, live Supabase integration, and Chrome E2E |
| **Upload Abuse Protection** | Per-user upload rate limits | `asset_upload` (`20 / 15 min`), `asset_write` (`60 / min`), `asset_read` (`120 / min`) via Postgres/memory buckets | Verified `429` enforcement in [assets.test.ts](file:///e:/website-builder-2.0/tests/phase5/assets.test.ts) |
| **Billing & Privacy Isolation** | 0 credits for assets; no service-role or internal paths leaked | `toPublicAssetSummary()` strips raw `storageBucket`, `storagePath`, `webStoragePath`, `thumbStoragePath`; credits untouched (`1,000`) | Verified across API tests and live Chrome session |

---

## 2. Residual Operational Notes (Handed Off to P5.5 / P5.6)

1. **Orphan Pending Storage Objects on Unfinalized Expiry:** `reconcile_expired_asset_reservations()` atomically releases `reserved_bytes` and marks expired rows `failed`, while `DELETE /api/assets/[id]` cleans cancelled uploads proactively. Scheduled physical deletion of orphaned unfinalized `/original` objects past expiry belongs to the **P5.6** cleanup worker.
2. **Signed Upload Proxy / CSP Header Note:** Direct browser PUT targets Supabase Storage (`https://<project>.supabase.co` or `http://127.0.0.1:54321`). Ensure Vercel/production Content-Security-Policy (`connect-src` & `img-src`) allows the configured `NEXT_PUBLIC_SUPABASE_URL` origin.
3. **Preview vs Published Website Rendering:** Inside `WebsiteRenderer` (`src/engine/renderer/...`), customer-bound `logoAsset`/`mediaAsset` IDs persist accurately in revisions, while live canvas rendering resolution (`assetId` -> optimized WebP delivery) is scheduled for **P5.5** (`P5-5-RENDERER-HANDOFF.md`).
