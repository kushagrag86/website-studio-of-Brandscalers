# Phase 5 — Design Quality Test & Live Audit Evidence

**Captured:** 2026-12-14 (following final code & CSS edits)  
**Repository:** `e:\website-builder-2.0` (`main` @ `079ace0`)  

---

## 1. Automated Verification Run (Executed After Final Edit)

| Check Command | Scope | Result | Exit Code |
|---|---|---|---|
| `npx vitest run tests/phase5/design-quality.test.ts tests/phase3/ tests/renderer.test.ts` | 9 test files (Design Quality + Phase 3 Atomicity, Schema Contracts, Completeness, Security & Routing + Renderer) | **9 / 9 files, 46 / 46 tests passed** (`2.86s`) | `0` |
| `npx tsc --noEmit` | Full TypeScript project type check | **0 errors** | `0` |
| `npm test` | Full offline Vitest suite | **29 / 29 files, 175 / 175 tests passed** (`6.83s`) | `0` |
| `npm run build` | Next.js `15.5.28` production build | **Passed** (`19/19` pages, all API routes & middleware built) | `0` |
| `git diff --check` | Trailing whitespace / conflict markers | **Clean** | `0` |

### `tests/phase5/design-quality.test.ts` Breakdown (`7 / 7` tests passing)
1. Assigns distinct planning blueprints, presets, and homepage section compositions across unrelated industries and all 14 `ArchetypeEnum` values.
2. Adapts site structure within the same industry when operating model and conversion objectives change (`online_store_checkout` vs `catalogue_without_checkout` / WhatsApp).
3. Never renders `[Featured Business Image]` or `[Feature Image]` wireframe boxes when images are absent, and removes `Vertical Slice` / `Isolated Architecture` watermark strings and `🔒` CTA icons.
4. Renders uploaded customer `AssetReference` images (`/api/assets/<uuid>/content?variant=...`) with explicit `alt` attributes across `SiteHeader`, `HeroSplit`, `FeatureRow`, `ServiceGrid`, `GalleryGrid`, and `TestimonialList`.
5. Rejects planning instruction headings (`isPlanningInstructionLeak`), internal studio jargon (`isInternalStudioJargonLeak`), nav drift, and fabricated or WhatsApp-swapped phone fields in `evaluateWebsiteCompleteness`.
6. Deterministically pins canonical `navLinks` labels/order and triggers bounded Repair when planning instructions leak in Stage 4 generation.
7. Preserves mobile primary CTA button sizing separation (`.hdr-bar .btn.btn-primary`) and true `1440px` desktop preview bounds.

---

## 2. Fresh Live Gemini v2 Generation Telemetry (`gemini-3.5-flash-lite` Temp Audit Override)

Source artifact: [generation-evidence.json](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/generation-evidence.json)  
Override used (isolated audit env only, production defaults in [model-routing.ts](file:///e:/website-builder-2.0/src/engine/generation/model-routing.ts) untouched): `gemini-3.5-flash-lite` across Stages 1, 2, 3, 4, and Repair.

| Metric | 1. Restaurant (`Saffron & Crumb`) | 2. Clinic (`Harborview Orthopedic`) | 3. Ecommerce (`Kestrel Outdoor Carry Co.`) |
|---|---|---|---|
| **Status / Fallback** | `SUCCEEDED` / `false` | `SUCCEEDED` / `false` | `SUCCEEDED` / `false` |
| **Generation Run ID** | `91da99eb-d16e-4896-8342-bb91a3199970` | `c436fb2d-8df2-4b0a-9dd1-1f26c112adf2` | `303b5659-e61f-4ad1-88b9-2ec899d27bb9` |
| **Project ID** | `f360b896-21f0-4a80-b6a0-e14db2edf048` | `c7974286-1546-4934-b0ad-1c082d52350d` | `8a857f2d-74f8-4795-9a8b-32f6d2336454` |
| **Revision ID** | `816a459d-3100-471e-b8ba-a013b94274a6` | `efb548e5-8c37-426b-b097-59ae3cbdab89` | `9aa42756-5387-43b7-b8a2-19e3d62e7964` |
| **Duration** | `177,734 ms` | `158,645 ms` | `179,367 ms` |
| **Gemini Requests / Retries** | `42` requests / `12` retries | `34` requests / `8` retries | `35` requests / `5` retries |
| **Input Tokens / Output Tokens** | `52,710` / `10,946` | `44,668` / `9,538` | `51,697` / `10,250` |
| **Total Tokens (`thinking: 0`)** | `63,656` | `54,206` | `61,947` |
| **Calculated Provider Cost** | `$0.043178` USD | `$0.0372454` USD | `$0.0411341` USD |
| **Credits Charged / Remaining** | `250` (`1000 -> 750`) | `250` (`1000 -> 750`, isolated acct) | `250` (`750 -> 500`) |
| **Completeness (`pages`/`sections`)** | `PASSED` (`5` pages, `27` sections, `0` warnings) | `PASSED` (`4` pages, `23` sections, `0` warnings) | `PASSED` (`5` pages, `27` sections, `0` warnings) |

---

## 3. Real Chrome Browser Verification (`design-quality-v2/`)

Source artifact: [browser-diagnostics.json](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/browser-diagnostics.json)  
All 21 screenshots rendered in real headless Chrome via Playwright against `http://localhost:3109` and visually inspected after final renderer/CSS edits:

| Site | Desktop Metrics (`1440px`) | Mobile Metrics (`390px`) | Nav Links Clicked & Verified | Console / Net Errors |
|---|---|---|---|---|
| **Restaurant** | `1440×3767` (`scrollHeight: 3767`, `0` overflow, `7` sections, `5` nav links, `navWrapped: false`) | `390×6076` (`scrollWidth: 390`, `0` overflow, `mobileToggleVisible: true`) | `Home` (7 sec), `Menu` (5 sec), `Services` (5 sec), `About` (5 sec), `Contact` (5 sec) | `0` / `0` |
| **Clinic** | `1440×3311` (`scrollHeight: 3311`, `0` overflow, `7` sections, `4` nav links, `navWrapped: false`) | `390×5727` (`scrollWidth: 390`, `0` overflow, `mobileToggleVisible: true`) | `Home` (7 sec), `About` (5 sec), `Services` (6 sec), `Contact` (5 sec) | `0` / `0` |
| **Ecommerce** | `1440×2652` (`scrollHeight: 2652`, `0` overflow, `6` sections, `5` nav links, `navWrapped: false`) | `390×4575` (`scrollWidth: 390`, `0` overflow, `mobileToggleVisible: true`) | `Home` (6 sec), `Products` (6 sec), `Services` (6 sec), `About` (5 sec), `Contact` (4 sec) | `0` / `0` |

### Screenshot File Inventory (21 / 21 Inspected Post-Edit)
- **Restaurant:** [desktop-full.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/restaurant/desktop-full.png), [desktop-top.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/restaurant/desktop-top.png), [desktop-middle.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/restaurant/desktop-middle.png), [desktop-footer.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/restaurant/desktop-footer.png), [mobile-full.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/restaurant/mobile-full.png), [mobile-top.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/restaurant/mobile-top.png), [mobile-middle.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/restaurant/mobile-middle.png)
- **Clinic:** [desktop-full.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/clinic/desktop-full.png), [desktop-top.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/clinic/desktop-top.png), [desktop-middle.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/clinic/desktop-middle.png), [desktop-footer.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/clinic/desktop-footer.png), [mobile-full.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/clinic/mobile-full.png), [mobile-top.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/clinic/mobile-top.png), [mobile-middle.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/clinic/mobile-middle.png)
- **Ecommerce:** [desktop-full.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/ecommerce/desktop-full.png), [desktop-top.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/ecommerce/desktop-top.png), [desktop-middle.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/ecommerce/desktop-middle.png), [desktop-footer.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/ecommerce/desktop-footer.png), [mobile-full.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/ecommerce/mobile-full.png), [mobile-top.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/ecommerce/mobile-top.png), [mobile-middle.png](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/design-quality-v2/ecommerce/mobile-middle.png)

---

## 4. Checks Still Blocked on Host Environment

- `npx supabase migration up --local` and `RUN_LOCAL_SUPABASE_TESTS=true npx vitest run tests/integration/supabase.local.spec.ts` remain **BLOCKED** because Docker Desktop Engine (`dockerDesktopLinuxEngine`) is not running on this machine.
