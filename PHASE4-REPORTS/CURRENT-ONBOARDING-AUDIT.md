# Current Onboarding Codebase Audit

## Inspected Modules
- `src/components/intake/IntakeModal.tsx`
- `src/engine/adaptive-questions/catalog.ts`
- `src/engine/inference/rules.ts`
- `src/engine/schemas/business-profile.ts`
- `src/engine/schemas/inference.ts`
- `src/engine/schemas/adaptive-question.ts`
- `src/app/page.tsx`
- `src/app/api/projects/[projectId]/route.ts`

## Confirmed Defects & Gaps

1. **P0 — Fabricated Customer Information Prefilled by Default:**
   - `IntakeModal.tsx` initialized `businessName = 'Lakshmi Dental Clinic'`, `category = 'Healthcare / Clinic / Medical'`, `offerDescription = 'Family dental checkups...'`.
   - `IntakeModal.tsx` seeded `answers` from `q.defaultValue`, while `catalog.ts` assigned fictional business defaults (`+44 121 496 0888`, `contact@example.com`, `Birmingham, UK`, `HCPC Registered Practitioners...`, `Over 5,000 successful client recoveries · 4.9★ average rating`).
   - `IntakeModal.tsx` substituted fabricated values at submission (`contact@example.com`, `+44 121 496 0888`, `'Central Location'`, `'Mon-Fri: 9am - 5pm'`, `['Verified client satisfaction', 'Licensed practitioner']`) whenever user inputs were empty.
2. **P0 — Broken Inference <-> Catalog Mapping (10 Dangling Question IDs):**
   - `rules.ts` recommended `common_primary_goal`, `edu_enrollment_goal`, `hosp_property_type`, `hosp_booking_channel`, `venue_capacity_type`, `venue_primary_events`, `np_mission_focus`, `np_contribution_channel`, `pb_primary_discipline`, and `pb_key_topics`, none of which existed in `catalog.ts`.
3. **P0 — Conflation of Category, Operating Model & Conversion Objective:**
   - `BusinessProfileSchema` lacked `operatingModels[]`, `conversionObjectives[]`, and `fieldProvenance`.
   - Onboarding had no operating-model step; `IntakeModal.tsx` overwrote missing answers with `inference.likelyGoal` without asking the owner explicitly.
4. **P1 — Silent Answer Dropping in Profile Mapping:**
   - `IntakeModal.tsx` mapped only a hardcoded subset of question IDs (`hc_*`, `rest_*`, `cat_*`, `agn_*`, `svc_*`, `edu_*`, `port_*`) and dropped `ecom_*`, `hosp_*`, `venue_*`, `np_*`, `pb_*`, `disambig_*`, WhatsApp, website URL, and social links.
5. **P1 — Missing Project Onboarding Profile Reload / Update Route:**
   - `/api/projects/[projectId]` exposed only `GET`, not `PATCH` for saving updated onboarding profiles cleanly onto `projects.business_profile_json`.
   - `src/app/page.tsx` did not pass `activeProject.businessProfile` into `IntakeModal`.
