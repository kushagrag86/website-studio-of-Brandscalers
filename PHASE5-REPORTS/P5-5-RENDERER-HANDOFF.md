# Phase 5.5 & 5.6 Renderer & Delivery Handoff Specification

**Purpose:** Document the clean boundary between completed P5.1–P5.4 (asset storage, upload, library, and stable `assetId` document binding) and the upcoming P5.5 (renderer asset resolution, responsive optimization, public published-site delivery) and P5.6 (scheduled cleanup worker).

---

## 1. What P5.4 Already Persists (Input Contract for P5.5)

Website documents ([website-document.ts](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts)) and business profiles ([business-profile.ts](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts)) persist ONLY stable UUID references — never temporary signed URLs:

- Document level:
  - `document.brandAssets?.logoAsset`: `AssetReference` (`{ assetId, role: 'logo', alt?, objectPosition? }`)
  - `document.brandAssets?.faviconAsset`: `AssetReference` (`{ assetId, role: 'favicon', alt?, objectPosition? }`)
- Section prop level:
  - `site-header`: `props.logoAsset`
  - `hero-split`: `props.mediaAsset` (precedence over fallback `mediaUrl` when present)
  - `hero-centered`: `props.backgroundAsset`
  - `feature-row`: `props.mediaAsset`
  - `service-grid`: `props.services[i].mediaAsset`
  - `gallery-grid`: `props.items[i].mediaAsset` (`mediaUrl` already optional when `mediaAsset` is present)
  - `testimonial-list`: `props.testimonials[i].avatarAsset`

**Verified Browser Observation from P5.4 E2E:**
Binding `logoAsset` (`site-header`) and `mediaAsset` (`hero-split`) in `SectionEditor` persists those exact `AssetReference` structures cleanly across auto-save and full page reload (`Draft: v3`), while `SiteHeader.tsx` and `HeroSplit.tsx` currently continue reading legacy `logoUrl` / `mediaUrl` fields until P5.5 renderer upgrades are implemented.

---

## 2. Required P5.5 Implementation Scope

1. **Workspace Preview Asset Resolution:**
   - Resolve `AssetReference.assetId` (preferring `mediaAsset`/`logoAsset`/`backgroundAsset`/`avatarAsset` over any legacy `mediaUrl`/`logoUrl`) either via authenticated `/api/assets/[assetId]/content?variant=web` inside the logged-in editor preview OR a batched signed-URL map passed cleanly to `WebsiteRenderer` as an ephemeral `resolvedAssetUrls?: Record<string, { webUrl: string; thumbUrl: string }>` prop (never mutating `document_json`).
2. **Renderer Component Upgrades (`src/engine/renderer/components/`):**
   - `SiteHeader.tsx`: render `<img src={...} alt={logoAsset.alt || businessName} />` cleanly when `logoAsset` or `logoUrl` is present.
   - `HeroSplit.tsx`, `FeatureRow.tsx`, `HeroCentered.tsx`, `ServiceGrid.tsx`, `GalleryGrid.tsx`, `TestimonialList.tsx`: respect `AssetReference.objectPosition` CSS `object-position`, `alt`, responsive `width`/`height` hints, `decoding="async"`, and crisp placeholder-free behavior when no image is supplied.
3. **Public Published-Site Asset Delivery (`published_revision_id` scope):**
   - Expose published-site-only public asset delivery (or signed-cache proxy) strictly gated to assets actively referenced by `projects.published_revision_id` (`website_revisions`), ensuring unreferenced/draft-only customer uploads remain 100% private.
4. **QA Completeness Integration ([checks.ts](file:///e:/website-builder-2.0/src/engine/qa/checks.ts)):**
   - Implement the reserved `'assets'` QA check category verifying all bound `assetId`s exist, are `ready`, and warn if referenced image dimensions or missing `alt` text fail accessibility guidelines.

---

## 3. Required P5.6 Background Cleanup Worker Scope

- Periodic service-role job calling `reconcile_expired_asset_reservations()` globally (cleaning abandoned unfinalized `<uid>/<assetId>/original` objects past `reservation_expires_at` + grace window) and purging archived assets only AFTER no `website_revisions` row or `projects.business_profile_json` references `assetId`.
