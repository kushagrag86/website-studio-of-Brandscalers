# Phase 5 — Test & Acceptance Plan

## 1. Upload & Validation Test Matrix
- Authenticated `POST /api/assets` with valid PNG/JPEG/WebP succeeds (`201`), extracts dimensions & SHA-256, stores binary in private storage + metadata in DB (`status = 'ready'`).
- Unauthenticated `POST /api/assets` fails cleanly (`401`).
- Spoofed `Content-Type: image/png` on an HTML/JS/text payload fails magic-byte check (`400`, zero bytes persisted to storage).
- Spoofed `.jpg` extension with ZIP/PDF/EXE bytes fails (`400`).
- Uploaded SVG (`image/svg+xml` or `<svg` XML content) rejected (`400`).
- Empty (`0` bytes) and truncated/corrupt image buffers fail (`400`).
- File exceeding configured max limit fails (`413`) cleanly without memory exhaustion.
- Duplicate SHA-256 upload by same user is deterministic (reuses existing ready record or creates clean distinct entry per approved policy without corrupting state).
- Simulated DB metadata insert failure after storage write triggers compensating storage object delete (no orphan blob).
- Exceeding `asset_upload` rate limit triggers `429 RATE_LIMIT_EXCEEDED` with `Retry-After`.

## 2. Ownership & Security Isolation Matrix
- User A cannot `GET /api/assets` and see User B's assets (`200` returns User A items only).
- User A cannot `GET /api/assets/[userBAssetId]/content`, `PATCH`, or `DELETE` (`404 PROJECT/ASSET_NOT_FOUND`, non-disclosing).
- Live local Supabase RLS check confirms `userBClient.from('customer_assets').select('*')` and `userBClient.storage.from('customer-assets').download(userAPath)` return empty / unauthorized.
- Attempting to supply another user's `project_id` in upload request fails FK/ownership verification (`404`/`403`).
- `publicUrl` is never returned or relied on for private workspace assets; signed URLs / session-gated content routes enforce short TTLs and `X-Content-Type-Options: nosniff`.

## 3. Renderer & Schema Binding Test Matrix
- `SiteHeader` renders `logoUrl` (`<img>` with `alt` + responsive sizing) cleanly alongside or in place of brand badge when provided.
- `HeroSplit`, `FeatureRow`, `GalleryGrid` render valid asset URLs with intrinsic `width`/`height`, `object-fit`, `object-position`, `decoding="async"`, `fetchPriority="high"` (hero), and `loading="lazy"` (below fold).
- Missing/404 asset triggers graceful visual placeholder fallback (never broken browser alt icon collapsing layout).
- User-supplied `alt` text containing HTML/script characters renders strictly as React text-escaped attribute (`<img alt="...">`, never `dangerouslySetInnerHTML`).
- Malformed or non-UUID `/api/assets/...` or `javascript:` / private-IP image URLs fail Zod schema validation and `validateValueAgainstSchemaSecurity()`.
- Retained historical `website_revisions` remain valid even after active draft swaps or asset replacement.

## 4. Lifecycle & Regression Matrix
- Deleting an asset actively referenced in a retained revision/published snapshot does **not** purge the underlying blob (archives cleanly so historical revision still renders).
- Unreferenced archived assets and abandoned `uploading` rows (>1h old) purge idempotently without errors on repeat runs.
- **Phase 1–4 Non-Regression Gate:**
  - `npx tsc --noEmit` (`0`)
  - Full `vitest run` across all existing `tests/` (`auth`, `api-protection`, `persistence-credits`, `phase3/*`, `phase4/*`, `schema`, `url-safety`, `renderer`, `editor`, `qa`)
  - Live `tests/integration/supabase.local.spec.ts` (`auth`, `RLS`, `credits 1000/250/2/0`, `immutability`)
  - Next.js `npm run build` (`0`)
  - Real Chrome CDP Browser E2E covering upload → library search/rename → bind logo/hero/gallery → multi-viewport preview (`1440`/`768`/`390`) → reload persistence → replace/delete protection.
