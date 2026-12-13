# Phase 4 Browser E2E Verification Results

**Final Browser Verification Verdict:** **PASS** (`12/12` passed, `0` failed)  
**Executed At:** `2026-12-13T14:24:01.978Z`
**Browser Engine:** Real Headless Google Chrome via Chrome DevTools Protocol (CDP, port `9229`, viewport `1440×1080`)  
**Application Under Test:** `http://localhost:3100` (`next dev -p 3100`) backed by live local Supabase Auth (`http://127.0.0.1:54321`), PostgreSQL + RLS, with `GEMINI_API_KEY` unset and `POST /api/generate*` intercepted cleanly at the CDP network boundary (`Fetch.enable`).

## Summary Counts
- **Total Scenarios Executed:** `12`
- **Passed:** `12`
- **Failed:** `0`
- **Screenshots Saved for Final Failures:** `0` (all prior failure screenshots cleared after root-cause fixes and re-run)

## Scenario Results

| ID | Scenario | Result | Duration | Verified Evidence |
|---|---|---|---|---|
| **T01** | Open onboarding for a new business — all customer-owned fields start empty | **PASS** | 40 ms | `#intake-business-name === ""`, `#intake-offer-description === ""`, `#intake-business-category === "Not sure / Recommend for me"`, zero `"Lakshmi"`, `"+44 121"`, `"contact@example.com"`, or `"Birmingham"` in rendered modal DOM |
| **T02** | Enter physical retail business and select catalogue-only operation | **PASS** | 79 ms | `"Heritage Brass Boutique"` classified as `catalogue`; `physical_storefront` and `catalogue_without_checkout` checked; `online_store_checkout` explicitly unchecked |
| **T03** | Select store visits and WhatsApp enquiries as conversion objectives | **PASS** | 78 ms | Primary `store_visit` (`Physical Store Visits & Directions`) + secondary `whatsapp` (`WhatsApp Conversations`) selected cleanly |
| **T04** | Navigate through all 6 steps including Step 6 (generation boundary mocked via CDP) | **PASS** | 165 ms | Traversed Steps 1–6 cleanly; CDP intercepted `POST /api/generate` and verified `profile.businessName === "Heritage Brass Boutique"` without omitted `phone` or `proofPoints`, consuming `0` Gemini calls and `0` credits |
| **T05** | Change category (`catalogue` -> `ecommerce` -> `mixed-other` -> `catalogue`) removes incompatible questions while keeping shared answers | **PASS** | 453 ms | Switching to `ecommerce` surfaced `#q-ecom_shipping_coverage` and removed `cat_*` fields; switching to `mixed-other` rendered `input[name="q-disambig_business_model"]` and `#q-disambig_offerings` without throwing; reverting to `catalogue` dropped `ecom_*` and restored `#q-cat_product_categories` while preserving `common_location_area === "Austin, TX"` |
| **T06** | Navigate backwards to Step 1 and forward again — entered values and answers stay intact | **PASS** | 97 ms | Backward traversal Step 4 -> Step 3 -> Step 2 -> Step 1 and forward return to Step 4 preserved business name, offerings, and `Austin, TX` |
| **T07** | Verify required-field validation and invalid contact details | **PASS** | 172 ms | Empty required fields blocked advancing to Step 5 with Step 4 error alert; invalid phone (`"12"`), invalid email (`"bad-email"`), and `javascript:alert(1)` URL rejected inline cleanly |
| **T08** | Verify missing phone, email, address, operating hours and proof points remain missing | **PASS** | 46 ms | Step 5 review explicitly listed `Phone Number`, `Contact Email`, `Operating Hours`, and `Customer-provided achievements or testimonials` under `Omitted Optional Details (Will Not Be Fabricated)` without misleading verification claims |
| **T09** | Review final `BusinessProfile` field mapping accurately on Step 5 | **PASS** | 2 ms | Step 5 review verified `"Heritage Brass Boutique"`, `"2 offering(s)"`, `"Austin, TX"`, `"physical_storefront, catalogue_without_checkout"`, and `"product_enquiries"` |
| **T10** | Save `BusinessProfile` to real Supabase project, reload browser, and verify clean hydration | **PASS** | 5412 ms | Created blank project `"Heritage Brass E2E"`, saved Step 5 profile via `PATCH /api/projects/[projectId]`, executed `Page.reload({ ignoreCache: true })`, reopened `Business Profile`, and verified Step 1–4 hydrated values |
| **T11** | Edit hydrated profile (change location only) and verify only intended field updates | **PASS** | 574 ms | Updated `common_location_area` to `"Denver, CO"` (`Austin, TX` -> `Denver, CO`), saved Step 5 profile, and confirmed offerings (`Brass Wall Sconces`) remained intact and omitted `common_contact_phone` stayed `""` |
| **T12** | Verify onboarding & profile saving consumed 0 credits and created 0 unnecessary revisions | **PASS** | 678 ms | Authenticated `GET /api/credits` returned `balance === 1000` (`"1,000 credits"` in UI header) and `GET /api/projects/[id]` returned `revisions.length === 0` with `project.businessProfile.location === "Denver, CO"` |

## Real Browser Defects Discovered & Fixed During E2E

Running real Chrome CDP browser interactions surfaced 4 UI/state defects that mocked unit tests had missed, all resolved at their root cause before the final passing `12/12` run:

1. **Stale `recommendedQuestionIds` on Archetype Override (`T05` prior failure):**
   - *Root cause:* In [`IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx), `handleArchetypeOverride()` spread `...inference` without refreshing `recommendedQuestionIds`, `candidatePages`, `requiredCapabilities`, `likelyGoal`, and `customerJourney` for the new archetype, leaving `ecom_*` questions absent when switching `catalogue -> ecommerce`.
   - *Fix:* Exported `getArchetypeRuleDefaults()` in [`rules.ts`](file:///e:/website-builder-2.0/src/engine/inference/rules.ts) and updated `handleArchetypeOverride()` to apply the target archetype's metadata cleanly.
2. **Step 3 Primary Objective Switch Retaining Previous Primary (`T10` prior failure):**
   - *Root cause:* `handleSelectPrimaryObjective()` placed `[obj, ...prev.filter(x => x !== obj)]`, demoting the old default primary (`store_visit`) into an active secondary objective and making `Physical Street Address` unexpectedly mandatory.
   - *Fix:* Replaced slot `0` cleanly (`[obj, ...prev.slice(1).filter(x => x !== obj)]`).
3. **Unintended `project.name` Mutation & Missing Toolbar Trigger on Draft-Less Projects (`T10` / `T11` prior failure):**
   - *Root cause:* Step 5 `handleSaveProfileOnly()` passed `name: builtProfile.businessName` to `PATCH /api/projects/[projectId]`, renaming `"Heritage Brass E2E"`, and `📋 Business Profile` was only rendered when `currentDoc` was non-null.
   - *Fix:* Removed `name` overwrite from profile-only saves in [`IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx) and moved `{activeProject && <button>📋 Business Profile</button>}` in [`page.tsx`](file:///e:/website-builder-2.0/src/app/page.tsx) so projects without website drafts can reopen/edit their onboarding profile cleanly.
4. **Stale Error Banner on Back Navigation:**
   - *Root cause:* Clicking `← Back` after a Step 4 validation error preserved the old `stepError` banner on Step 3/2.
   - *Fix:* Cleared `stepError` on every step back/next button click in [`IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx).
