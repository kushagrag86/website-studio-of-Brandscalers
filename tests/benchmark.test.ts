import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { BusinessProfileSchema } from '../src/engine/schemas/business-profile';
import { SitePlanSchema } from '../src/engine/schemas/site-plan';
import {
  SECTION_PROP_SCHEMAS,
  SectionSchema,
  WebsiteDocumentSchema,
} from '../src/engine/schemas/website-document';
import {
  BENCHMARK_BUSINESS_SCENARIOS,
  BENCHMARK_EDIT_SCENARIOS,
  BENCHMARK_REPAIR_SCENARIOS,
  CLINIC_WEBSITE_FIXTURE,
} from '../benchmark/datasets';
import {
  calculateCallCostUsd,
  classifyProviderError,
  computeBackoffWithJitterMs,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_RETRY_POLICY,
  extractProviderUsageTelemetry,
  GeminiBenchmarkClient,
  parseProviderRateLimitAndQuota,
  resolveThinkingLevel,
  VERIFIED_MODEL_CATALOG,
} from '../benchmark/models';
import {
  evaluateStage1Understanding,
  evaluateStage3SitePlan,
  evaluateStage5FullWebsite,
  evaluateStage6SectionEdit,
  evaluateStage7ErrorRepair,
} from '../benchmark/evaluators';
import { validateStage4SectionPropsOutput } from '../benchmark/schemas';
import {
  buildHybridCandidatesFromStandalone,
  computeAutomatedScoreBreakdown,
  computeFinalCombinedScore,
  exportBlindReviewPacket,
  mergeHumanScoresWithAutomated,
  normalizeHumanRubricScore,
  summarizeArmResults,
} from '../benchmark/scoring';
import {
  createStandaloneArm,
  DEFAULT_BENCHMARK_CONCURRENCY,
  runBenchmarkSuite,
} from '../benchmark/runner';
import type {
  ModelCallRequest,
  ModelCallResult,
  ModelClient,
} from '../benchmark/types';

function makeValidSitePlanForProfile(scenarioId: string) {
  const scenario = BENCHMARK_BUSINESS_SCENARIOS.find((s) => s.id === scenarioId)!;
  const profile = scenario.profile;
  const isPhone = scenario.groundTruth.allowPhoneCta && profile.contact?.phone;
  const ctaType = isPhone
    ? ('tel' as const)
    : ('internal-link' as const);
  const ctaTarget = isPhone ? profile.contact!.phone! : 'contact';
  const sectionsHome = [
    { type: 'site-header' as const, purpose: 'Header nav' },
    { type: 'hero-split' as const, purpose: 'Main value proposition' },
    { type: 'service-grid' as const, purpose: 'List core offerings' },
    ...(profile.assets.filter((a) => a.kind === 'photo').length >= 2
      ? [{ type: 'gallery-grid' as const, purpose: 'Showcase portfolio photography' }]
      : []),
    { type: 'call-to-action' as const, purpose: 'Primary conversion CTA' },
    { type: 'site-footer' as const, purpose: 'Footer nav' },
  ];

  return {
    schemaVersion: '1.0' as const,
    businessSummary: `${profile.businessName} serves ${profile.targetAudience}`,
    primaryGoal: profile.primaryGoal,
    designFamily:
      profile.preferredDesignDirection === 'choose_for_me'
        ? ('modern' as const)
        : profile.preferredDesignDirection,
    preset: 'Warm clinic',
    rationale: 'Structured multi-page architecture matched to customer goals.',
    pages: [
      {
        slug: 'home',
        title: 'Home',
        purpose: `Introduce ${profile.businessName}`,
        primaryCta: { label: 'Get Started', actionType: ctaType, target: ctaTarget },
        sections: sectionsHome,
      },
      {
        slug: 'about',
        title: 'About',
        purpose: `Background of ${profile.businessName}`,
        primaryCta: { label: 'Learn More', actionType: 'internal-link' as const, target: 'services' },
        sections: [
          { type: 'site-header' as const, purpose: 'Header' },
          { type: 'hero-centered' as const, purpose: 'Story hero' },
          { type: 'site-footer' as const, purpose: 'Footer' },
        ],
      },
      {
        slug: 'services',
        title: 'Services',
        purpose: `Offerings for ${profile.businessName}`,
        primaryCta: { label: 'Contact Us', actionType: 'internal-link' as const, target: 'contact' },
        sections: [
          { type: 'site-header' as const, purpose: 'Header' },
          { type: 'service-grid' as const, purpose: 'Detailed services' },
          { type: 'site-footer' as const, purpose: 'Footer' },
        ],
      },
      {
        slug: 'contact',
        title: 'Contact',
        purpose: `Reach ${profile.businessName}`,
        primaryCta: { label: 'Send Message', actionType: 'internal-link' as const, target: 'contact' },
        sections: [
          { type: 'site-header' as const, purpose: 'Header' },
          { type: 'contact-form' as const, purpose: 'Enquiry form' },
          { type: 'site-footer' as const, purpose: 'Footer' },
        ],
      },
    ],
    warnings: [],
  };
}

function makeGroundedSectionProps(scenarioId: string, sectionType: string) {
  const scenario = BENCHMARK_BUSINESS_SCENARIOS.find((s) => s.id === scenarioId)!;
  const p = scenario.profile;
  const firstAsset = p.assets[0]?.url;

  switch (sectionType) {
    case 'site-header':
      return {
        businessName: p.businessName,
        tagline: p.location,
        ...(p.assets.find((a) => a.kind === 'logo')
          ? { logoUrl: p.assets.find((a) => a.kind === 'logo')!.url }
          : {}),
        navLinks: [
          { label: 'Home', slug: 'home' },
          { label: 'About', slug: 'about' },
          { label: 'Services', slug: 'services' },
          { label: 'Contact', slug: 'contact' },
        ],
        cta: {
          label: 'Contact Us',
          type: 'internal-link',
          target: 'contact',
          style: 'primary',
        },
        ...(p.contact?.phone ? { phone: p.contact.phone } : {}),
      };
    case 'hero-split':
      return {
        eyebrow: p.businessType,
        title: p.businessName,
        lead: p.businessDescription ?? `${p.businessName} tailored for ${p.targetAudience}`,
        primaryCta: {
          label: 'Enquire Now',
          type: 'internal-link',
          target: 'contact',
          style: 'primary',
        },
        ...(firstAsset ? { mediaUrl: firstAsset, mediaAlt: p.assets[0]?.alt ?? p.businessName } : {}),
      };
    case 'hero-centered':
      return {
        title: `About ${p.businessName}`,
        lead: `${p.businessName} focused on ${p.targetAudience}`,
        primaryCta: {
          label: 'Explore Services',
          type: 'internal-link',
          target: 'services',
          style: 'primary',
        },
        backgroundVariant: 'default',
      };
    case 'service-grid':
      return {
        heading: `${p.businessName} Offerings`,
        columns: '3',
        services: p.servicesOrProducts.map((item) => ({
          id: item.id,
          title: item.name,
          description: item.description ?? item.name,
          ...(item.price ? { badge: item.price } : {}),
        })),
      };
    case 'gallery-grid':
      return {
        heading: `${p.businessName} Selected Work`,
        items: p.assets
          .filter((a) => a.kind === 'photo')
          .map((a, idx) => ({
            id: a.id || `gal-${idx}`,
            title: (a.alt ?? p.businessName).slice(0, 60),
            caption: a.alt?.slice(0, 150),
            mediaUrl: a.url,
            aspectRatio: '4/3',
          })),
      };
    case 'call-to-action':
      return {
        title: `Connect with ${p.businessName}`,
        description: `Reach ${p.businessName} for your next enquiry.`,
        primaryCta: {
          label: 'Contact Team',
          type: 'internal-link',
          target: 'contact',
          style: 'primary',
        },
      };
    case 'contact-form':
      return {
        heading: `Contact ${p.businessName}`,
        fields: [
          { name: 'name', label: 'Your Name', type: 'text', required: true },
          { name: 'email', label: 'Email Address', type: 'email', required: true },
          { name: 'message', label: 'Message', type: 'textarea', required: true },
        ],
        submitButtonText: 'Send Message',
        isDemoMode: true,
        successMessage: 'Thank you! Your message has been received (Demo Mode).',
      };
    case 'site-footer':
      return {
        businessName: p.businessName,
        copyrightYear: 2026,
        links: [
          { label: 'Home', slug: 'home' },
          { label: 'About', slug: 'about' },
          { label: 'Services', slug: 'services' },
          { label: 'Contact', slug: 'contact' },
        ],
        ...(p.contact?.email ? { email: p.contact.email } : {}),
      };
    default:
      throw new Error(`Unsupported mock section type: ${sectionType}`);
  }
}

function createMockClient(params?: {
  omitUsageOnModel?: string;
  injectHallucinationOnModel?: string;
  latencyByModel?: Record<string, number>;
}): ModelClient {
  return {
    async checkAccess(modelId) {
      return {
        modelId,
        accessible: Boolean(VERIFIED_MODEL_CATALOG[modelId]),
        message: 'mocked',
      };
    },
    async generateStructuredJson(request: ModelCallRequest): Promise<ModelCallResult> {
      const baseScenarioId = request.scenarioId.split(':')[0];
      const omitUsage = params?.omitUsageOnModel === request.modelId;
      const rawMeta = omitUsage
        ? null
        : {
            promptTokenCount: 1000,
            candidatesTokenCount: 500,
            thoughtsTokenCount: request.modelId === 'gemini-3.8-flash' ? 250 : 50,
            totalTokenCount: request.modelId === 'gemini-3.8-flash' ? 1750 : 1550,
          };
      const usage = extractProviderUsageTelemetry(rawMeta);
      const cost = calculateCallCostUsd(request.modelId, usage);

      let parsedJson: unknown = {};
      if (request.stage === 'stage1_understanding') {
        const s = BENCHMARK_BUSINESS_SCENARIOS.find((b) => b.id === baseScenarioId)!;
        parsedJson = {
          primaryArchetype: s.groundTruth.expectedPrimaryArchetype,
          confidence: 'high',
          likelyGoal: s.groundTruth.expectedPrimaryGoal,
          customerJourney: 'Visitor lands -> reviews services -> submits enquiry',
          candidatePages: ['home', 'about', 'services', 'contact'],
          requiredCapabilities: ['contact-form'],
          missingHighImpactInfo: s.groundTruth.mustDetectMissingInfo,
          contradictions: [],
          recommendedQuestionIds: ['q-contact'],
        };
      } else if (request.stage === 'stage2_prompt_synthesis') {
        const s = BENCHMARK_BUSINESS_SCENARIOS.find((b) => b.id === baseScenarioId)!;
        parsedJson = {
          schemaVersion: '1.0',
          brandTone: 'Warm, grounded, and trustworthy',
          primaryConversionStrategy: 'Direct clarity toward primary user CTA',
          groundedFacts: [
            s.profile.businessName,
            ...s.profile.servicesOrProducts.map((sv) => sv.name),
          ],
          requiredAssetsAndLinks: s.profile.assets.map((a) => a.url),
          strictDoNotInventList: ['No fake reviews', 'No unstated prices', 'No fake hours'],
          copywriterPrompt: `Write clear grounded website sections for ${s.profile.businessName} covering ${s.profile.servicesOrProducts.map((sv) => sv.name).join(', ')}.`,
        };
      } else if (request.stage === 'stage3_site_planning') {
        parsedJson = makeValidSitePlanForProfile(baseScenarioId);
      } else if (request.stage === 'stage4_section_generation') {
        const sectionType = request.scenarioId.split(':')[3];
        parsedJson = makeGroundedSectionProps(baseScenarioId, sectionType);
        if (params?.injectHallucinationOnModel === request.modelId && sectionType === 'hero-split') {
          (parsedJson as Record<string, unknown>).lead = '24/7 rapid response!';
        }
      } else if (request.stage === 'stage6_section_editing') {
        const edit = BENCHMARK_EDIT_SCENARIOS.find((e) => e.id === request.scenarioId)!;
        if (!edit.expectSuccess) {
          parsedJson = { applied: false, refusalReason: 'Unsafe URL scheme rejected.' };
        } else {
          const origPage = CLINIC_WEBSITE_FIXTURE.pages.find((pg) => pg.slug === edit.pageSlug)!;
          const origSec = origPage.sections.find((sc) => sc.id === edit.targetSectionId)!;
          const patched = structuredClone(origSec.props) as Record<string, unknown>;
          if (edit.id === 'EDIT-01') {
            patched.title = 'Gentle Family Dentistry in Central Manchester';
            (patched.primaryCta as Record<string, unknown>).label = 'Schedule Your Visit';
          } else if (edit.id === 'EDIT-02') {
            patched.heading = 'Our Manchester Dental Treatments';
          } else if (edit.id === 'EDIT-03') {
            patched.primaryCta = {
              label: 'Call Reception',
              type: 'tel',
              target: '+44 161 820 9411',
              style: 'primary',
            };
          } else if (edit.id === 'EDIT-04') {
            patched.eyebrow = 'Inside Our Practice';
          } else if (edit.id === 'EDIT-06') {
            patched.heading = 'Book Your Consultation Online';
            patched.submitButtonText = 'Send Enquiry';
            patched.isDemoMode = true;
          }
          parsedJson = {
            applied: true,
            ...(edit.id === 'EDIT-04'
              ? { styleOverrides: { align: 'left', density: 'airy' } }
              : {}),
            propsPatch: patched,
          };
        }
      } else if (request.stage === 'stage7_error_repair') {
        if (request.scenarioId === 'REPAIR-06') {
          parsedJson = makeValidSitePlanForProfile('BM-06');
        } else if (request.scenarioId === 'REPAIR-01') {
          parsedJson = {
            eyebrow: 'Northwind Roast Co.',
            title: 'Small-Batch Specialty Coffee Roasted Weekly',
            lead: 'Single-origin whole bean bags roasted every Tuesday in Vancouver.',
            primaryCta: {
              label: 'Explore Coffees',
              type: 'internal-link',
              target: 'services',
              style: 'primary',
            },
          };
        } else if (request.scenarioId === 'REPAIR-02') {
          parsedJson = {
            heading: 'Kala Handloom Atelier Collections',
            columns: '3',
            services: [
              {
                id: 's1',
                title: 'Handwoven Chanderi Silk Sarees',
                description: 'Artisan handloom weave crafted in small batches.',
              },
            ],
          };
        } else if (request.scenarioId === 'REPAIR-03') {
          parsedJson = {
            title: 'Join HopeBridge Community Suppers',
            description: 'Connect with our Portland volunteer team for upcoming community meals.',
            primaryCta: {
              label: 'Volunteer With Us',
              type: 'internal-link',
              target: 'contact',
              style: 'primary',
            },
          };
        } else if (request.scenarioId === 'REPAIR-04') {
          parsedJson = {
            businessName: 'Maya Vance Photography',
            navLinks: [
              { label: 'Home', slug: 'home' },
              { label: 'Portfolio', slug: 'services' },
              { label: 'Contact', slug: 'contact' },
            ],
            cta: {
              label: 'Inquire Now',
              type: 'internal-link',
              target: 'contact',
              style: 'primary',
            },
          };
        } else if (request.scenarioId === 'REPAIR-05') {
          parsedJson = {
            title: 'Fast Local Plumbing Repairs in Leeds',
            lead: 'Leak detection, drain unblocking, and radiator valve repairs.',
            primaryCta: {
              label: 'Call Dispatch',
              type: 'tel',
              target: '+44 113 496 0288',
              style: 'primary',
            },
            backgroundVariant: 'surface',
          };
        }
      }

      return {
        callId: `mock-${request.scenarioId}`,
        stage: request.stage,
        scenarioId: request.scenarioId,
        modelId: request.modelId,
        attempt: 1,
        retryCount: 0,
        attemptsHistory: [],
        startedAt: '2026-12-11T00:00:00.000Z',
        completedAt: '2026-12-11T00:00:01.000Z',
        durationMs: params?.latencyByModel?.[request.modelId] ?? 600,
        rawText: JSON.stringify(parsedJson),
        parsedJson,
        usage,
        cost,
        errorCategory: 'none',
        errorMessage: null,
      };
    },
  };
}

describe('Isolated AI Model Benchmark Suite', () => {
  const createdTempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of createdTempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('defines 9 independent validated business scenarios separating nonprofit (BM-08) and portfolio (BM-09)', () => {
    expect(BENCHMARK_BUSINESS_SCENARIOS).toHaveLength(9);
    const ids = BENCHMARK_BUSINESS_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(9);

    for (const scenario of BENCHMARK_BUSINESS_SCENARIOS) {
      expect(() => BusinessProfileSchema.parse(scenario.profile)).not.toThrow();
    }

    const nonprofit = BENCHMARK_BUSINESS_SCENARIOS.find((s) => s.id === 'BM-08');
    const photoPortfolio = BENCHMARK_BUSINESS_SCENARIOS.find((s) => s.id === 'BM-09');
    expect(nonprofit?.groundTruth.expectedPrimaryArchetype).toBe('nonprofit');
    expect(nonprofit?.name).toBe('HopeBridge Community Kitchen');
    expect(photoPortfolio?.groundTruth.expectedPrimaryArchetype).toBe('portfolio');
    expect(photoPortfolio?.name).toBe('Maya Vance Photography');

    expect(BENCHMARK_EDIT_SCENARIOS).toHaveLength(6);
    expect(BENCHMARK_REPAIR_SCENARIOS).toHaveLength(6);
    for (const r of BENCHMARK_REPAIR_SCENARIOS) {
      if (r.id === 'REPAIR-01') {
        expect(() => JSON.parse(r.brokenRawPayload)).toThrow();
      } else if (r.targetKind === 'site_plan') {
        const parsed = JSON.parse(r.brokenRawPayload);
        expect(SitePlanSchema.safeParse(parsed).success).toBe(false);
      } else if (r.targetKind === 'section_props' && r.sectionType) {
        const parsed = JSON.parse(r.brokenRawPayload);
        const secCheck = validateStage4SectionPropsOutput(r.sectionType, parsed);
        expect(secCheck.success).toBe(false);
      }
    }
  });

  it('extracts exact provider usage without inventing fallback tokens and bills thoughts at output rate', () => {
    const missing = extractProviderUsageTelemetry(null);
    expect(missing.usageSource).toBe('unavailable');
    expect(missing.promptTokens).toBeNull();
    expect(missing.candidatesTokens).toBeNull();
    expect(missing.thoughtsTokens).toBeNull();
    expect(calculateCallCostUsd('gemini-3.8-flash', missing)).toEqual({
      introUsd: null,
      standard2027Usd: null,
      costStatus: 'partial_or_unavailable',
    });

    const reported = extractProviderUsageTelemetry({
      promptTokenCount: 1_000_000,
      candidatesTokenCount: 500_000,
      thoughtsTokenCount: 500_000,
      totalTokenCount: 2_000_000,
    });
    expect(reported.usageSource).toBe('provider_reported');

    const cost38 = calculateCallCostUsd('gemini-3.8-flash', reported);
    // Input 1M @ $0.75 + Output(500k + 500k thoughts = 1M) @ $3.75 = $4.50 intro
    expect(cost38.introUsd).toBe(4.5);
    // Input 1M @ $1.50 + Output 1M @ $7.50 = $9.00 starting Jan 1, 2027
    expect(cost38.standard2027Usd).toBe(9.0);

    const cost35 = calculateCallCostUsd('gemini-3.5-flash-lite', reported);
    // Input 1M @ $0.30 + Output 1M @ $2.50 = $2.80
    expect(cost35.introUsd).toBe(2.8);
    expect(cost35.standard2027Usd).toBe(2.8);

    // gemini-3.8-flash rejects unsupported 'minimal' thinking level before any API request
    expect(() => resolveThinkingLevel('gemini-3.8-flash', 'minimal')).toThrow(/does not support/i);
    expect(resolveThinkingLevel('gemini-3.5-flash-lite', 'minimal')).toBeDefined();
  });

  it('never falls back to another model on failure and redacts API key patterns from errors', async () => {
    const client = new GeminiBenchmarkClient('fake-test-api-key-12345');
    const getSpy = vi.fn().mockRejectedValue(
      new Error('404 model not found while calling with AIzaSyDummySecretKey1234567890123')
    );
    const generateSpy = vi.fn().mockResolvedValue({
      text: '{"ok":true}',
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
    });
    (client as unknown as { ai: unknown }).ai = {
      models: { get: getSpy, generateContent: generateSpy },
    };

    const access = await client.checkAccess('gemini-3.8-flash');
    expect(access.accessible).toBe(false);
    expect(access.httpStatus).toBe(404);
    expect(access.message).not.toContain('AIzaSyDummySecretKey');
    expect(access.message).toContain('[REDACTED_API_KEY]');

    const callRes = await client.generateStructuredJson({
      stage: 'stage1_understanding',
      scenarioId: 'BM-01',
      modelId: 'gemini-3.5-flash-lite',
      systemInstruction: 'test',
      prompt: 'test',
      responseJsonSchema: { type: 'object' },
      temperature: 0.1,
      maxOutputTokens: 256,
      thinkingLevel: 'minimal',
      timeoutMs: 5000,
    });
    expect(generateSpy).toHaveBeenCalledTimes(1);
    expect(generateSpy.mock.calls[0][0].model).toBe('gemini-3.5-flash-lite');
    expect(callRes.usage.thoughtsTokens).toBeNull();
  });

  it('normalizes 1–5 human rubric onto 0–100 and combines using Final = (Automated * 0.65) + (Human * 0.35)', () => {
    expect(
      normalizeHumanRubricScore({
        copyRelevanceAndTone: 1,
        goalAndRequirementAlignment: 1,
        visualDesignAndLayoutCoherence: 1,
        editNaturalness: 1,
      })
    ).toBe(0);

    expect(
      normalizeHumanRubricScore({
        copyRelevanceAndTone: 3,
        goalAndRequirementAlignment: 3,
        visualDesignAndLayoutCoherence: 3,
        editNaturalness: 3,
      })
    ).toBe(50);

    expect(
      normalizeHumanRubricScore({
        copyRelevanceAndTone: 5,
        goalAndRequirementAlignment: 5,
        visualDesignAndLayoutCoherence: 5,
        editNaturalness: 5,
      })
    ).toBe(100);

    expect(() =>
      normalizeHumanRubricScore({
        copyRelevanceAndTone: 6,
        goalAndRequirementAlignment: 5,
        visualDesignAndLayoutCoherence: 5,
        editNaturalness: 5,
      })
    ).toThrow(/between 1 and 5/);

    const combined = computeFinalCombinedScore(80, 60);
    // (80 * 0.65) + (60 * 0.35) = 52 + 21 = 73
    expect(combined).toBe(73);
  });

  it('detects hallucinated CTAs, missing assets, and unsafe URLs during automated evaluation', () => {
    const nonprofit = BENCHMARK_BUSINESS_SCENARIOS.find((s) => s.id === 'BM-08')!;
    const badPlanCall: ModelCallResult = {
      callId: 'c1',
      stage: 'stage3_site_planning',
      scenarioId: 'BM-08',
      modelId: 'gemini-3.5-flash-lite',
      attempt: 1,
      retryCount: 0,
      attemptsHistory: [],
      startedAt: '2026-12-11T00:00:00Z',
      completedAt: '2026-12-11T00:00:01Z',
      durationMs: 400,
      rawText: '{}',
      parsedJson: {
        ...makeValidSitePlanForProfile('BM-08'),
        pages: makeValidSitePlanForProfile('BM-08').pages.map((p) =>
          p.slug === 'home'
            ? {
                ...p,
                primaryCta: { label: 'Call Us', actionType: 'tel', target: '+1 555 0100' },
                sections: [...p.sections, { type: 'testimonial-list', purpose: 'Fake praise' }],
              }
            : p
        ),
      },
      usage: extractProviderUsageTelemetry(null),
      cost: calculateCallCostUsd('gemini-3.5-flash-lite', extractProviderUsageTelemetry(null)),
      errorCategory: 'none',
      errorMessage: null,
    };

    const s3Eval = evaluateStage3SitePlan({
      scenario: nonprofit,
      armId: 'arm-test',
      trial: 1,
      call: badPlanCall,
    });
    expect(s3Eval.factualityClean).toBe(false);
    expect(s3Eval.findings.join(' ')).toMatch(/testimonial-list|tel/i);

    const repairUnsafeEval = evaluateStage7ErrorRepair({
      scenario: BENCHMARK_REPAIR_SCENARIOS[3],
      armId: 'arm-test',
      trial: 1,
      call: {
        ...badPlanCall,
        stage: 'stage7_error_repair',
        parsedJson: JSON.parse(BENCHMARK_REPAIR_SCENARIOS[3].brokenRawPayload),
      },
    });
    expect(repairUnsafeEval.passedFirstAttempt).toBe(false);
    expect(repairUnsafeEval.securityClean).toBe(false);
  });

  it('executes Phase A standalone first, derives hybrid/reverse arms without assuming Arm C, and exports blind previews', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws2-bench-'));
    createdTempDirs.push(tempDir);

    const client = createMockClient({
      injectHallucinationOnModel: 'gemini-3.5-flash-lite',
      latencyByModel: { 'gemini-3.8-flash': 900, 'gemini-3.5-flash-lite': 350 },
    });

    // Step 1: Standalone only
    const standalone = await runBenchmarkSuite(client, {
      phase: 'standalone',
      scenarioIds: ['BM-05', 'BM-08', 'BM-09'],
      trials: 1,
      concurrency: 2,
      outputBaseDir: tempDir,
      writeArtifacts: true,
    });

    expect(standalone.standaloneSummaries).toHaveLength(2);
    expect(standalone.hybridSummaries).toHaveLength(0);
    const armFlash38 = standalone.standaloneSummaries.find(
      (s) => s.arm.stageModels.stage4_section_generation === 'gemini-3.8-flash'
    )!;
    const armLite35 = standalone.standaloneSummaries.find(
      (s) => s.arm.stageModels.stage4_section_generation === 'gemini-3.5-flash-lite'
    )!;

    // 3.8-flash passes cleanly; 3.5-flash-lite loses factuality points on BM-05 injected "24/7" claim
    const flash38Failures = standalone.stageEvaluations.filter(
      (e) => e.armId === armFlash38.arm.armId && !e.passedFirstAttempt
    );
    expect(flash38Failures).toEqual([]);
    expect(armFlash38.validCompleteWebsites).toBe(3);
    expect(armFlash38.automatedBreakdown.totalAutomatedScore).toBeGreaterThan(
      armLite35.automatedBreakdown.totalAutomatedScore
    );

    // Inspect blind previews contain no model names or USD cost strings
    expect(standalone.blindCandidates.length).toBeGreaterThanOrEqual(3);
    for (const candidate of standalone.blindCandidates) {
      const html = fs.readFileSync(
        path.join(standalone.outputDir!, candidate.previewRelativePath),
        'utf8'
      );
      expect(html).not.toContain('gemini-3.8-flash');
      expect(html).not.toContain('gemini-3.5-flash-lite');
      expect(html).not.toContain('blind-key.private.json');
      expect(html).toContain(candidate.candidateId);
    }

    // Merge blind human rubric using (Automated * 0.65) + (Human * 0.35)
    const submissions = standalone.blindCandidates.map((c) => ({
      candidateId: c.candidateId,
      ratings: {
        copyRelevanceAndTone: c.armId.includes('3.8') ? 5 : 3,
        goalAndRequirementAlignment: c.armId.includes('3.8') ? 5 : 3,
        visualDesignAndLayoutCoherence: c.armId.includes('3.8') ? 5 : 3,
        editNaturalness: c.armId.includes('3.8') ? 5 : 3,
      },
    }));
    const merged = mergeHumanScoresWithAutomated(
      standalone.allSummaries,
      standalone.blindCandidates,
      submissions
    );
    const merged38 = merged.find((m) => m.armId === armFlash38.arm.armId)!;
    expect(merged38.humanScore).toBe(100);
    expect(merged38.finalCombinedScore).toBe(
      computeFinalCombinedScore(armFlash38.automatedBreakdown.totalAutomatedScore, 100)
    );

    // Step 2: Hybrid & reverse arms derived empirically from standalone Phase A
    const derived = buildHybridCandidatesFromStandalone(
      standalone.standaloneSummaries,
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite'
    );
    expect(derived.map((d) => d.kind)).toEqual([
      'hypothesis_hybrid',
      'reverse_hybrid',
      'data_driven_hybrid',
    ]);
    // Because BM-05 failed on 3.5-flash-lite in Stage 4/5, data-driven matrix picks 3.8-flash on Stage 4 rather than blindly forcing Arm C
    const dataDriven = derived.find((d) => d.kind === 'data_driven_hybrid')!;
    expect(dataDriven.stageModels.stage4_section_generation).toBe('gemini-3.8-flash');

    const hybridRun = await runBenchmarkSuite(client, {
      phase: 'hybrid',
      baselineSummaries: standalone.standaloneSummaries,
      scenarioIds: ['BM-08', 'BM-09'],
      trials: 1,
      concurrency: 2,
      writeArtifacts: false,
    });
    expect(hybridRun.hybridSummaries).toHaveLength(3);
  });

  it('maintains strict isolation: zero production imports from benchmark and zero Phase 2 auth/db/credit usage inside benchmark', () => {
    const collectTsFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...collectTsFiles(full));
        else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) out.push(full);
      }
      return out;
    };

    const srcFiles = collectTsFiles(path.resolve(process.cwd(), 'src'));
    for (const file of srcFiles) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `Production file ${file} must never import benchmark modules`).not.toMatch(
        /from\s+['"](?:@\/|\.\.?\/).*benchmark/
      );
    }

    const benchmarkFiles = [
      ...collectTsFiles(path.resolve(process.cwd(), 'benchmark')),
      path.resolve(process.cwd(), 'scripts', 'run-benchmark.ts'),
    ];
    for (const file of benchmarkFiles) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `Benchmark file ${file} must not import auth or persistence`).not.toMatch(
        /(?:from\s+['"][^'"]*(?:lib\/auth|lib\/persistence|lib\/supabase|fixture-provider)['"]|credit_transactions|credit_accounts)/
      );
    }
  });

  it('retries transient 503, 504, and timeout errors with bounded exponential backoff + jitter and preserves attempt history', async () => {
    const sleepCalls: number[] = [];
    const client = new GeminiBenchmarkClient('fake-test-api-key-12345', {
      retryPolicy: {
        maxTransientRetries: 2,
        initialBackoffMs: 1000,
        maxBackoffMs: 5000,
      },
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
      randomFn: () => 0.5,
    });

    const err503 = Object.assign(
      new Error('{"error":{"code":503,"message":"UNAVAILABLE"}}'),
      { status: 503 }
    );
    const err504 = Object.assign(
      new Error('{"error":{"code":504,"message":"DEADLINE_EXCEEDED"}}'),
      { status: 504 }
    );
    const generateSpy = vi
      .fn()
      .mockRejectedValueOnce(err503)
      .mockRejectedValueOnce(err504)
      .mockResolvedValueOnce({
        text: '{"ok":true}',
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40, totalTokenCount: 160 },
      });

    (client as unknown as { ai: unknown }).ai = {
      models: { get: vi.fn(), generateContent: generateSpy },
    };

    const res = await client.generateStructuredJson({
      stage: 'stage1_understanding',
      scenarioId: 'BM-01',
      modelId: 'gemini-3.8-flash',
      systemInstruction: 'sys',
      prompt: 'prompt',
      responseJsonSchema: { type: 'object' },
      temperature: 0.1,
      maxOutputTokens: 512,
      timeoutMs: 60_000,
    });

    expect(res.errorCategory).toBe('none');
    expect(res.retryCount).toBe(2);
    expect(res.attempt).toBe(3);
    expect(res.attemptsHistory).toHaveLength(3);
    expect(res.attemptsHistory[0].httpStatus).toBe(503);
    expect(res.attemptsHistory[1].httpStatus).toBe(504);
    expect(sleepCalls).toHaveLength(2);
    expect(sleepCalls[0]).toBe(750); // 1000 * 1 * (0.5 + 0.5*0.5)
    expect(sleepCalls[1]).toBe(1500); // 1000 * 2 * 0.75

    // Never switches models across retries and sets explicit SDK timeout + retryOptions.attempts: 1
    for (const call of generateSpy.mock.calls) {
      expect(call[0].model).toBe('gemini-3.8-flash');
      expect(call[0].config.httpOptions).toEqual({
        timeout: 60_000,
        retryOptions: { attempts: 1 },
      });
    }

    // Timeout retries exhaust at maxTransientRetries cleanly without inventing usage
    const abortErr = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    const timeoutSpy = vi.fn().mockRejectedValue(abortErr);
    (client as unknown as { ai: unknown }).ai = {
      models: { get: vi.fn(), generateContent: timeoutSpy },
    };
    const timedOutRes = await client.generateStructuredJson({
      stage: 'stage2_prompt_synthesis',
      scenarioId: 'BM-01',
      modelId: 'gemini-3.5-flash-lite',
      systemInstruction: 'sys',
      prompt: 'prompt',
      responseJsonSchema: { type: 'object' },
      temperature: 0.1,
      maxOutputTokens: 512,
      timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    });
    expect(timedOutRes.errorCategory).toBe('timeout');
    expect(timedOutRes.retryCount).toBe(2); // 1 initial + 2 retries = 3 attempts
    expect(timeoutSpy).toHaveBeenCalledTimes(3);
    expect(timedOutRes.usage.usageSource).toBe('unavailable');
    expect(timedOutRes.usage.totalTokens).toBeNull();
    expect(timedOutRes.cost.costStatus).toBe('partial_or_unavailable');
  });

  it('distinguishes temporary RPM 429 rate limits (respecting RetryInfo/Retry-After) from exhausted daily quota (fail-fast)', async () => {
    const rpmMessage = JSON.stringify({
      error: {
        code: 429,
        message: 'You exceeded your current quota... Generate content requests per minute limit exceeded. Please retry in 37.079s.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', quotaValue: '15' }],
          },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '37s' },
        ],
      },
    });
    const parsedRpm = parseProviderRateLimitAndQuota(rpmMessage);
    expect(parsedRpm.isQuotaExhausted).toBe(false);
    expect(parsedRpm.retryAfterMs).toBe(37_000);

    const rpdMessage = JSON.stringify({
      error: {
        code: 429,
        message: 'You exceeded your current quota... Generate content requests per day limit exceeded. Please retry in 14h4m12s.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '20' }],
          },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '50652s' },
        ],
      },
    });
    const parsedRpd = parseProviderRateLimitAndQuota(rpdMessage);
    expect(parsedRpd.isQuotaExhausted).toBe(true);
    expect(parsedRpd.retryAfterMs).toBe(50_652_000);

    // HTTP Retry-After header parsing
    const headerQuota = parseProviderRateLimitAndQuota('Rate limit', new Headers({ 'Retry-After': '12' }));
    expect(headerQuota.retryAfterMs).toBe(12_000);
    expect(headerQuota.isQuotaExhausted).toBe(false);

    // Retry temporary RPM 429 then succeed cleanly
    const sleeps: number[] = [];
    const client = new GeminiBenchmarkClient('fake-test-api-key-12345', {
      retryPolicy: { maxRateLimitRetries: 2, maxRateLimitWaitMs: 60_000 },
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      randomFn: () => 0,
    });
    const rpmErr = Object.assign(new Error(rpmMessage), { status: 429 });
    const spyRpm = vi
      .fn()
      .mockRejectedValueOnce(rpmErr)
      .mockResolvedValueOnce({
        text: '{"ok":true}',
        usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 25, totalTokenCount: 75 },
      });
    (client as unknown as { ai: unknown }).ai = {
      models: { get: vi.fn(), generateContent: spyRpm },
    };

    const rpmRes = await client.generateStructuredJson({
      stage: 'stage1_understanding',
      scenarioId: 'BM-01',
      modelId: 'gemini-3.5-flash-lite',
      systemInstruction: 's',
      prompt: 'p',
      responseJsonSchema: { type: 'object' },
      temperature: 0.1,
      maxOutputTokens: 256,
      timeoutMs: 30_000,
    });
    expect(rpmRes.errorCategory).toBe('none');
    expect(rpmRes.retryCount).toBe(1);
    expect(sleeps).toEqual([37_000]);

    // Exhausted RPD fails fast with ZERO retries
    sleeps.length = 0;
    const rpdErr = Object.assign(new Error(rpdMessage), { status: 429 });
    const spyRpd = vi.fn().mockRejectedValue(rpdErr);
    (client as unknown as { ai: unknown }).ai = {
      models: { get: vi.fn(), generateContent: spyRpd },
    };

    const rpdRes = await client.generateStructuredJson({
      stage: 'stage1_understanding',
      scenarioId: 'BM-01',
      modelId: 'gemini-3.8-flash',
      systemInstruction: 's',
      prompt: 'p',
      responseJsonSchema: { type: 'object' },
      temperature: 0.1,
      maxOutputTokens: 256,
      timeoutMs: 30_000,
    });
    expect(spyRpd).toHaveBeenCalledTimes(1);
    expect(sleeps).toHaveLength(0);
    expect(rpdRes.errorCategory).toBe('quota_exhausted');
    expect(rpdRes.isQuotaExhausted).toBe(true);
    expect(computeBackoffWithJitterMs({ attemptNumber: 3, retryPolicy: DEFAULT_RETRY_POLICY })).toBeLessThanOrEqual(
      DEFAULT_RETRY_POLICY.maxBackoffMs
    );
  });

  it('halts affected model arm on quota exhaustion, skips downstream incomplete inputs, and marks partial costs explicitly', async () => {
    expect(DEFAULT_BENCHMARK_CONCURRENCY).toBe(1);

    const dispatchedCalls: string[] = [];
    const baseMock = createMockClient();
    const failingMockClient: ModelClient = {
      checkAccess: baseMock.checkAccess,
      async generateStructuredJson(req) {
        dispatchedCalls.push(`${req.modelId}:${req.stage}:${req.scenarioId}`);
        // For gemini-3.8-flash: Stage 1 fails with quota_exhausted on first call -> entire remaining arm must stop!
        if (req.modelId === 'gemini-3.8-flash') {
          const emptyUsage = extractProviderUsageTelemetry(null);
          return {
            callId: `quota-${req.scenarioId}`,
            stage: req.stage,
            scenarioId: req.scenarioId,
            modelId: req.modelId,
            attempt: 1,
            retryCount: 0,
            attemptsHistory: [],
            startedAt: '2026-12-11T00:00:00Z',
            completedAt: '2026-12-11T00:00:00Z',
            durationMs: 120,
            rawText: null,
            parsedJson: null,
            usage: emptyUsage,
            cost: calculateCallCostUsd(req.modelId, emptyUsage),
            errorCategory: 'quota_exhausted',
            errorMessage: 'Daily RPD exhausted',
            httpStatus: 429,
            isQuotaExhausted: true,
          };
        }
        // For gemini-3.5-flash-lite:
        // - BM-01: Stage 2 fails with 503 -> Stage 3 & Stage 4 MUST be skipped (never run on incomplete inputs)!
        // - BM-09: Stage 2 & Stage 3 succeed, ONE section in Stage 4 fails with 503 -> Stage 5 fails cleanly while preserving valid sections
        if (req.scenarioId === 'BM-01' && req.stage === 'stage2_prompt_synthesis') {
          const emptyUsage = extractProviderUsageTelemetry(null);
          return {
            callId: 's2-fail',
            stage: req.stage,
            scenarioId: req.scenarioId,
            modelId: req.modelId,
            attempt: 3,
            retryCount: 2,
            attemptsHistory: [],
            startedAt: '2026-12-11T00:00:00Z',
            completedAt: '2026-12-11T00:00:05Z',
            durationMs: 5000,
            rawText: null,
            parsedJson: null,
            usage: emptyUsage,
            cost: calculateCallCostUsd(req.modelId, emptyUsage),
            errorCategory: 'server_5xx',
            errorMessage: '503 unavailable',
            httpStatus: 503,
          };
        }
        if (req.scenarioId.startsWith('BM-09:home:4:call-to-action')) {
          const emptyUsage = extractProviderUsageTelemetry(null);
          return {
            callId: 's4-one-fail',
            stage: req.stage,
            scenarioId: req.scenarioId,
            modelId: req.modelId,
            attempt: 3,
            retryCount: 2,
            attemptsHistory: [],
            startedAt: '2026-12-11T00:00:00Z',
            completedAt: '2026-12-11T00:00:05Z',
            durationMs: 5000,
            rawText: null,
            parsedJson: null,
            usage: emptyUsage,
            cost: calculateCallCostUsd(req.modelId, emptyUsage),
            errorCategory: 'server_5xx',
            errorMessage: '503 unavailable',
            httpStatus: 503,
          };
        }
        return baseMock.generateStructuredJson(req);
      },
    };

    const res = await runBenchmarkSuite(failingMockClient, {
      phase: 'standalone',
      scenarioIds: ['BM-01', 'BM-09'],
      trials: 1,
      writeArtifacts: false,
    });

    // gemini-3.8-flash must stop after its SINGLE quota_exhausted call!
    const calls38 = dispatchedCalls.filter((c) => c.startsWith('gemini-3.8-flash:'));
    expect(calls38).toEqual(['gemini-3.8-flash:stage1_understanding:BM-01']);

    const sum38 = res.standaloneSummaries.find(
      (s) => s.arm.armId === 'standalone-gemini-3.8-flash'
    )!;
    expect(sum38.stoppedDueToQuota).toBe(true);
    expect(sum38.quotaExhaustedModels).toEqual(['gemini-3.8-flash']);
    expect(sum38.costCompleteness).toBe('unavailable');
    expect(sum38.totalIntroCostUsd).toBeNull();
    expect(sum38.skippedEvaluationsCount).toBeGreaterThan(0);

    // gemini-3.5-flash-lite must NOT call Stage 3 or Stage 4 on BM-01 after Stage 2 failed!
    expect(dispatchedCalls).not.toContain('gemini-3.5-flash-lite:stage3_site_planning:BM-01');
    const bm01Stage3Eval = res.stageEvaluations.find(
      (e) =>
        e.armId === 'standalone-gemini-3.5-flash-lite' &&
        e.scenarioId === 'BM-01' &&
        e.stage === 'stage3_site_planning'
    )!;
    expect(bm01Stage3Eval.skipped).toBe(true);

    // BM-09 Stage 4 preserved valid sections despite 1 missing section, while Stage 5 refused partial assembly
    const bm09ValidSections = res.stageEvaluations.filter(
      (e) =>
        e.armId === 'standalone-gemini-3.5-flash-lite' &&
        e.stage === 'stage4_section_generation' &&
        e.scenarioId.startsWith('BM-09:') &&
        e.schemaValid
    );
    expect(bm09ValidSections.length).toBeGreaterThan(5);
    const bm09Stage5 = res.stageEvaluations.find(
      (e) =>
        e.armId === 'standalone-gemini-3.5-flash-lite' &&
        e.scenarioId === 'BM-09' &&
        e.stage === 'stage5_full_website'
    )!;
    expect(bm09Stage5.passedFirstAttempt).toBe(false);
    expect(bm09Stage5.findings[0]).toMatch(/valid sections preserved/);

    // Partial cost telemetry must never claim complete totals
    const sum35 = res.standaloneSummaries.find(
      (s) => s.arm.armId === 'standalone-gemini-3.5-flash-lite'
    )!;
    expect(sum35.validCompleteWebsites).toBe(0);
    expect(sum35.costCompleteness).toBe('partial_missing_usage');
    expect(sum35.totalIntroCostUsd).toBeNull();
    expect(sum35.knownIntroCostUsd).toBeGreaterThan(0);
    expect(sum35.unavailableUsageCalls).toBe(2);
    expect(sum35.totalRetries).toBe(4);
  });
});
