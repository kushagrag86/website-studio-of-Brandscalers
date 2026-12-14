# Phase 5 — Visual Quality Audit Report (Fresh Gemini 3.5 Flash-Lite Baseline)

**Date:** 2026-12-14  
**Browser Engine:** Real headless Google Chrome via Playwright against running Next.js application (`http://localhost:3108`)  
**Screenshots Captured:** **21 / 21 PNGs** (`7` per site under `PHASE5-REPORTS/visual-audit/fresh-generations/`)  
**DOM/Network Diagnostics:** [browser-diagnostics.json](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/browser-diagnostics.json)

> **Verdict Separation:**
> - **Technical Pipeline Verdict:** **CONDITIONAL PASS** (3/3 live AI builds succeeded with 0 schema errors, 0 fallbacks, exact 250-credit accounting, 0 browser console errors, 0 failed network requests, 0 horizontal overflow, and 168/168 offline tests passing; Docker Desktop offline blocks live Supabase integration re-verification).
> - **Visual Quality Verdict:** **FAIL (Needs Prompt, Chrome-Pinning & Renderer Remediation)** — Websites render reliably without technical crashes, **but visually look generic, wireframe-heavy, and template-repetitive**, confirming the owner's concern.

---

## 1. Visual Evidence Inventory (All 21 Screenshots Inspected)

| Site | Desktop (`1440` mode, `1280px` rendered frame) | Mobile (`390×844` container mode) | Browser Metrics |
|---|---|---|---|
| **1. Restaurant** (`Saffron & Crumb Hearth Kitchen`) | [desktop-full](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/restaurant/desktop-full.png), [desktop-top](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/restaurant/desktop-top.png), [desktop-middle](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/restaurant/desktop-middle.png), [desktop-footer](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/restaurant/desktop-footer.png) | [mobile-full](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/restaurant/mobile-full.png), [mobile-top](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/restaurant/mobile-top.png), [mobile-middle](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/restaurant/mobile-middle.png) | `1280×2356` desktop, `390×3411` mobile, `0` console errs, `0` net fails, `0` overflow |
| **2. Clinic** (`Harborview Orthopedic & Physio Clinic`) | [desktop-full](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/clinic/desktop-full.png), [desktop-top](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/clinic/desktop-top.png), [desktop-middle](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/clinic/desktop-middle.png), [desktop-footer](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/clinic/desktop-footer.png) | [mobile-full](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/clinic/mobile-full.png), [mobile-top](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/clinic/mobile-top.png), [mobile-middle](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/clinic/mobile-middle.png) | `1280×2757` desktop, `390×4887` mobile, `0` console errs, `0` net fails, `0` overflow |
| **3. Ecommerce** (`Kestrel Outdoor Carry Co.`) | [desktop-full](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/ecommerce/desktop-full.png), [desktop-top](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/ecommerce/desktop-top.png), [desktop-middle](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/ecommerce/desktop-middle.png), [desktop-footer](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/ecommerce/desktop-footer.png) | [mobile-full](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/ecommerce/mobile-full.png), [mobile-top](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/ecommerce/mobile-top.png), [mobile-middle](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/ecommerce/mobile-middle.png) | `1280×2081` desktop, `390×3174` mobile, `0` console errs, `0` net fails, `0` overflow |

---

## 2. Comparative Visual Scorecard (1–10 Scale, Inspected from Real PNGs)

| Dimension | Restaurant | Clinic | Ecommerce | Honest Visual Assessment |
|---|---:|---:|---:|---|
| 1. Business Specificity | 6 | 7 | 5 | Copy mentions real facts, but Restaurant/About leaked a planning instruction as H1 (`"Share the story of..."`) and Ecommerce Hero promoted a single SKU name instead of the brand. |
| 2. Visual Identity Differentiation | 5 | 5 | 5 | Font/color tokens differ (`Cormorant`/`#8a5d4e` vs `Figtree`/`#f58420` vs `Montserrat`/`#1f4fd8`), yet page anatomy, card chrome, and proportions read like 3 skins on 1 wireframe. |
| 3. Above-the-Fold Hero Quality | 4 | 4 | 4 | Giant blank `[Featured Business Image]` wireframe rectangle dominates the right ~45% of desktop top and pushes content down ~400px on mobile. |
| 4. Layout & Section Variety | 3 | 5 | 3 | Restaurant Home and Ecommerce Home have the **exact same 5-section sequence** (`header -> hero-split -> feature-row -> cta -> footer`), omitting Restaurant dishes and Kestrel product cards/prices from Home completely! |
| 5. Typography Hierarchy | 7 | 7 | 7 | Clean scale and readable pairings; Cormorant serif fits Restaurant well, Figtree/Montserrat fit Clinic/Ecommerce. |
| 6. Color Palette & Contrast | 7 | 7 | 7 | Crisp light contrast; `#f58420` orange + `#45230f` brown footer on Clinic feels a bit warm/retail rather than calm clinical, though legible. |
| 7. Imagery & Visual Richness | 2 | 2 | 2 | `imgCount = 0` across all 3 sites; both `hero-split` and `feature-row` unconditionally render ugly literal wireframe placeholders (`[Featured Business Image]`, `[Feature Image]`). |
| 8. Header & Navigation UX | 4 | 4 | 4 | Desktop phone collides with CTA button (`0px` gap in [SiteHeader.tsx#L82](file:///e:/website-builder-2.0/src/engine/renderer/components/SiteHeader.tsx#L82)); inner pages mutate nav labels & order; mobile header truncates brand name next to wide CTA. |
| 9. Footer Completeness & Polish | 3 | 3 | 3 | Every site exposes internal developer copy (`"Website Studio 2.0 Vertical Slice · Isolated Architecture"`, `"Generated by Website Studio 2.0 Vertical Slice"`) via [SiteFooter.tsx#L83](file:///e:/website-builder-2.0/src/engine/renderer/components/SiteFooter.tsx#L83) & schema default. |
| 10. Mobile Responsiveness | 5 | 5 | 5 | Zero horizontal overflow and working hamburger toggle, **but** unscoped `.btn.btn-primary` in [builder-ui.css#L189-L192](file:///e:/website-builder-2.0/src/styles/builder-ui.css#L189-L192) shrinks primary hero CTAs smaller than secondary buttons on 390px mobile. |
| 11. Conversion Readiness | 5 | 6 | 4 | Functional `tel:`/`internal-link` CTAs exist, **but** [CallToAction.tsx#L74](file:///e:/website-builder-2.0/src/engine/renderer/components/CallToAction.tsx#L74) prefixes a padlock emoji (`🔒`) onto opening hours and workshop notes, and Ecommerce Home shows zero products or WhatsApp CTA. |
| **Overall Visual Score** | **4.6 / 10** | **5.0 / 10** | **4.5 / 10** | **Not yet indistinguishable from a generic template; clear renderer & planner gaps identified below.** |

---

## 3. Key Question Answered: Do These Three Websites Look Genuinely Different or Like Variations of One Generic Template?

**Verdict: They still look like variations of one generic template.**

While palette tokens (`editorial` terracotta + serif, `local-service` orange + clean sans, `modern` cobalt blue + dark navy footer) and copy topic change, the **structural silhouette is virtually identical**:
1. Identical sticky top bar (`Brand + 4–5 centered links + 📞 digits touching solid CTA button`).
2. Identical 50/50 Hero (`Eyebrow + H1 + lead + two rectangular buttons` on left, giant `[Featured Business Image]` box on right).
3. Identical 50/50 Feature Row (`Eyebrow + H2 + paragraph + 3–4 ✓ checkmarks + button` on left, `[Feature Image]` box on right).
4. Identical centered CTA band with `🔒` padlock prefix.
5. Identical 3-column dark footer ending with `"Website Studio 2.0 Vertical Slice · Isolated Architecture"`.

---

## 4. Prioritized Visual & Planner Root Causes (For Next Remediation Phase)

1. **P0 — Unconditional Wireframe Placeholders ([HeroSplit.tsx#L94-L115](file:///e:/website-builder-2.0/src/engine/renderer/components/HeroSplit.tsx#L94-L115), [FeatureRow.tsx#L44-L47](file:///e:/website-builder-2.0/src/engine/renderer/components/FeatureRow.tsx#L44-L47)):** Replace `[Featured Business Image]` / `[Feature Image]` boxes when `mediaUrl`/`mediaAsset` is absent with either single-column editorial typography, structured highlight cards/badges, or archetype-specific non-fabricated content blocks (menu highlights, clinic hours card, product spec summary).
2. **P0 — Hardcoded Internal Watermark & Padlock Icon ([SiteFooter.tsx#L70-L85](file:///e:/website-builder-2.0/src/engine/renderer/components/SiteFooter.tsx#L70-L85), [website-document.ts#L406](file:///e:/website-builder-2.0/src/engine/schemas/website-document.ts#L406), [CallToAction.tsx#L74](file:///e:/website-builder-2.0/src/engine/renderer/components/CallToAction.tsx#L74)):** Remove `"Website Studio 2.0 Vertical Slice"` engineering strings and remove unconditional `🔒` emoji before `reassuranceNote`.
3. **P1 — Desktop Header Action Gap & Mobile Primary Button Shrinking ([SiteHeader.tsx#L82](file:///e:/website-builder-2.0/src/engine/renderer/components/SiteHeader.tsx#L82), [builder-ui.css#L189-L192](file:///e:/website-builder-2.0/src/styles/builder-ui.css#L189-L192), [builder-ui.css#L224-L227](file:///e:/website-builder-2.0/src/styles/builder-ui.css#L224-L227)):** Add `gap: 14px` to `.hdr-actions`, format/preserve `+1` cleanly on header phone, and scope `.hdr-bar .btn.btn-primary` in `@container` / `@media (max-width: 480px)` so hero/CTA primary buttons stay equal height to secondary buttons on mobile.
4. **P1 — Deterministically Pin Shared Chrome & Showcase Key Offerings on Home (`phase3-pipeline.ts` Stage 3/4):** Pin canonical `navLinks`, `header`, and `footer` deterministically across all pages so inner pages (`services`, `menu`, `products`) never scramble or bloat nav bars; guide Stage 3 Home planning so restaurants show featured menu offerings (`service-grid`) and ecommerce stores show key products + prices + primary WhatsApp/shop action on Home rather than hiding them off-page.
5. **P2 — Preview Frame Scroll & 1440px Width Cap ([page.tsx#L896](file:///e:/website-builder-2.0/src/app/page.tsx#L896), [builder-ui.css#L100-L110](file:///e:/website-builder-2.0/src/styles/builder-ui.css#L100-L110)):** Desktop (`1440`) mode currently clamps `.preview-viewport-frame` to `1280px` and `overflow-x: hidden; overflow-y: visible` + `flex-shrink: 1` causes `.preview-viewport-frame` itself to scroll internally rather than `.preview-container`.
