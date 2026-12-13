import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  CONVERSION_OBJECTIVE_OPTIONS,
  getArchetypeRuleDefaults,
  getRecommendedObjectivesForArchetype,
  getRecommendedOperatingModelsForArchetype,
  inferBusinessProfile,
  OPERATING_MODEL_OPTIONS,
} from '../../src/engine/inference/rules';
import {
  getAdaptiveQuestionsForInference,
  getQuestionById,
  QUESTION_CATALOG,
  retainCompatibleAnswers,
} from '../../src/engine/adaptive-questions/catalog';
import {
  buildBusinessProfileFromOnboarding,
  hydrateWizardFromBusinessProfile,
  summarizeProfileCompleteness,
  validateOnboardingAnswers,
} from '../../src/engine/onboarding/profile-mapper';
import { ArchetypeEnum, type Archetype } from '../../src/engine/schemas/inference';
import { IntakeModal } from '../../src/components/intake/IntakeModal';
import {
  getSharedLocalMemoryAuthStore,
  LOCAL_SESSION_COOKIE_NAME,
  setTestAuthVerifier,
} from '../../src/lib/auth';
import {
  getSharedLocalMemoryWorkspaceStore,
  setTestWorkspaceRepository,
} from '../../src/lib/persistence';
import {
  getSharedLocalRateLimitStore,
  setTestRateLimitStore,
} from '../../src/lib/rate-limit';
import {
  getSharedLocalMemoryGenerationAccountingStore,
  setTestGenerationAccountingRepository,
} from '../../src/lib/persistence/generation-store';
import { setTestGeminiStageTransport } from '../../src/engine/generation/retry-policy';
import { createDeterministicPhase3MockTransport } from '../phase3/mock-transport';
import { GET as getProjectRoute, PATCH as patchProjectRoute } from '../../src/app/api/projects/[projectId]/route';
import { POST as createProjectRoute } from '../../src/app/api/projects/route';
import { POST as generateRoute } from '../../src/app/api/generate/route';

function patchJsonReq(url: string, body: unknown, cookie?: string) {
  return new NextRequest(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

function postJsonReq(url: string, body: unknown, cookie?: string) {
  return new NextRequest(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe('Phase 4: Business Onboarding Engine — Classification & Operating Model Separation', () => {
  const archetypeScenarios: Array<{
    expected: Archetype;
    businessName: string;
    category: string;
    offerDescription: string;
  }> = [
    {
      expected: 'healthcare',
      businessName: 'Harborview Physiotherapy Clinic',
      category: 'Healthcare Clinic & Medical Practice',
      offerDescription: 'Sports physiotherapy, post-surgery rehab, and orthopedic consultation appointments.',
    },
    {
      expected: 'restaurant',
      businessName: 'Olive & Hearth Bistro',
      category: 'Restaurant, Cafe & Food Business',
      offerDescription: 'Wood-fired sourdough pizzas, seasonal pastas, dine-in tables, and takeaway orders.',
    },
    {
      expected: 'catalogue',
      businessName: 'Northwood Home Lighting',
      category: 'Physical Retail Store / Boutique',
      offerDescription: 'Showroom boutique displaying pendant lamps and brass fixtures for in-store browsing.',
    },
    {
      expected: 'ecommerce',
      businessName: 'ThreadCraft Activewear',
      category: 'Ecommerce / Online Store',
      offerDescription: 'Direct-to-consumer running apparel with online shopping cart, online checkout, and nationwide shipping.',
    },
    {
      expected: 'local-service',
      businessName: 'ClearFlow Plumbing & Heating',
      category: 'Local Service / Home Trades',
      offerDescription: '24/7 emergency plumbing repair, boiler servicing, and residential pipe installation.',
    },
    {
      expected: 'agency',
      businessName: 'Mercer Strategy Partners',
      category: 'Digital Agency / B2B Consulting',
      offerDescription: 'B2B growth consulting, SaaS positioning retainers, and enterprise conversion audits.',
    },
    {
      expected: 'portfolio',
      businessName: 'Nadia Patel Architecture & Visuals',
      category: 'Creative Portfolio / Photography Studio',
      offerDescription: 'Architectural photography commissions, editorial shoots, and residential interior lookbooks.',
    },
    {
      expected: 'education',
      businessName: 'BrightMinds Coding Academy',
      category: 'Education / Academy / Coaching Center',
      offerDescription: 'Weekend STEM robotics courses, teen Python coding workshops, and tutor-led test prep.',
    },
    {
      expected: 'hospitality',
      businessName: 'Cedar Ridge Boutique Lodge',
      category: 'Hospitality / Hotel / Stay',
      offerDescription: 'Mountain cabins, weekend guest suites, and seasonal stay packages with breakfast.',
    },
    {
      expected: 'event-venue',
      businessName: 'Glasshouse Conservatory Events',
      category: 'Event Venue / Wedding Space',
      offerDescription: 'Private garden wedding receptions, corporate offsites, and banquet hall bookings.',
    },
    {
      expected: 'nonprofit',
      businessName: 'Riverbend Youth Shelter Foundation',
      category: 'Nonprofit / Community Foundation',
      offerDescription: 'Community food pantry, housing support grants, and local volunteer outreach programs.',
    },
    {
      expected: 'personal-brand',
      businessName: 'Devon Brooks Leadership',
      category: 'Personal Brand / Author / Speaker',
      offerDescription: 'Executive keynote speaking, bestselling leadership book, and C-suite advisory podcasts.',
    },
    {
      expected: 'lead-gen',
      businessName: 'Alder & Associates Tax Law',
      category: 'Professional Advisory / Legal / Accounting',
      offerDescription: 'Small-business corporate tax filing, CPA audits, and employment contract legal counsel.',
    },
    {
      expected: 'mixed-other',
      businessName: 'Summit Community Collective',
      category: 'Other / Mixed Business',
      offerDescription: 'Neighborhood shared maker hub combining coworking desks and weekend craft workshops.',
    },
  ];

  it('classifies all 14 supported archetypes accurately', () => {
    const covered = new Set<Archetype>();
    for (const scenario of archetypeScenarios) {
      const inference = inferBusinessProfile({
        businessName: scenario.businessName,
        category: scenario.category,
        offerDescription: scenario.offerDescription,
      });
      expect(inference.primaryArchetype).toBe(scenario.expected);
      covered.add(inference.primaryArchetype);
    }
    expect(covered.size).toBe(ArchetypeEnum.options.length);
  });

  it('keeps physical retail catalogue distinct from ecommerce online checkout', () => {
    const boutique = inferBusinessProfile({
      businessName: 'Heritage Rug Gallery',
      category: 'Physical Retail Store / Boutique',
      offerDescription: 'Hand-knotted wool rugs available to inspect in our showroom and reserve via enquiry.',
    });
    expect(boutique.primaryArchetype).toBe('catalogue');
    expect(boutique.primaryArchetype).not.toBe('ecommerce');

    const models = getRecommendedOperatingModelsForArchetype(boutique.primaryArchetype);
    expect(models).toContain('physical_storefront');
    expect(models).toContain('catalogue_without_checkout');
    expect(models).not.toContain('online_store_checkout');
  });

  it('surfaces tailored non-empty operating model and conversion objective options', () => {
    expect(OPERATING_MODEL_OPTIONS.length).toBeGreaterThanOrEqual(10);
    expect(CONVERSION_OBJECTIVE_OPTIONS.length).toBeGreaterThanOrEqual(10);

    for (const arch of ArchetypeEnum.options) {
      const models = getRecommendedOperatingModelsForArchetype(arch);
      const objectives = getRecommendedObjectivesForArchetype(arch, models);
      expect(models.length).toBeGreaterThan(0);
      expect(objectives.length).toBeGreaterThan(0);
    }
  });
});

describe('Phase 4: Question Catalog Integrity & Zero Fabricated Defaults', () => {
  it('contains zero duplicate IDs and resolves every recommendedQuestionId across all archetypes', () => {
    const ids = new Set<string>();
    for (const q of QUESTION_CATALOG) {
      expect(ids.has(q.id)).toBe(false);
      ids.add(q.id);
    }

    for (const arch of ArchetypeEnum.options) {
      const inference = inferBusinessProfile({
        businessName: `Sample ${arch}`,
        category: arch,
        offerDescription: `Specialized ${arch} services for local clients`,
      });
      for (const qid of inference.recommendedQuestionIds) {
        expect(getQuestionById(qid)).toBeDefined();
      }
      const questions = getAdaptiveQuestionsForInference(inference, {
        operatingModels: getRecommendedOperatingModelsForArchetype(arch),
      });
      expect(questions.length).toBeGreaterThan(0);
    }
  });

  it('contains ZERO hardcoded sample defaults like Lakshmi Dental Clinic, Birmingham, +44 121, or example.com', () => {
    const forbiddenRegex = /lakshmi|birmingham|\+44\s*121|contact@example\.com|mon-fri:\s*9am/i;

    for (const q of QUESTION_CATALOG) {
      if (q.id !== 'common_style_direction') {
        expect(q.defaultValue).toBeUndefined();
      }
      if (q.defaultValue !== undefined) {
        expect(String(q.defaultValue)).not.toMatch(forbiddenRegex);
      }
    }

    // Verify rendered empty IntakeModal markup never prefills fake defaults
    const emptyMarkup = renderToStaticMarkup(
      React.createElement(IntakeModal, {
        isOpen: true,
        projectId: null,
        onClose: () => {},
        onGenerated: () => {},
      })
    );
    expect(emptyMarkup).not.toMatch(forbiddenRegex);
    expect(emptyMarkup).toContain('Business Onboarding');

    const closedMarkup = renderToStaticMarkup(
      React.createElement(IntakeModal, {
        isOpen: false,
        projectId: null,
        onClose: () => {},
        onGenerated: () => {},
      })
    );
    expect(closedMarkup).toBe('');
  });

  it('filters irrelevant ecommerce questions from clinics and preserves shared answers on archetype switch', () => {
    const clinicInf = inferBusinessProfile({
      businessName: 'Sunrise Dental',
      category: 'Healthcare Clinic & Medical Practice',
      offerDescription: 'Dental hygiene and family checkups.',
    });
    const clinicQs = getAdaptiveQuestionsForInference(clinicInf, {
      operatingModels: ['appointment_based', 'direct_phone'],
    });
    expect(clinicQs.some((q) => q.id.startsWith('ecom_'))).toBe(false);
    expect(clinicQs.some((q) => q.id === 'hc_treatments')).toBe(true);

    const catalogueInf = inferBusinessProfile({
      businessName: 'Sunrise Showroom',
      category: 'Physical Retail Store / Boutique',
      offerDescription: 'Showroom ceramic wares.',
    });
    const catalogueQs = getAdaptiveQuestionsForInference(catalogueInf, {
      operatingModels: ['physical_storefront', 'whatsapp_ordering'],
    });

    const retained = retainCompatibleAnswers(
      {
        common_location_area: 'Austin, TX',
        common_whatsapp: '+1 512 555 0199',
        hc_treatments: 'Should not stay in catalogue mode',
      },
      catalogueQs
    );
    expect(retained.common_location_area).toBe('Austin, TX');
    expect(retained.common_whatsapp).toBe('+1 512 555 0199');
    expect(retained.hc_treatments).toBeUndefined();

    // Switching archetype from catalogue -> ecommerce via getArchetypeRuleDefaults swaps cat_* for ecom_*
    const ecomDefaults = getArchetypeRuleDefaults('ecommerce');
    const ecomQs = getAdaptiveQuestionsForInference(
      {
        ...catalogueInf,
        primaryArchetype: 'ecommerce',
        recommendedQuestionIds: ecomDefaults.recommendedQuestionIds,
      },
      { operatingModels: ['online_store_checkout'] }
    );
    expect(ecomQs.some((q) => q.id === 'ecom_shipping_coverage')).toBe(true);
    expect(ecomQs.some((q) => q.id.startsWith('cat_'))).toBe(false);
  });

  it('validates contact phone, email, WhatsApp, and URL fields cleanly without blocking blank optional fields', () => {
    const inf = inferBusinessProfile({
      businessName: 'Craft Bakery',
      category: 'Restaurant, Cafe & Food Business',
      offerDescription: 'Artisan breads and pastries',
    });
    const questions = getAdaptiveQuestionsForInference(inf, {
      operatingModels: ['physical_storefront'],
    });

    // All optional fields left blank when required cuisine, menu, and reservation channel are provided -> valid
    const validBlankOptional = validateOnboardingAnswers({
      answers: {
        rest_cuisine: 'Artisan Bakery & Sourdough',
        rest_menu_highlights: 'Sourdough Boule\nAlmond Croissant',
        rest_reservation_channel: 'store_visit',
      },
      questions,
      requireRequiredQuestions: true,
    });
    expect(validBlankOptional.fieldErrors).toEqual({});
    expect(validBlankOptional.valid).toBe(true);

    // Invalid phone, email, URL rejected
    const invalidInputs = validateOnboardingAnswers({
      answers: {
        rest_cuisine: 'Artisan Bakery & Sourdough',
        rest_menu_highlights: 'Sourdough Boule',
        rest_reservation_channel: 'store_visit',
        common_contact_phone: '12',
        common_contact_email: 'not-an-email',
        common_website_url: 'javascript:alert(1)',
      },
      questions,
      requireRequiredQuestions: true,
    });
    expect(invalidInputs.valid).toBe(false);
    expect(invalidInputs.fieldErrors.common_contact_phone).toBeDefined();
    expect(invalidInputs.fieldErrors.common_contact_email).toBeDefined();
    expect(invalidInputs.fieldErrors.common_website_url).toBeDefined();
  });
});

describe('Phase 4: Profile Mapping, Provenance, Hydration & Persistence Security', () => {
  let cookieA: string;
  let cookieB: string;

  beforeEach(async () => {
    const authStore = getSharedLocalMemoryAuthStore();
    const repo = getSharedLocalMemoryWorkspaceStore();
    const rlStore = getSharedLocalRateLimitStore();
    const genStore = getSharedLocalMemoryGenerationAccountingStore();

    authStore.clear();
    repo.clear();
    rlStore.clear();
    genStore.clear();
    setTestAuthVerifier(null);
    setTestWorkspaceRepository(null);
    setTestGenerationAccountingRepository(null);
    setTestRateLimitStore(null);
    setTestGeminiStageTransport(createDeterministicPhase3MockTransport());
    vi.restoreAllMocks();

    const a = await authStore.signup('owner-a@example.com', 'PasswordA123!', {
      autoConfirmForTest: true,
    });
    const b = await authStore.signup('owner-b@example.com', 'PasswordB123!', {
      autoConfirmForTest: true,
    });
    cookieA = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(a.userId))}`;
    cookieB = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(b.userId))}`;
  });

  afterEach(() => {
    setTestAuthVerifier(null);
    setTestWorkspaceRepository(null);
    setTestGenerationAccountingRepository(null);
    setTestRateLimitStore(null);
    setTestGeminiStageTransport(null);
    vi.restoreAllMocks();
  });

  it('builds BusinessProfile cleanly and round-trips hydration for all 14 archetypes without invented fields', () => {
    for (const arch of ArchetypeEnum.options) {
      const inference = inferBusinessProfile({
        businessName: `Real ${arch} Business`,
        category: arch,
        offerDescription: `Authentic ${arch} services provided locally`,
      });
      const models = getRecommendedOperatingModelsForArchetype(arch).slice(0, 2);
      const objectives = getRecommendedObjectivesForArchetype(arch, models).slice(0, 1);

      const profile = buildBusinessProfileFromOnboarding({
        businessName: `Real ${arch} Business`,
        businessCategory: arch,
        offerDescription: `Authentic ${arch} services provided locally`,
        inference,
        operatingModels: models,
        conversionObjectives: objectives,
        answers: {},
        selectedPages: ['home', 'about', 'contact'],
      });

      expect(profile.inferredArchetype).toBe(inference.primaryArchetype);
      expect(profile.operatingModels).toEqual(models);
      expect(profile.conversionObjectives).toEqual(objectives);
      expect(profile.contact?.phone).toBeUndefined();
      expect(profile.contact?.email).toBeUndefined();
      expect(profile.proofPoints).toBeUndefined();

      const rehydrated = hydrateWizardFromBusinessProfile(profile);
      expect(rehydrated.businessName).toBe(`Real ${arch} Business`);
      expect(rehydrated.operatingModels).toEqual(models);
      expect(rehydrated.conversionObjectives).toEqual(objectives);
    }
  });

  it('builds BusinessProfile without fabricating missing contact details or proof points, and hydrates back accurately', () => {
    const inference = inferBusinessProfile({
      businessName: 'Studio Nord Pottery',
      category: 'Physical Retail Store / Boutique',
      offerDescription: 'Wheel-thrown stoneware tableware and custom dinner sets.',
    });

    const profile = buildBusinessProfileFromOnboarding({
      businessName: 'Studio Nord Pottery',
      businessCategory: 'Physical Retail Store / Boutique',
      offerDescription: 'Wheel-thrown stoneware tableware and custom dinner sets.',
      inference,
      operatingModels: ['physical_storefront', 'catalogue_without_checkout'],
      conversionObjectives: ['store_visit', 'product_enquiries'],
      answers: {
        cat_product_categories: 'Stoneware Bowls\nTea Sets',
        common_location_area: 'Portland, OR',
      },
      selectedPages: ['home', 'catalogue', 'contact'],
      designDirection: 'editorial',
    });

    // Omitted details stay strictly undefined & provenance stays unknown
    expect(profile.contact?.phone).toBeUndefined();
    expect(profile.contact?.email).toBeUndefined();
    expect(profile.contact?.hours).toBeUndefined();
    expect(profile.proofPoints).toBeUndefined();
    expect(profile.fieldProvenance?.['contact.phone']).toBe('unknown');
    expect(profile.fieldProvenance?.['contact.hours']).toBe('unknown');
    expect(profile.fieldProvenance?.location).toBe('user_provided');
    expect(profile.operatingModels).toEqual(['physical_storefront', 'catalogue_without_checkout']);
    expect(profile.conversionObjectives).toEqual(['store_visit', 'product_enquiries']);

    const summary = summarizeProfileCompleteness(profile);
    expect(summary.missingOptionalFields.some((f) => f.key === 'contact.phone')).toBe(true);
    expect(summary.missingOptionalFields.some((f) => f.key === 'proofPoints')).toBe(true);

    const hydrated = hydrateWizardFromBusinessProfile(profile);
    expect(hydrated.businessName).toBe('Studio Nord Pottery');
    expect(hydrated.answers.common_location_area).toBe('Portland, OR');
    expect(hydrated.answers.cat_product_categories).toBe('Stoneware Bowls\nTea Sets');
    expect(hydrated.answers.common_contact_phone).toBeUndefined();

    // Hydrated IntakeModal markup reflects saved business name without invented defaults
    const hydratedMarkup = renderToStaticMarkup(
      React.createElement(IntakeModal, {
        isOpen: true,
        projectId: '00000000-0000-4000-8000-000000000001',
        initialProfile: profile,
        onClose: () => {},
        onGenerated: () => {},
      })
    );
    expect(hydratedMarkup).toContain('Studio Nord Pottery');
    expect(hydratedMarkup).not.toMatch(/lakshmi|birmingham|\+44\s*121/i);
  });

  it('provides safe getArchetypeRuleDefaults for all 14 archetypes including mixed-other and handles switching cleanly', () => {
    for (const arch of ArchetypeEnum.options) {
      const defaults = getArchetypeRuleDefaults(arch);
      expect(defaults.likelyGoal).toBeTruthy();
      expect(defaults.customerJourney.length).toBeGreaterThan(5);
      expect(defaults.candidatePages).toContain('home');
      expect(defaults.recommendedQuestionIds.length).toBeGreaterThan(0);
      for (const qid of defaults.recommendedQuestionIds) {
        expect(getQuestionById(qid)).toBeDefined();
      }
    }

    // Switching from another archetype to mixed-other in onboarding preserves compatible questions without throwing
    const baseInf = inferBusinessProfile({
      businessName: 'Studio Nord Pottery',
      category: 'Physical Retail Store / Boutique',
      offerDescription: 'Wheel-thrown stoneware tableware.',
    });
    const mixedDefaults = getArchetypeRuleDefaults('mixed-other');
    const mixedInf = {
      ...baseInf,
      primaryArchetype: 'mixed-other' as const,
      recommendedQuestionIds: mixedDefaults.recommendedQuestionIds,
      likelyGoal: mixedDefaults.likelyGoal,
      customerJourney: mixedDefaults.customerJourney,
    };
    const mixedQuestions = getAdaptiveQuestionsForInference(mixedInf, {
      operatingModels: getRecommendedOperatingModelsForArchetype('mixed-other'),
    });
    expect(mixedQuestions.some((q) => q.id === 'disambig_business_model')).toBe(true);
    expect(mixedQuestions.some((q) => q.id === 'disambig_offerings')).toBe(true);
  });

  it('tracks rules-inferred archetype as unknown provenance while preserving user_confirmed, user_provided, and neutral proof labels', () => {
    const rulesInf = inferBusinessProfile({
      businessName: 'Oak & Elm Bakery',
      category: 'Not sure / Recommend for me',
      offerDescription: 'Artisan sourdough bread and morning pastries.',
    });
    expect(rulesInf.source).toBe('rules');

    const rulesProfile = buildBusinessProfileFromOnboarding({
      businessName: 'Oak & Elm Bakery',
      businessCategory: 'Not sure / Recommend for me',
      offerDescription: 'Artisan sourdough bread and morning pastries.',
      inference: rulesInf,
      operatingModels: ['physical_storefront'],
      conversionObjectives: ['store_visit'],
      answers: {
        rest_cuisine: 'Artisan Sourdough Bakery',
        rest_menu_highlights: 'Country Loaf',
        common_proof_points: 'Family-run since 2019',
      },
      selectedPages: ['home', 'contact'],
    });

    // Rules-inferred archetype must NOT be marked user_provided or verified_import or ai_draft
    expect(rulesProfile.fieldProvenance?.inferredArchetype).toBe('unknown');
    expect(rulesProfile.inferenceSource).toBe('rules');
    // Actual customer inputs remain user_provided
    expect(rulesProfile.fieldProvenance?.businessName).toBe('user_provided');
    expect(rulesProfile.fieldProvenance?.servicesOrProducts).toBe('user_provided');
    expect(rulesProfile.fieldProvenance?.proofPoints).toBe('user_provided');
    // Omitted contact remains unknown
    expect(rulesProfile.fieldProvenance?.['contact.phone']).toBe('unknown');

    // Proof points summary uses neutral customer-provided label (not 'Verified Milestones')
    const rulesSummary = summarizeProfileCompleteness(rulesProfile);
    const proofItem = rulesSummary.suppliedFields.find((f) => f.key === 'proofPoints');
    expect(proofItem?.label).toBe('Business-provided proof points');
    expect(proofItem?.label).not.toMatch(/verified/i);
    expect(proofItem?.provenance).toBe('user_provided');

    // Hydration preserves rules provenance rather than silently promoting to user_confirmed
    const rehydratedRules = hydrateWizardFromBusinessProfile(rulesProfile);
    expect(rehydratedRules.inference.source).toBe('rules');

    // User-confirmed archetype marks user_confirmed & missing proof points use neutral label
    const confirmedProfile = buildBusinessProfileFromOnboarding({
      businessName: 'Oak & Elm Bakery',
      businessCategory: 'Restaurant, Cafe & Food Business',
      offerDescription: 'Artisan sourdough bread and morning pastries.',
      inference: { ...rulesInf, source: 'user_confirmed' },
      operatingModels: ['physical_storefront'],
      conversionObjectives: ['store_visit'],
      answers: {
        rest_cuisine: 'Artisan Sourdough Bakery',
        rest_menu_highlights: 'Country Loaf',
      },
      selectedPages: ['home', 'contact'],
    });
    expect(confirmedProfile.fieldProvenance?.inferredArchetype).toBe('user_confirmed');
    expect(confirmedProfile.inferenceSource).toBe('user_confirmed');
    expect(confirmedProfile.proofPoints).toBeUndefined();
    expect(confirmedProfile.fieldProvenance?.proofPoints).toBe('unknown');

    const missingProofSummary = summarizeProfileCompleteness(confirmedProfile);
    const missingProof = missingProofSummary.missingOptionalFields.find((f) => f.key === 'proofPoints');
    expect(missingProof?.label).toBe('Customer-provided achievements or testimonials');
    expect(missingProof?.label).not.toMatch(/verified/i);

    const rehydratedConfirmed = hydrateWizardFromBusinessProfile(confirmedProfile);
    expect(rehydratedConfirmed.inference.source).toBe('user_confirmed');
  });

  it('persists and reloads BusinessProfile via PATCH/GET /api/projects/[projectId] with strict auth, tenant isolation, and 0 credits', async () => {
    const inference = inferBusinessProfile({
      businessName: 'Willow & Pine Landscaping',
      category: 'Local Service / Home Trades',
      offerDescription: 'Residential garden design and irrigation maintenance.',
    });
    const profile = buildBusinessProfileFromOnboarding({
      businessName: 'Willow & Pine Landscaping',
      businessCategory: 'Local Service / Home Trades',
      offerDescription: 'Residential garden design and irrigation maintenance.',
      inference,
      operatingModels: ['service_area', 'direct_phone'],
      conversionObjectives: ['calls'],
      answers: {
        svc_primary_services: 'Native Garden Design\nDrip Irrigation Setup',
        common_contact_phone: '+1 503 555 0142',
        common_location_area: 'Eugene, OR',
      },
      selectedPages: ['home', 'services', 'contact'],
    });

    // Unauthenticated rejected
    const unauthRes = await patchProjectRoute(
      patchJsonReq('http://localhost:3000/api/projects/00000000-0000-4000-8000-000000000001', {
        businessProfile: profile,
      }),
      { params: Promise.resolve({ projectId: '00000000-0000-4000-8000-000000000001' }) }
    );
    expect(unauthRes.status).toBe(401);

    // Owner A creates project
    const createRes = await createProjectRoute(
      postJsonReq(
        'http://localhost:3000/api/projects',
        { name: 'Willow & Pine Landscaping' },
        cookieA
      )
    );
    expect(createRes.status).toBe(201);
    const createdJson = await createRes.json();
    const projectId = createdJson.project.id as string;

    // User B blocked with non-disclosing 404
    const crossTenantPatch = await patchProjectRoute(
      patchJsonReq(
        `http://localhost:3000/api/projects/${projectId}`,
        { businessProfile: profile },
        cookieB
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(crossTenantPatch.status).toBe(404);

    // Owner A saves businessProfile via PATCH (0 credits charged)
    const patchRes = await patchProjectRoute(
      patchJsonReq(
        `http://localhost:3000/api/projects/${projectId}`,
        { businessProfile: profile },
        cookieA
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(patchRes.status).toBe(200);
    const patchJson = await patchRes.json();
    expect(patchJson.project.businessProfile.businessName).toBe('Willow & Pine Landscaping');

    // Reloading via GET returns identical saved businessProfile
    const getRes = await getProjectRoute(
      new NextRequest(`http://localhost:3000/api/projects/${projectId}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ projectId }) }
    );
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.project.businessProfile.contact.phone).toBe('+1 503 555 0142');
    expect(getJson.revisions).toHaveLength(0);

    // Malformed validation (invalid email) -> 400
    const badPatch = await patchProjectRoute(
      patchJsonReq(
        `http://localhost:3000/api/projects/${projectId}`,
        {
          businessProfile: {
            ...profile,
            contact: { email: 'not-an-email' },
          },
        },
        cookieA
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(badPatch.status).toBe(400);

    // Oversized > 64KB body -> 413
    const hugeProfile = {
      ...profile,
      additionalNotes: 'x'.repeat(70 * 1024),
    };
    const hugeRes = await patchProjectRoute(
      patchJsonReq(
        `http://localhost:3000/api/projects/${projectId}`,
        { businessProfile: hugeProfile },
        cookieA
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(hugeRes.status).toBe(413);

    // Verify 0 credits charged during onboarding save, and Phase 3 static fallback still costs 0
    const fallbackBuildRes = await generateRoute(
      postJsonReq(
        'http://localhost:3000/api/generate',
        {
          profile,
          projectId,
          idempotencyKey: 'phase4-static-build-001',
          mode: 'static_fallback',
          allowStaticFallback: true,
        },
        cookieA
      )
    );
    expect(fallbackBuildRes.status).toBe(200);
    const fallbackJson = await fallbackBuildRes.json();
    expect(fallbackJson.creditsCharged).toBe(0);
    expect(fallbackJson.balance).toBe(1000);
  });
});
