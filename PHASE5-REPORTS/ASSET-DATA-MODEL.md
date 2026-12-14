# Phase 5 — Asset Metadata & Ownership Model

## 1. Design Principle: Metadata vs Binary Separation + Account Reusability
- **Binary payloads** live exclusively in private **Supabase Storage** (`customer-assets` bucket) under non-guessable, tenant-scoped keys:
  `{owner_user_id}/{asset_id}/original.{ext}` (and optional normalized `{owner_user_id}/{asset_id}/web.webp`).
- **Database metadata** lives in PostgreSQL (`public.customer_assets` + optional `public.project_asset_links`), strictly isolated by RLS (`owner_user_id = auth.uid()`).
- **Ownership Scope:** Assets belong to a customer account (`user_id uuid not null references auth.users(id)`) with an optional origin `project_id uuid null` (`on delete set null` with FK matching `(project_id, user_id)` when non-null). This safely supports:
  1. Strict single-tenant isolation across customers.
  2. Cross-project asset reuse by the same customer (Requirements §2 item 8) without re-uploading logos or brand photography.
  3. Safe project deletion without immediately destroying assets shared by another project or retained snapshot.

## 2. Proposed `public.customer_assets` Table

| Column | Type & Constraints | Purpose | Necessity |
|---|---|---|---|
| `id` | `uuid primary key default gen_random_uuid()` | Stable immutable asset ID referenced by `WebsiteDocument` & `BusinessProfile` | Required |
| `user_id` | `uuid not null references auth.users(id) on delete cascade` | Authoritative tenant owner for RLS | Required |
| `origin_project_id` | `uuid null` (with composite FK `(origin_project_id, user_id)` -> `projects(id, user_id)` `on delete set null`) | Remembers originating project for filtering while permitting reuse | Necessary |
| `asset_kind` | `text not null check (asset_kind in ('logo', 'photo', 'video', 'document'))` | Categorizes usage & picker filters (`logo`, `photo` active initially) | Required |
| `display_name` | `text not null` (`1..120` chars) | Editable human-readable library label (decoupled from storage key) | Required |
| `original_filename` | `text not null` (sanitized basename, `<= 255` chars) | Audit & user reference only (never used in storage path) | Required |
| `storage_bucket` | `text not null default 'customer-assets'` | Target bucket identifier | Required |
| `storage_path` | `text not null unique` | Non-guessable `{user_id}/{id}/{variant}.{ext}` key | Required |
| `mime_type` | `text not null` | Server-verified MIME type from magic-byte check | Required |
| `byte_size` | `bigint not null check (byte_size > 0)` | Exact uploaded/stored size for quota & rendering headers | Required |
| `sha256_hash` | `text not null` | Deterministic duplicate detection & integrity verification | Highly Useful |
| `width` | `integer null check (width > 0)` | Extracted intrinsic width (prevents CLS) | Required for images |
| `height` | `integer null check (height > 0)` | Extracted intrinsic height (prevents CLS) | Required for images |
| `duration_ms` | `integer null` | Duration only if video upload enabled later | Optional (nullable) |
| `alt_text` | `text not null default ''` (`<= 300` chars) | Default accessibility description editable per asset | Required |
| `status` | `text not null default 'uploading' check (status in ('uploading', 'ready', 'failed', 'archived'))` | Enforces 2-phase upload consistency and soft-delete protection | Required |
| `visibility` | `text not null default 'private' check (visibility in ('private', 'published_snapshot'))` | Distinguishes private workspace assets from assets bound to published snapshots | Required |
| `archived_at` | `timestamptz null` | Soft-delete timestamp before orphan cleanup | Required |
| `created_at` / `updated_at` | `timestamptz not null` | Sorting and audit timestamps | Required |

*Note on fields evaluated and excluded/deferred cleanly:* No credit/cost ledger columns on assets; no raw EXIF GPS JSON storage (stripped rather than saved); no external stock provider IDs until a future stock integration is approved.

## 3. Revision & Asset Reference Representation

### Problem with Storing Raw Signed URLs
Storing `https://...supabase.co/storage/v1/object/sign/...?token=...` inside `website_revisions.document_json` breaks immutable historical revisions after the signed URL TTL expires (typically 15–60 minutes).

### Recommended Representation (`AssetRef` + Backwards-Compatible URL Contract)
Support **both**:
1. Existing external HTTPS/relative `/demo/...` strings (via `SafeImageUrlSchema`) for existing fixtures and Phase 1–4 backward compatibility.
2. Stable **Asset ID binding** (`assetId?: z.string().uuid()` paired with canonical resolver path `/api/assets/${id}/content` or `mediaAssetId`, `logoAssetId`, `objectPosition?: 'center' | 'top' | 'bottom' | 'left' | 'right'`) in `BusinessProfile` (`AssetSchema.assetId`) and section schemas (`SiteHeader`, `HeroSplit`, `FeatureRow`, `GalleryGrid`, optional `HeroCentered` / `ServiceGrid`).
- When rendering inside the **authenticated builder** (`WebsiteRenderer`), stable `/api/assets/[assetId]/content` (or batched signed URL map supplied server-side into `ComponentRenderContext`) verifies ownership and serves private content securely without expiring inside saved revisions!
- When **replacing** an asset in the Asset Library vs in a section:
  - **In-place revision-safe replacement:** Creating a new asset row + new `assetId` (or binding section's `assetId` to the new asset) keeps all historical revisions pointing to the original immutable asset intact unless explicitly deleted by the user after unreferencing!
  - Optional "Replace binary for same Asset ID" updates `storage_path` + increments cache-busting `updatedAt`/`sha256_hash` ONLY if explicitly chosen with clear UX warning that past revisions using that ID will render the updated asset. (Immutable copy-on-replace is safer for version history!)
