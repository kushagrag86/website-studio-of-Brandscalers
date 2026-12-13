# Phase 4 — Business Onboarding Engine Implementation Plan

**Base Commit:** `f7ba105d09a92f97bfa687d88854070d3e6eac34` (`main`)

## Architecture Objectives
1. **Separate Category, Operating Model & Conversion Objectives:** Extend `BusinessProfileSchema` backwards-compatibly with `businessCategory`, `operatingModels[]`, `conversionObjectives[]`, `fieldProvenance`, and structured optional fields for all 14 business archetypes without breaking existing `BusinessProfile` callers.
2. **Zero Fabricated Onboarding Defaults:** Remove all hardcoded demo answers from `IntakeModal.tsx`, `catalog.ts`, and fallback mappers (`Lakshmi Dental Clinic`, `+44 121 496 0888`, `contact@example.com`, `Birmingham, UK`, fake hours/credentials/proof points). Use placeholders only; leave omitted optional fields `undefined` with explicit `'unknown'` / `'user_provided'` / `'user_confirmed'` provenance.
3. **Complete Deterministic Adaptive Question Engine:** Reconcile `rules.ts` and `catalog.ts` so every recommended question ID exists across all 14 archetypes (`healthcare`, `restaurant`, `catalogue`, `ecommerce`, `local-service`, `agency`, `portfolio`, `education`, `hospitality`, `event-venue`, `nonprofit`, `personal-brand`, `lead-gen`, `mixed-other`), filtered by BOTH archetype AND selected `operatingModels[]`, preserving compatible answers when switching categories/models.
4. **Dedicated Pure Profile Mapper (`src/engine/onboarding/profile-mapper.ts`):** Deterministically map Step 1–5 inputs + adaptive answers + social links + assets into a Zod-validated `BusinessProfile` with zero silent drops, zero fabricated fallbacks, and tracked `fieldProvenance`.
5. **6-Step Onboarding Wizard (`IntakeModal.tsx`):**
   - Step 1: Business basics (name, category, short description) — empty start for new projects, prefilled from saved `businessProfile` when editing an existing project
   - Step 2: Sales & operating model (multi-select adapted by category)
   - Step 3: Website conversion objectives (primary objective + multi-select secondary objectives)
   - Step 4: Adaptive questions (only relevant required/optional questions; category/model aware)
   - Step 5: Business profile review (transparent breakdown of Supplied vs Confirmed vs Missing information; editable inline; optional save draft profile via `PATCH /api/projects/[projectId]`)
   - Step 6: Continue to generation (`/api/generate` with Phase 3 idempotencyKey + fixed 250 / 0 credit disclosure)
6. **Persistence Without Schema Breaking Changes:** Reuse existing `projects.business_profile_json` + RLS + column-level `UPDATE` grant via `PATCH /api/projects/[projectId]` (no SQL migration required).
