# Phase 5 — Renderer & Asset Flow Audit

## 1. End-to-End Generation-to-Render Pipeline

1. **Profile Input (`BusinessProfileSchema`):**
   - [`src/engine/schemas/business-profile.ts`](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts#L144-L166) defines `assets: AssetSchema[]` (`id`, `kind`, `source`, `url`, `alt?`, `attribution?`) and `brand.logoAssetId`.
   - In Phase 4 (`profile-mapper.ts` / `IntakeModal.tsx`), `assets` always defaults to `[]`.
2. **Generation Consumption (`phase3-pipeline.ts`, `static-fallback.ts`):**
   - [`phase3-pipeline.ts`](file:///e:/website-builder-2.0/src/engine/generation/phase3-pipeline.ts#L265-L300) forwards `profile.assets` in Stage 3 (`SitePlan`) and Stage 4 (`Section Content`) prompts with directive: *"Use only verified business facts, offerings, contact fields, and user assets."*
   - [`static-fallback.ts`](file:///e:/website-builder-2.0/src/engine/generation/static-fallback.ts#L110-L187) inspects `profile.assets`: finds `kind === 'logo'` for `site-header.logoUrl`, and `kind === 'photo'` for `hero-split.mediaUrl`, `feature-row.mediaUrl`, and `gallery-grid` (rendering `[Featured Business Image]` placeholders when `assets` is empty).
3. **Document Validation (`WebsiteDocumentSchema`):**
   - [`src/engine/schemas/website-document.ts`](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts#L26-L36) validates image fields via `SafeImageUrlSchema` (`validateImageUrl(val, { allowRelativeDemoPath: true })`) enforced on strict component schemas and via recursive `validateValueAgainstSchemaSecurity()`.
4. **Rendering (`WebsiteRenderer.tsx`, `registry.tsx`, Components):**
   - [`WebsiteRenderer.tsx`](file:///e:/website-builder-2.0/src/engine/renderer/WebsiteRenderer.tsx) compiles `DesignTokens` CSS variables (`--r`, `data-images`, etc.) and dispatches visible sections to [`COMPONENT_REGISTRY`](file:///e:/website-builder-2.0/src/engine/renderer/registry.tsx).
5. **QA & Export/Publish (`checks.ts`, `ExportModal.tsx`, `PublishModal.tsx`):**
   - [`qa/checks.ts`](file:///e:/website-builder-2.0/src/engine/qa/checks.ts#L6) lists `'assets'` in `QaCheckResult.category` union, **but zero actual asset QA checks are implemented** (e.g. broken image checks, missing alt text checks, ungrounded external image URL checks).

## 2. Component-by-Component Media Capability Matrix

| Component | Schema Media Fields | Actual Rendered Markup | Confirmed Behavior & Gaps |
|---|---|---|---|
| `site-header` ([`SiteHeader.tsx`](file:///e:/website-builder-2.0/src/engine/renderer/components/SiteHeader.tsx)) | `logoUrl?: SafeImageUrlSchema` | Text-only `<span>{props.businessName}</span>` | **DEFECT / GAP:** `props.logoUrl` is **completely ignored** in JSX; no `<img>` rendered even when `logoUrl` is present! |
| `hero-split` ([`HeroSplit.tsx`](file:///e:/website-builder-2.0/src/engine/renderer/components/HeroSplit.tsx)) | `mediaUrl?: SafeImageUrlSchema`, `mediaAlt?: string` | `<img src={props.mediaUrl} alt={props.mediaAlt \|\| props.title} style={{ width: '100%', height: 'auto', display: 'block', objectFit: 'cover', aspectRatio: '4/3' }} />` or `[Featured Business Image]` div | **PARTIAL:** Renders plain `<img>`. Missing `width`/`height` HTML attributes, `fetchPriority="high"`, `decoding="async"`, `objectPosition` framing, `onError` graceful fallback, and video option. |
| `hero-centered` (`HeroCentered.tsx`) | None (`backgroundVariant`) | No media | Does not support optional hero background media/image overlay. |
| `feature-row` ([`FeatureRow.tsx`](file:///e:/website-builder-2.0/src/engine/renderer/components/FeatureRow.tsx)) | `mediaUrl?: SafeImageUrlSchema`, `mediaAlt?: string`, `mediaPosition` | `<img src={props.mediaUrl} ... aspectRatio: '4/3' />` or `[Feature Image]` | **PARTIAL:** Plain `<img>`. Missing `loading="lazy"`, `decoding="async"`, `width`/`height`, `objectPosition`, `onError` fallback. |
| `gallery-grid` ([`GalleryGrid.tsx`](file:///e:/website-builder-2.0/src/engine/renderer/components/GalleryGrid.tsx)) | `items[].mediaUrl` (**required**), `title?`, `caption?`, `aspectRatio` | `<img src={item.mediaUrl} alt={item.title \|\| 'Gallery image'} ... />` | **PARTIAL:** Plain `<img>`. No `alt` field separate from `title`, no `loading="lazy"`, no `onError` fallback, no lightbox/video support. |
| `service-grid` (`ServiceGrid.tsx`) | `services[].icon?: string` | No photo field | No service card image support (only optional icon text). |
| `testimonial-list`, `cta`, `faq`, `contact-form`, `location-hours`, `site-footer` | None | Text/cards only | No avatar/background/map-image/document link support (`favicon` missing on `WebsiteDocumentSchema`). |

## 3. Editor & Asset Replacement Audit (`SectionEditor.tsx` & `/api/edit`)

- [`SectionEditor.tsx`](file:///e:/website-builder-2.0/src/components/editor/SectionEditor.tsx) only renders controls for `visible`, `surfaceStyle`, `eyebrow`, `title`, `heading`, `lead`, and `description`.
- There is **no UI control** to attach, replace, reposition (`objectPosition`), set `alt` text for, or remove `logoUrl`, `hero-split.mediaUrl`, `feature-row.mediaUrl`, or `gallery-grid.items` images manually (0 credits).
- Note on demo/fixture paths: [`src/fixtures/demo-business-clinic.json`](file:///e:/website-builder-2.0/src/fixtures/demo-business-clinic.json#L60) references `url: "/demo/brightline-logo.svg"`, which passes `validateImageUrl(..., { allowRelativeDemoPath: true })` in tests, though no `public/demo/brightline-logo.svg` file exists on disk.
- External resources / CSS: [`brandscalers-library.css`](file:///e:/website-builder-2.0/src/styles/brandscalers-library.css) already defines `.bs img { max-width: 100%; }`, `.bs .ph`, `[data-images=square|arch|circle]`, responsive grid rules at `900px` / `600px`, and `.gal-cell` / `.gal-cols` classes, providing existing visual tokens to leverage cleanly.
