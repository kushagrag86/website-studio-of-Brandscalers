import { z } from 'zod';
import { BusinessProfile, PrimaryGoalEnum } from '../schemas/business-profile';
import {
  PlannedPageSchema,
  PlannedSectionSchema,
  SitePlan,
  SitePlanSchema,
} from '../schemas/site-plan';
import {
  SECTION_PROP_SCHEMAS,
  SectionSchema,
  SectionType,
  SectionTypeEnum,
  WebsiteDocument,
  WebsiteDocumentSchema,
} from '../schemas/website-document';
import { validateSafeActionTarget } from '../../lib/url-safety';

export const GENERATION_PIPELINE_VERSION = '3.0.0';
export const MANDATORY_CORE_PAGES = ['home', 'about', 'services', 'contact'] as const;

export const OperatingModelEnum = z.enum([
  'brick_and_mortar',
  'service_area',
  'online_store',
  'appointment_clinic',
  'hospitality_venue',
  'digital_creator',
  'nonprofit_org',
  'hybrid',
]);
export type OperatingModel = z.infer<typeof OperatingModelEnum>;

export const VerifiedBusinessFactsSchema = z
  .object({
    businessName: z.string().min(1).max(120),
    category: z.string().min(1).max(120),
    location: z.string().max(200).optional(),
    address: z.string().max(200).optional(),
    phone: z.string().max(40).optional(),
    email: z.string().max(160).optional(),
    whatsapp: z.string().max(160).optional(),
    hours: z.string().max(160).optional(),
    website: z.string().max(300).optional(),
    proofPoints: z.array(z.string().max(200)).max(12).default([]),
    differentiators: z.array(z.string().max(200)).max(12).default([]),
  })
  .strict();

// ==========================================
// Stage 1: Business Understanding Schema
// ==========================================

export const BusinessUnderstandingSchema = z
  .object({
    schemaVersion: z.literal('1.0').default('1.0'),
    businessName: z.string().min(1).max(120),
    category: z.string().min(1).max(120),
    operatingModel: OperatingModelEnum,
    primaryGoal: PrimaryGoalEnum,
    targetAudience: z.string().min(1).max(300),
    coreOfferings: z.array(z.string().min(1).max(160)).min(1).max(12),
    verifiedFacts: VerifiedBusinessFactsSchema,
    missingInformation: z.array(z.string().min(1).max(160)).max(20).default([]),
    unsupportedGoalsOrIntegrations: z.array(z.string().min(1).max(160)).max(20).default([]),
    designFamily: z.enum(['local-service', 'editorial', 'modern', 'creative']),
    requiredPages: z.array(z.string().regex(/^[a-z0-9-]+$/)).min(4).max(8),
    recommendedTone: z.string().min(1).max(120),
  })
  .strict();
export type BusinessUnderstanding = z.infer<typeof BusinessUnderstandingSchema>;

// ==========================================
// Stage 2: Prompt & Brief Synthesis Schema
// ==========================================

export const FunctionalCtaIntentSchema = z
  .object({
    label: z.string().min(1).max(60),
    actionType: z.enum(['internal-link', 'tel', 'mailto', 'whatsapp', 'external-link']),
    target: z.string().min(1).max(300),
  })
  .strict()
  .superRefine((cta, ctx) => {
    const check = validateSafeActionTarget(cta.actionType, cta.target);
    if (!check.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['target'],
        message: check.reason,
      });
    }
  });

export const PageBriefSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9-]+$/),
    title: z.string().min(1).max(80),
    objective: z.string().min(1).max(300),
    keyPoints: z.array(z.string().min(1).max(180)).min(1).max(8),
    ctaGuidance: z.string().min(1).max(180),
  })
  .strict();

export const GenerationBriefSchema = z
  .object({
    schemaVersion: z.literal('1.0').default('1.0'),
    businessSummary: z.string().min(10).max(600),
    positioningStatement: z.string().min(10).max(300),
    brandVoice: z.string().min(3).max(180),
    primaryCta: FunctionalCtaIntentSchema,
    secondaryCta: FunctionalCtaIntentSchema.optional(),
    visualDirection: z
      .object({
        family: z.enum(['local-service', 'editorial', 'modern', 'creative']),
        preset: z.string().min(1).max(80),
        layoutGuidance: z.string().min(3).max(300),
      })
      .strict(),
    pageBriefs: z.array(PageBriefSchema).min(4).max(8),
    antiFabricationDirectives: z.array(z.string().min(1).max(200)).min(1).max(12),
  })
  .strict();
export type GenerationBrief = z.infer<typeof GenerationBriefSchema>;

// ==========================================
// Stage 3: Validated Site Plan Schema
// ==========================================

export const ValidatedPlannedSectionSchema = PlannedSectionSchema.extend({
  id: z.string().min(1).max(80),
});
export type ValidatedPlannedSection = z.infer<typeof ValidatedPlannedSectionSchema>;

export const ValidatedPlannedPageSchema = PlannedPageSchema.extend({
  sections: z.array(ValidatedPlannedSectionSchema).min(1),
});
export type ValidatedPlannedPage = z.infer<typeof ValidatedPlannedPageSchema>;

export const ValidatedSitePlanSchema = SitePlanSchema.extend({
  pages: z.array(ValidatedPlannedPageSchema).min(4, 'Site plan must include at least 4 core pages'),
}).superRefine((plan, ctx) => {
  const slugs = plan.pages.map((p) => p.slug);
  const uniqueSlugs = new Set(slugs);
  if (uniqueSlugs.size !== slugs.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['pages'],
      message: 'Site plan contains duplicate page slugs.',
    });
  }

  for (const required of MANDATORY_CORE_PAGES) {
    if (!uniqueSlugs.has(required)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pages'],
        message: `Site plan is missing mandatory page "${required}".`,
      });
    }
  }

  for (let pIdx = 0; pIdx < plan.pages.length; pIdx++) {
    const page = plan.pages[pIdx];
    const seenIds = new Set<string>();
    for (let sIdx = 0; sIdx < page.sections.length; sIdx++) {
      const sec = page.sections[sIdx];
      if (seenIds.has(sec.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['pages', pIdx, 'sections', sIdx, 'id'],
          message: `Duplicate section ID "${sec.id}" on page "${page.slug}".`,
        });
      }
      seenIds.add(sec.id);
    }
  }
});
export type ValidatedSitePlan = z.infer<typeof ValidatedSitePlanSchema>;

/**
 * Normalize an AI-generated or rule-normalized SitePlan so every planned section
 * has a deterministic unique section ID and all mandatory pages exist cleanly.
 */
export function normalizeSitePlanSectionIds(rawPlan: SitePlan): ValidatedSitePlan {
  const normalizedPages = rawPlan.pages.map((page) => {
    const usedIds = new Set<string>();
    const sections = page.sections.map((section, idx) => {
      const baseId =
        section.id && section.id.trim().length > 0
          ? section.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-')
          : `${page.slug}-${section.type}-${idx + 1}`;
      let candidate = baseId;
      let suffix = 2;
      while (usedIds.has(candidate)) {
        candidate = `${baseId}-${suffix}`;
        suffix += 1;
      }
      usedIds.add(candidate);
      return {
        ...section,
        id: candidate,
      };
    });

    return {
      ...page,
      sections,
    };
  });

  return ValidatedSitePlanSchema.parse({
    ...rawPlan,
    pages: normalizedPages,
  });
}

// ==========================================
// Stage 4: Section Props Payload Schema
// ==========================================

export const GeneratedSectionOutputSchema = z
  .object({
    sectionId: z.string().min(1),
    type: SectionTypeEnum,
    props: z.record(z.unknown()),
  })
  .strict();

export function validateGeneratedSection(
  sectionId: string,
  type: SectionType,
  props: unknown
): { valid: true; section: z.infer<typeof SectionSchema> } | { valid: false; errors: string[] } {
  const propSchema = SECTION_PROP_SCHEMAS[type];
  if (!propSchema) {
    return { valid: false, errors: [`Unsupported section type "${type}".`] };
  }

  const parsedProps = propSchema.safeParse(props);
  if (!parsedProps.success) {
    return {
      valid: false,
      errors: parsedProps.error.issues.map((i) => `${i.path.join('.') || 'props'}: ${i.message}`),
    };
  }

  const parsedSection = SectionSchema.safeParse({
    id: sectionId,
    type,
    version: 1,
    visible: true,
    props: parsedProps.data,
  });

  if (!parsedSection.success) {
    return {
      valid: false,
      errors: parsedSection.error.issues.map((i) => `${i.path.join('.') || 'section'}: ${i.message}`),
    };
  }

  return { valid: true, section: parsedSection.data };
}

export const SectionEditProposalSchema = z
  .object({
    visible: z.boolean().optional(),
    styleOverrides: z
      .object({
        surfaceStyle: z.enum(['default', 'surface', 'outlined', 'raised', 'flat', 'tinted']).optional(),
        align: z.enum(['left', 'center']).optional(),
        density: z.enum(['airy', 'balanced', 'dense']).optional(),
      })
      .strict()
      .optional(),
    props: z.record(z.unknown()).optional(),
    summary: z.string().min(1).max(200).optional(),
  })
  .strict();
export type SectionEditProposal = z.infer<typeof SectionEditProposalSchema>;

// ==========================================
// Completeness & Generation Metadata Contracts
// ==========================================

export const CompletenessCheckResultSchema = z
  .object({
    passed: z.boolean(),
    blockers: z.array(z.string()),
    warnings: z.array(z.string()),
    checkedPageCount: z.number().int().min(0),
    checkedSectionCount: z.number().int().min(0),
    ssrRendered: z.boolean(),
    qaVerdict: z.enum(['GO', 'NO-GO']),
  })
  .strict();
export type CompletenessCheckResult = z.infer<typeof CompletenessCheckResultSchema>;

export const CustomerGenerationResponseMetadataSchema = z
  .object({
    model: z.literal('server-managed'),
    promptVersion: z.string(),
    estimatedCredits: z.union([z.literal(0), z.literal(250)]),
    actualCredits: z.union([z.literal(0), z.literal(250)]),
    durationMs: z.number().nonnegative().optional(),
    isMocked: z.boolean(),
  })
  .strict();

export function sanitizeDocumentForCustomer(
  doc: WebsiteDocument,
  options: { actualCredits: 0 | 250; durationMs?: number; isMocked?: boolean }
): WebsiteDocument {
  return WebsiteDocumentSchema.parse({
    ...doc,
    generation: {
      model: 'server-managed',
      promptVersion: doc.generation.promptVersion || GENERATION_PIPELINE_VERSION,
      estimatedCredits: options.actualCredits,
      actualCredits: options.actualCredits,
      ...(options.durationMs !== undefined ? { durationMs: options.durationMs } : {}),
      isMocked: options.isMocked ?? false,
    },
  });
}

// ==========================================
// Helper to Normalize Required Pages from Profile
// ==========================================

export function normalizeRequiredPagesFromProfile(profile: BusinessProfile): string[] {
  const result = new Set<string>(MANDATORY_CORE_PAGES);
  for (const page of profile.requiredPages || []) {
    const clean = page.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (clean.length > 0 && result.size < 8) {
      result.add(clean);
    }
  }
  return Array.from(result);
}
