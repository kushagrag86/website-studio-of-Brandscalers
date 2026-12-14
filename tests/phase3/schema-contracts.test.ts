import { describe, expect, it } from 'vitest';
import { Type, type Schema } from '@google/genai';
import { z } from 'zod';
import {
  buildEditProposalZodSchemaForSection,
  buildStage4SectionEnvelopeZodSchema,
  getEditProposalSchemaContract,
  getSectionSchemaContract,
  getStageSchemaContract,
} from '../../src/engine/generation/schema-contracts';
import {
  buildRepairPrompt,
  buildStage1Prompts,
  buildStage2Prompts,
  buildStage3Prompts,
  buildStage4SectionPrompts,
  runPhase3BuildGeneration,
} from '../../src/engine/generation/phase3-pipeline';
import {
  BusinessUnderstandingSchema,
  GenerationBriefSchema,
  GeneratedSectionOutputSchema,
  normalizeSitePlanSectionIds,
  ValidatedSitePlanSchema,
  validateGeneratedSection,
} from '../../src/engine/generation/schemas';
import { SitePlanSchema, type SitePlan } from '../../src/engine/schemas/site-plan';
import {
  SECTION_PROP_SCHEMAS,
  SectionTypeEnum,
  type SectionType,
} from '../../src/engine/schemas/website-document';
import { BusinessProfileSchema } from '../../src/engine/schemas/business-profile';
import type { GeminiStageRequest } from '../../src/engine/generation/retry-policy';
import { createDeterministicPhase3MockTransport } from './mock-transport';
import { LocalMemoryWorkspaceStore } from '../../src/lib/persistence/local-memory-store';
import { LocalMemoryGenerationAccountingStore } from '../../src/lib/persistence/generation-store';

function makeTestProfile() {
  return BusinessProfileSchema.parse({
    schemaVersion: '1.0',
    businessName: 'Cedar & Loom Bakery',
    businessCategory: 'Restaurant / Cafe / Food Business',
    inferredArchetype: 'restaurant-cafe',
    inferenceSource: 'user_confirmed',
    businessType: 'Neighborhood sourdough bakery & wood-fired cafe',
    operatingModels: ['physical_storefront'],
    conversionObjectives: ['store_visit', 'calls'],
    primaryGoal: 'calls',
    targetAudience: 'Local residents and morning coffee commuters',
    location: 'Portland, OR',
    servicesOrProducts: [
      {
        id: 'p1',
        name: 'Country Sourdough Loaf',
        description: '48-hour naturally leavened organic wheat loaf.',
        price: '$9',
        source: 'user',
      },
      {
        id: 'p2',
        name: 'Morning Espresso & Pastry Flight',
        description: 'Seasonal single-origin espresso paired with warm cardamom buns.',
        source: 'user',
      },
    ],
    differentiators: ['Stoneground Pacific Northwest grains'],
    preferredDesignDirection: 'editorial',
    requiredPages: ['home', 'about', 'services', 'contact'],
    contactMethod: 'phone',
    contact: {
      phone: '+15035550100',
      email: 'hello@cedarloom.example.test',
      address: '124 SE Division St, Portland, OR',
      hours: 'Wed-Sun 7:00 AM - 4:00 PM',
    },
    assets: [],
    businessDescription: 'Artisan bakery serving stoneground sourdough loaves and seasonal espresso.',
  });
}

function assertNoEmptyObjectSchemas(schema: Schema, path = 'root'): void {
  if (schema.type === Type.OBJECT) {
    const propKeys = Object.keys(schema.properties ?? {});
    expect(propKeys.length, `Object schema at ${path} must have non-empty properties`).toBeGreaterThan(0);
    for (const [k, child] of Object.entries(schema.properties ?? {})) {
      assertNoEmptyObjectSchemas(child, `${path}.${k}`);
    }
  }
  if (schema.type === Type.ARRAY && schema.items) {
    assertNoEmptyObjectSchemas(schema.items, `${path}[]`);
  }
  if (schema.anyOf) {
    schema.anyOf.forEach((opt, idx) => assertNoEmptyObjectSchemas(opt, `${path}.anyOf[${idx}]`));
  }
}

function getObjectShapeKeys(schema: z.ZodTypeAny): {
  allKeys: string[];
  requiredKeys: string[];
} {
  let cur: z.ZodTypeAny = schema;
  while (
    cur instanceof z.ZodEffects ||
    cur instanceof z.ZodOptional ||
    cur instanceof z.ZodNullable ||
    cur instanceof z.ZodDefault
  ) {
    cur = (cur._def as { schema?: z.ZodTypeAny; innerType?: z.ZodTypeAny }).schema ??
      (cur._def as { innerType: z.ZodTypeAny }).innerType;
  }
  if (!(cur instanceof z.ZodObject)) {
    throw new Error('Expected ZodObject');
  }
  const shape = cur.shape as Record<string, z.ZodTypeAny>;
  const allKeys = Object.keys(shape);
  const requiredKeys = allKeys.filter((k) => {
    const field = shape[k];
    return !(field instanceof z.ZodOptional) && !(field instanceof z.ZodDefault);
  });
  return { allKeys, requiredKeys };
}

describe('Phase 3 Gemini Schema Contracts & Strict Validation', () => {
  it('Stage 1, Stage 2, Stage 3, all 12 Section contracts, and Edit contracts stay synchronized with Zod schemas', () => {
    const s1 = getStageSchemaContract('stage1_understanding');
    const s2 = getStageSchemaContract('stage2_prompt_synthesis');
    const s3 = getStageSchemaContract('stage3_site_planning');

    for (const [contract, zodRoot] of [
      [s1, BusinessUnderstandingSchema],
      [s2, GenerationBriefSchema],
      [s3, ValidatedSitePlanSchema],
    ] as const) {
      assertNoEmptyObjectSchemas(contract.responseSchema, contract.stage);
      const { allKeys, requiredKeys } = getObjectShapeKeys(zodRoot);
      expect(Object.keys(contract.responseSchema.properties ?? {})).toEqual(allKeys);
      expect(contract.responseSchema.propertyOrdering).toEqual(allKeys);
      expect(contract.responseSchema.required ?? []).toEqual(requiredKeys);
      for (const key of allKeys) {
        expect(contract.contractText).toContain(`"${key}"`);
      }
    }

    for (const sectionType of SectionTypeEnum.options) {
      const stage4Contract = getSectionSchemaContract(sectionType, { sectionId: 'sec-1' });
      assertNoEmptyObjectSchemas(stage4Contract.responseSchema, `stage4:${sectionType}`);
      const envZod = buildStage4SectionEnvelopeZodSchema(sectionType);
      const envKeys = getObjectShapeKeys(envZod);
      expect(Object.keys(stage4Contract.responseSchema.properties ?? {})).toEqual(envKeys.allKeys);
      expect(stage4Contract.responseSchema.required).toEqual(envKeys.requiredKeys);

      const propZodKeys = getObjectShapeKeys(SECTION_PROP_SCHEMAS[sectionType]);
      const geminiProps = stage4Contract.responseSchema.properties?.props;
      expect(Object.keys(geminiProps?.properties ?? {})).toEqual(propZodKeys.allKeys);
      expect(geminiProps?.required ?? []).toEqual(propZodKeys.requiredKeys);
      for (const propKey of propZodKeys.allKeys) {
        expect(stage4Contract.contractText).toContain(`"${propKey}"`);
      }

      const editContract = getEditProposalSchemaContract(sectionType);
      assertNoEmptyObjectSchemas(editContract.responseSchema, `edit:${sectionType}`);
      const editZod = buildEditProposalZodSchemaForSection(sectionType);
      const editKeys = getObjectShapeKeys(editZod);
      expect(Object.keys(editContract.responseSchema.properties ?? {})).toEqual(editKeys.allKeys);
      expect(editContract.responseSchema.properties?.props?.required ?? []).toEqual([]);
    }
  });

  it('Prompt builders embed explicit JSON contracts alongside structured responseSchema', () => {
    const profile = makeTestProfile();
    const s1 = buildStage1Prompts(profile);
    expect(s1.system).toContain('operatingModel');
    expect(s1.system).toContain('verifiedFacts');
    expect(s1.responseSchema.type).toBe(Type.OBJECT);

    const understanding = BusinessUnderstandingSchema.parse({
      schemaVersion: '1.0',
      businessName: profile.businessName,
      category: 'Restaurant / Cafe / Food Business',
      operatingModel: 'brick_and_mortar',
      primaryGoal: 'calls',
      targetAudience: profile.targetAudience,
      coreOfferings: ['Country Sourdough Loaf'],
      verifiedFacts: {
        businessName: profile.businessName,
        category: 'Restaurant / Cafe / Food Business',
        phone: '+15035550100',
      },
      missingInformation: [],
      unsupportedGoalsOrIntegrations: [],
      designFamily: 'editorial',
      requiredPages: ['home', 'about', 'services', 'contact'],
      recommendedTone: 'Warm and authentic',
    });

    const s2 = buildStage2Prompts(profile, understanding);
    expect(s2.system).toContain('actionType');
    expect(s2.system).toContain('pageBriefs');
    expect(s2.responseSchema.properties?.visualDirection?.type).toBe(Type.OBJECT);

    const brief = GenerationBriefSchema.parse({
      schemaVersion: '1.0',
      businessSummary: 'Cedar & Loom Bakery offers naturally leavened sourdough in Portland.',
      positioningStatement: 'Pacific Northwest sourdough bakery crafted daily.',
      brandVoice: 'Warm and grounded',
      primaryCta: { label: 'Call Bakery', actionType: 'tel', target: '+15035550100' },
      visualDirection: {
        family: 'editorial',
        preset: 'Warm Hearth',
        layoutGuidance: 'Balanced editorial hierarchy',
      },
      pageBriefs: ['home', 'about', 'services', 'contact'].map((slug) => ({
        slug,
        title: slug,
        objective: `Present ${slug}`,
        keyPoints: ['Verified breads'],
        ctaGuidance: 'Call Bakery',
      })),
      antiFabricationDirectives: ['Never fabricate prices or phone numbers'],
    });

    const s3 = buildStage3Prompts(profile, understanding, brief);
    expect(s3.system).toContain('DO NOT plan gallery-grid unless verified customer assets');
    expect(s3.responseSchema.properties?.pages?.type).toBe(Type.ARRAY);

    const plan = normalizeSitePlanSectionIds(
      SitePlanSchema.parse({
        schemaVersion: '1.0',
        businessSummary: 'Cedar & Loom Bakery 4-page layout.',
        primaryGoal: 'calls',
        designFamily: 'editorial',
        preset: 'Warm Hearth',
        rationale: 'Clear customer path to location and menu',
        pages: ['home', 'about', 'services', 'contact'].map((slug) => ({
          slug,
          title: slug,
          purpose: `${slug} page`,
          primaryCta: { label: 'Call', actionType: 'tel', target: '+15035550100' },
          sections: [
            { id: `${slug}-header`, type: 'site-header', purpose: 'Top navigation' },
            { id: `${slug}-cta`, type: 'call-to-action', purpose: 'Call trigger' },
            { id: `${slug}-footer`, type: 'site-footer', purpose: 'Footer' },
          ],
        })),
        warnings: [],
      }) as SitePlan
    );

    const s4 = buildStage4SectionPrompts({
      profile,
      understanding,
      brief,
      plan,
      page: plan.pages[0],
      section: plan.pages[0].sections[0],
      navLinks: plan.pages.map((p) => ({ label: p.title, slug: p.slug })),
    });
    expect(s4.system).toContain('JSON OUTPUT CONTRACT (stage4:site-header)');
    expect(s4.responseSchema.properties?.type?.enum).toEqual(['site-header']);

    const repair = buildRepairPrompt({
      sectionId: plan.pages[0].sections[0].id,
      sectionType: 'site-header',
      rawFailedProps: { businessName: '' },
      validationErrors: ['businessName: too_small'],
      profile,
      navLinks: plan.pages.map((p) => ({ label: p.title, slug: p.slug })),
    });
    expect(repair.system).toContain('JSON OUTPUT CONTRACT (repair:site-header)');
    expect(repair.responseSchema.properties?.props?.required).toEqual(['businessName', 'navLinks']);
  });

  it('Accepts valid Gemini-shaped payloads for Stage 1, Stage 2, Stage 3, Stage 4 (all sections), and Repair', () => {
    const validS1 = BusinessUnderstandingSchema.parse({
      businessName: 'Cedar & Loom Bakery',
      category: 'Restaurant / Cafe / Food Business',
      operatingModel: 'brick_and_mortar',
      primaryGoal: 'calls',
      targetAudience: 'Local bakery customers',
      coreOfferings: ['Sourdough Loaves'],
      verifiedFacts: {
        businessName: 'Cedar & Loom Bakery',
        category: 'Restaurant / Cafe / Food Business',
      },
      designFamily: 'editorial',
      requiredPages: ['home', 'about', 'services', 'contact'],
      recommendedTone: 'Warm and practical',
    });
    expect(validS1.schemaVersion).toBe('1.0');
    expect(validS1.missingInformation).toEqual([]);

    const validS2 = GenerationBriefSchema.parse({
      businessSummary: 'Cedar & Loom Bakery crafts daily stoneground loaves in Portland.',
      positioningStatement: 'Trusted neighborhood bakery using local grain.',
      brandVoice: 'Welcoming and factual',
      primaryCta: { label: 'Contact Bakery', actionType: 'internal-link', target: 'contact' },
      secondaryCta: { label: 'Call', actionType: 'tel', target: '+15035550100' },
      visualDirection: {
        family: 'editorial',
        preset: 'Warm Editorial',
        layoutGuidance: 'Clear typography and structured cards.',
      },
      pageBriefs: ['home', 'about', 'services', 'contact'].map((slug) => ({
        slug,
        title: slug,
        objective: `Present ${slug}`,
        keyPoints: ['Verified breads'],
        ctaGuidance: 'Call or visit',
      })),
      antiFabricationDirectives: ['Do not fabricate customer testimonials'],
    });
    expect(validS2.secondaryCta?.actionType).toBe('tel');

    const sectionPayloads: Array<{ type: SectionType; props: Record<string, unknown> }> = [
      {
        type: 'site-header',
        props: {
          businessName: 'Cedar & Loom',
          navLinks: [{ label: 'Home', slug: 'home' }, { label: 'Contact', slug: 'contact' }],
          phone: '+15035550100',
        },
      },
      {
        type: 'hero-split',
        props: {
          title: 'Daily Wood-Fired Sourdough',
          lead: 'Naturally leavened organic wheat loaves baked each morning.',
          primaryCta: { label: 'Call Now', type: 'tel', target: '+15035550100', style: 'primary' },
        },
      },
      {
        type: 'hero-centered',
        props: {
          title: 'Crafted From Heritage Grains',
          lead: 'Warm hospitality and daily fermentation.',
          primaryCta: { label: 'View Menu', type: 'internal-link', target: 'services' },
          backgroundVariant: 'surface',
        },
      },
      {
        type: 'service-grid',
        props: {
          heading: 'Daily Offerings',
          columns: '3',
          services: [
            { id: 's1', title: 'Country Loaf', description: '48-hour sourdough bake.' },
          ],
        },
      },
      {
        type: 'feature-row',
        props: {
          title: 'Stoneground Oregon Wheat',
          description: 'Milled fresh every week from partner growers.',
          mediaPosition: 'left',
        },
      },
      {
        type: 'testimonial-list',
        props: {
          heading: 'Guest Notes',
          isDemoData: true,
          testimonials: [
            { id: 't1', quote: 'Crisp crust every time.', author: 'Regular Guest', rating: 5, verified: true },
          ],
        },
      },
      {
        type: 'faq-accordion',
        props: {
          heading: 'Questions',
          items: [
            { id: 'f1', question: 'When do loaves come out?', answer: 'Daily at 8:00 AM.' },
            { id: 'f2', question: 'Where do I park?', answer: 'Street parking along SE Division.' },
          ],
        },
      },
      {
        type: 'gallery-grid',
        props: {
          heading: 'Inside the Bakery',
          items: [
            { id: 'g1', title: 'Loaf', mediaUrl: '/demo/bakery-1.jpg', aspectRatio: '4/3' },
            { id: 'g2', title: 'Hearth', mediaAsset: { assetId: '11111111-1111-4111-8111-111111111111' } },
          ],
        },
      },
      {
        type: 'call-to-action',
        props: {
          title: 'Reserve a Morning Loaf',
          description: 'Call ahead for weekend whole-loaf holds.',
          primaryCta: { label: 'Contact', type: 'internal-link', target: 'contact' },
        },
      },
      {
        type: 'contact-form',
        props: {
          heading: 'Send an Enquiry',
          fields: [
            { name: 'full_name', label: 'Full Name', type: 'text', required: true },
            { name: 'email_address', label: 'Email', type: 'email', required: true },
          ],
          isDemoMode: true,
        },
      },
      {
        type: 'location-hours',
        props: {
          heading: 'Visit the Bakery',
          address: '124 SE Division St, Portland, OR',
          phone: '+15035550100',
          email: 'hello@cedarloom.example.test',
          schedule: [{ days: 'Wed-Sun', hours: '7:00 AM - 4:00 PM' }],
        },
      },
      {
        type: 'site-footer',
        props: {
          businessName: 'Cedar & Loom Bakery',
          copyrightYear: 2026,
          links: [{ label: 'Home', slug: 'home' }, { label: 'Contact', slug: 'contact' }],
        },
      },
    ];

    for (const item of sectionPayloads) {
      const env = GeneratedSectionOutputSchema.safeParse({
        sectionId: `sec-${item.type}`,
        type: item.type,
        props: item.props,
      });
      expect(env.success, `Envelope should pass for ${item.type}`).toBe(true);
      const res = validateGeneratedSection(`sec-${item.type}`, item.type, item.props);
      expect(res.valid, `Section validation should pass for ${item.type}`).toBe(true);
    }
  });

  it('Rejects missing required fields, unexpected strict keys, invalid enums, wrong types, and nulls', () => {
    // 1. Missing required fields in Stage 1
    expect(() =>
      BusinessUnderstandingSchema.parse({
        businessName: 'Acme',
        category: 'Retail',
      })
    ).toThrow();

    // 2. Unexpected strict key in Stage 1 and Stage 2
    expect(() =>
      BusinessUnderstandingSchema.parse({
        businessName: 'Acme',
        category: 'Retail',
        operatingModel: 'brick_and_mortar',
        primaryGoal: 'calls',
        targetAudience: 'Locals',
        coreOfferings: ['Goods'],
        verifiedFacts: { businessName: 'Acme', category: 'Retail', unknownExtra: true },
        designFamily: 'modern',
        requiredPages: ['home', 'about', 'services', 'contact'],
        recommendedTone: 'Clear',
      })
    ).toThrow();

    expect(() =>
      GenerationBriefSchema.parse({
        businessSummary: 'Acme summary with sufficient characters.',
        positioningStatement: 'Acme positioning with sufficient characters.',
        brandVoice: 'Clear voice',
        primaryCta: { label: 'Contact', actionType: 'internal-link', target: 'contact' },
        visualDirection: { family: 'modern', preset: 'Clean', layoutGuidance: 'Simple grid' },
        pageBriefs: ['home', 'about', 'services', 'contact'].map((slug) => ({
          slug,
          title: slug,
          objective: 'Obj',
          keyPoints: ['One'],
          ctaGuidance: 'Act',
        })),
        antiFabricationDirectives: ['No guessing'],
        unexpectedField: 'strip-me-not',
      })
    ).toThrow();

    // 3. Invalid enums and incorrect types in Stage 4 sections
    const badColumns = validateGeneratedSection('s1', 'service-grid', {
      heading: 'Services',
      columns: 3, // number instead of enum '3'
      services: [{ id: 'a', title: 'S', description: 'D' }],
    });
    expect(badColumns.valid).toBe(false);

    const badActionType = validateGeneratedSection('s2', 'hero-split', {
      title: 'Hello',
      lead: 'Lead copy',
      primaryCta: { label: 'Go', type: 'tel', target: 'not-a-phone' },
    });
    expect(badActionType.valid).toBe(false);

    // 4. Rejects unexpected keys via .strict() on Stage 4 envelope & props
    const badEnvelope = GeneratedSectionOutputSchema.safeParse({
      sectionId: 'h1',
      type: 'site-header',
      props: {},
      injectedTopKey: true,
    });
    expect(badEnvelope.success).toBe(false);

    const badSectionPropExtra = validateGeneratedSection('h1', 'site-header', {
      businessName: 'Acme',
      navLinks: [{ label: 'Home', slug: 'home' }],
      unexpectedProp: 'forbidden',
    });
    expect(badSectionPropExtra.valid).toBe(false);

    // 5. Rejects null for non-nullable optional field & enforces GalleryGrid media requirement
    const badNullPhone = validateGeneratedSection('h1', 'site-header', {
      businessName: 'Acme',
      navLinks: [{ label: 'Home', slug: 'home' }],
      phone: null,
    });
    expect(badNullPhone.valid).toBe(false);

    const badGalleryEmptyMedia = validateGeneratedSection('g1', 'gallery-grid', {
      heading: 'Gallery',
      items: [
        { id: '1', title: 'No Media' },
        { id: '2', title: 'Also No Media' },
      ],
    });
    expect(badGalleryEmptyMedia.valid).toBe(false);

    // 6. Strict Edit proposal validation rejects unknown keys and wrong props fields
    const editHeroZod = buildEditProposalZodSchemaForSection('hero-split');
    expect(
      editHeroZod.safeParse({
        props: { title: 'Updated Headline' },
        summary: 'Updated hero headline',
      }).success
    ).toBe(true);
    expect(
      editHeroZod.safeParse({
        props: { title: 'Updated Headline', inventedProp: true },
      }).success
    ).toBe(false);
  });

  it('runPhase3BuildGeneration forwards responseSchema to every stage including Repair on malformed Stage 4', async () => {
    const workspace = new LocalMemoryWorkspaceStore();
    const accounting = new LocalMemoryGenerationAccountingStore();
    const userId = '11111111-1111-4111-8111-111111111111';
    await workspace.provisionInitialCredits(userId);
    const project = await workspace.createProject({
      userId,
      name: 'Schema Contract Project',
      businessProfile: makeTestProfile(),
    });

    const recordedRequests: GeminiStageRequest[] = [];
    let failFirstHeader = true;

    const baseTransport = createDeterministicPhase3MockTransport({
      onExecute: async (req) => {
        recordedRequests.push(req);
        if (req.stage === 'stage4_section_generation' && failFirstHeader) {
          const parsed = JSON.parse(req.prompt) as { sectionType?: string; sectionId?: string };
          if (parsed.sectionType === 'site-header') {
            failFirstHeader = false;
            return {
              rawText: JSON.stringify({
                sectionId: parsed.sectionId,
                type: 'site-header',
                props: {
                  businessName: 'Cedar & Loom',
                  navLinks: [{ label: 'Home', slug: 'home' }],
                  unknownExtraKey: 'should-fail-strict',
                },
              }),
              httpStatus: 200,
              usageSource: 'provider_reported',
              usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 30, totalTokenCount: 130 },
            };
          }
        }
        return null;
      },
    });

    const result = await runPhase3BuildGeneration({
      userId,
      projectId: project.id,
      profile: makeTestProfile(),
      idempotencyKey: 'schema-contract-e2e-001',
      transport: baseTransport,
      workspaceRepo: workspace,
      accountingRepo: accounting,
    });

    expect(result.status).toBe('SUCCEEDED');
    expect(result.document.pages.length).toBeGreaterThanOrEqual(4);

    // Every single recorded request MUST include a structured responseSchema
    const stagesSeen = new Set(recordedRequests.map((r) => r.stage));
    expect(stagesSeen.has('stage1_understanding')).toBe(true);
    expect(stagesSeen.has('stage2_prompt_synthesis')).toBe(true);
    expect(stagesSeen.has('stage3_site_planning')).toBe(true);
    expect(stagesSeen.has('stage4_section_generation')).toBe(true);
    expect(stagesSeen.has('repair')).toBe(true);

    for (const req of recordedRequests) {
      expect(req.responseSchema, `Stage ${req.stage} missing responseSchema`).toBeDefined();
      expect(req.responseSchema?.type).toBe(Type.OBJECT);
    }
  });
});
