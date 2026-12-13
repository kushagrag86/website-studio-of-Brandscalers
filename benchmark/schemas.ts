import { z } from 'zod';
import {
  ArchetypeEnum,
  BusinessInferenceSchema,
  ConfidenceEnum,
} from '../src/engine/schemas/inference';
import { PrimaryGoalEnum } from '../src/engine/schemas/business-profile';
import { SitePlanSchema } from '../src/engine/schemas/site-plan';
import {
  SECTION_PROP_SCHEMAS,
  SectionSchema,
  SectionType,
  SectionTypeEnum,
} from '../src/engine/schemas/website-document';

export const SynthesizedBriefPromptZodSchema = z
  .object({
    schemaVersion: z.literal('1.0').default('1.0'),
    brandTone: z.string().min(3).max(200),
    primaryConversionStrategy: z.string().min(5).max(300),
    groundedFacts: z.array(z.string().min(1)).min(1),
    requiredAssetsAndLinks: z.array(z.string()),
    strictDoNotInventList: z.array(z.string().min(1)).min(3),
    copywriterPrompt: z.string().min(40).max(2500),
  })
  .strict();

export const SectionEditProposalZodSchema = z
  .object({
    applied: z.boolean(),
    refusalReason: z.string().optional(),
    styleOverrides: z
      .object({
        surfaceStyle: z.enum(['default', 'surface', 'outlined', 'raised', 'flat', 'tinted']).optional(),
        align: z.enum(['left', 'center']).optional(),
        density: z.enum(['airy', 'balanced', 'dense']).optional(),
      })
      .strict()
      .optional(),
    propsPatch: z.record(z.unknown()).default({}),
  })
  .strict();

const SafeActionJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['label', 'type', 'target', 'style'],
  properties: {
    label: { type: 'string' },
    type: { type: 'string', enum: ['internal-link', 'tel', 'mailto', 'whatsapp', 'external-link'] },
    target: { type: 'string' },
    style: { type: 'string', enum: ['primary', 'secondary', 'outline', 'ghost'] },
  },
};

export const STAGE1_UNDERSTANDING_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'primaryArchetype',
    'confidence',
    'likelyGoal',
    'customerJourney',
    'candidatePages',
    'requiredCapabilities',
    'missingHighImpactInfo',
    'contradictions',
    'recommendedQuestionIds',
  ],
  properties: {
    primaryArchetype: { type: 'string', enum: ArchetypeEnum.options },
    secondaryArchetype: { type: 'string', enum: ArchetypeEnum.options },
    confidence: { type: 'string', enum: ConfidenceEnum.options },
    likelyGoal: { type: 'string', enum: PrimaryGoalEnum.options },
    customerJourney: { type: 'string' },
    candidatePages: { type: 'array', items: { type: 'string' } },
    requiredCapabilities: { type: 'array', items: { type: 'string' } },
    missingHighImpactInfo: { type: 'array', items: { type: 'string' } },
    contradictions: { type: 'array', items: { type: 'string' } },
    recommendedQuestionIds: { type: 'array', items: { type: 'string' } },
  },
};

export const STAGE2_PROMPT_SYNTHESIS_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'schemaVersion',
    'brandTone',
    'primaryConversionStrategy',
    'groundedFacts',
    'requiredAssetsAndLinks',
    'strictDoNotInventList',
    'copywriterPrompt',
  ],
  properties: {
    schemaVersion: { type: 'string', enum: ['1.0'] },
    brandTone: { type: 'string' },
    primaryConversionStrategy: { type: 'string' },
    groundedFacts: { type: 'array', items: { type: 'string' } },
    requiredAssetsAndLinks: { type: 'array', items: { type: 'string' } },
    strictDoNotInventList: { type: 'array', items: { type: 'string' } },
    copywriterPrompt: { type: 'string' },
  },
};

export const STAGE3_SITE_PLAN_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'schemaVersion',
    'businessSummary',
    'primaryGoal',
    'designFamily',
    'preset',
    'rationale',
    'pages',
    'warnings',
  ],
  properties: {
    schemaVersion: { type: 'string', enum: ['1.0'] },
    businessSummary: { type: 'string' },
    primaryGoal: { type: 'string', enum: PrimaryGoalEnum.options },
    designFamily: { type: 'string', enum: ['local-service', 'editorial', 'modern', 'creative'] },
    preset: { type: 'string' },
    rationale: { type: 'string' },
    warnings: { type: 'array', items: { type: 'string' } },
    pages: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['slug', 'title', 'purpose', 'sections', 'primaryCta'],
        properties: {
          slug: { type: 'string' },
          title: { type: 'string' },
          purpose: { type: 'string' },
          primaryCta: {
            type: 'object',
            additionalProperties: false,
            required: ['label', 'actionType', 'target'],
            properties: {
              label: { type: 'string' },
              actionType: { type: 'string', enum: ['internal-link', 'tel', 'mailto', 'whatsapp', 'external-link'] },
              target: { type: 'string' },
            },
          },
          sections: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['type', 'purpose'],
              properties: {
                type: { type: 'string', enum: SectionTypeEnum.options },
                purpose: { type: 'string' },
                variant: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
};

const SECTION_JSON_SCHEMAS: Record<SectionType, Record<string, unknown>> = {
  'site-header': {
    type: 'object',
    additionalProperties: false,
    required: ['businessName', 'navLinks'],
    properties: {
      businessName: { type: 'string' },
      tagline: { type: 'string' },
      logoUrl: { type: 'string' },
      navLinks: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['label', 'slug'],
          properties: { label: { type: 'string' }, slug: { type: 'string' } },
        },
      },
      cta: SafeActionJsonSchema,
      phone: { type: 'string' },
    },
  },
  'hero-split': {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'lead', 'primaryCta'],
    properties: {
      eyebrow: { type: 'string' },
      title: { type: 'string' },
      lead: { type: 'string' },
      primaryCta: SafeActionJsonSchema,
      secondaryCta: SafeActionJsonSchema,
      badgeText: { type: 'string' },
      mediaUrl: { type: 'string' },
      mediaAlt: { type: 'string' },
      stats: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['value', 'label'],
          properties: { value: { type: 'string' }, label: { type: 'string' } },
        },
      },
    },
  },
  'hero-centered': {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'lead', 'primaryCta'],
    properties: {
      eyebrow: { type: 'string' },
      title: { type: 'string' },
      lead: { type: 'string' },
      primaryCta: SafeActionJsonSchema,
      secondaryCta: SafeActionJsonSchema,
      trustMarkers: { type: 'array', items: { type: 'string' } },
      backgroundVariant: { type: 'string', enum: ['default', 'surface', 'gradient'] },
    },
  },
  'service-grid': {
    type: 'object',
    additionalProperties: false,
    required: ['heading', 'services', 'columns'],
    properties: {
      eyebrow: { type: 'string' },
      heading: { type: 'string' },
      subheading: { type: 'string' },
      columns: { type: 'string', enum: ['2', '3', '4'] },
      services: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'title', 'description'],
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            badge: { type: 'string' },
            icon: { type: 'string' },
            action: SafeActionJsonSchema,
          },
        },
      },
    },
  },
  'feature-row': {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'description', 'mediaPosition'],
    properties: {
      eyebrow: { type: 'string' },
      title: { type: 'string' },
      description: { type: 'string' },
      bullets: { type: 'array', items: { type: 'string' } },
      cta: SafeActionJsonSchema,
      mediaUrl: { type: 'string' },
      mediaAlt: { type: 'string' },
      mediaPosition: { type: 'string', enum: ['left', 'right'] },
    },
  },
  'testimonial-list': {
    type: 'object',
    additionalProperties: false,
    required: ['heading', 'isDemoData', 'testimonials'],
    properties: {
      eyebrow: { type: 'string' },
      heading: { type: 'string' },
      subheading: { type: 'string' },
      isDemoData: { type: 'boolean' },
      testimonials: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'quote', 'author', 'rating', 'verified'],
          properties: {
            id: { type: 'string' },
            quote: { type: 'string' },
            author: { type: 'string' },
            roleOrContext: { type: 'string' },
            rating: { type: 'integer' },
            verified: { type: 'boolean' },
          },
        },
      },
    },
  },
  'faq-accordion': {
    type: 'object',
    additionalProperties: false,
    required: ['heading', 'items'],
    properties: {
      eyebrow: { type: 'string' },
      heading: { type: 'string' },
      subheading: { type: 'string' },
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'question', 'answer'],
          properties: {
            id: { type: 'string' },
            question: { type: 'string' },
            answer: { type: 'string' },
          },
        },
      },
    },
  },
  'gallery-grid': {
    type: 'object',
    additionalProperties: false,
    required: ['heading', 'items'],
    properties: {
      eyebrow: { type: 'string' },
      heading: { type: 'string' },
      subheading: { type: 'string' },
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'mediaUrl', 'aspectRatio'],
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            caption: { type: 'string' },
            mediaUrl: { type: 'string' },
            aspectRatio: { type: 'string', enum: ['1/1', '4/3', '16/9'] },
          },
        },
      },
    },
  },
  'call-to-action': {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'description', 'primaryCta'],
    properties: {
      eyebrow: { type: 'string' },
      title: { type: 'string' },
      description: { type: 'string' },
      primaryCta: SafeActionJsonSchema,
      secondaryCta: SafeActionJsonSchema,
      reassuranceNote: { type: 'string' },
    },
  },
  'contact-form': {
    type: 'object',
    additionalProperties: false,
    required: ['heading', 'fields', 'submitButtonText', 'isDemoMode', 'successMessage'],
    properties: {
      eyebrow: { type: 'string' },
      heading: { type: 'string' },
      subheading: { type: 'string' },
      submitButtonText: { type: 'string' },
      isDemoMode: { type: 'boolean' },
      successMessage: { type: 'string' },
      fields: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'label', 'type', 'required'],
          properties: {
            name: { type: 'string' },
            label: { type: 'string' },
            type: { type: 'string', enum: ['text', 'email', 'tel', 'textarea', 'select'] },
            required: { type: 'boolean' },
            placeholder: { type: 'string' },
            options: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  },
  'location-hours': {
    type: 'object',
    additionalProperties: false,
    required: ['heading', 'address', 'schedule', 'mapPlaceholderText'],
    properties: {
      eyebrow: { type: 'string' },
      heading: { type: 'string' },
      address: { type: 'string' },
      phone: { type: 'string' },
      email: { type: 'string' },
      mapPlaceholderText: { type: 'string' },
      schedule: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['days', 'hours'],
          properties: { days: { type: 'string' }, hours: { type: 'string' } },
        },
      },
    },
  },
  'site-footer': {
    type: 'object',
    additionalProperties: false,
    required: ['businessName', 'copyrightYear', 'links', 'demoNotice'],
    properties: {
      businessName: { type: 'string' },
      tagline: { type: 'string' },
      copyrightYear: { type: 'integer' },
      phone: { type: 'string' },
      email: { type: 'string' },
      address: { type: 'string' },
      demoNotice: { type: 'string' },
      links: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['label', 'slug'],
          properties: { label: { type: 'string' }, slug: { type: 'string' } },
        },
      },
    },
  },
};

export function getSectionResponseJsonSchema(sectionType: SectionType): Record<string, unknown> {
  return SECTION_JSON_SCHEMAS[sectionType];
}

export function getStage6EditResponseJsonSchema(sectionType: SectionType): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['applied'],
    properties: {
      applied: { type: 'boolean' },
      refusalReason: { type: 'string' },
      styleOverrides: {
        type: 'object',
        additionalProperties: false,
        properties: {
          surfaceStyle: { type: 'string', enum: ['default', 'surface', 'outlined', 'raised', 'flat', 'tinted'] },
          align: { type: 'string', enum: ['left', 'center'] },
          density: { type: 'string', enum: ['airy', 'balanced', 'dense'] },
        },
      },
      propsPatch: SECTION_JSON_SCHEMAS[sectionType],
    },
  };
}

export function validateStage1UnderstandingOutput(raw: unknown) {
  if (!raw || typeof raw !== 'object') {
    return BusinessInferenceSchema.safeParse(raw);
  }
  return BusinessInferenceSchema.safeParse({
    schemaVersion: '2.0',
    source: 'ai_fallback',
    rulesVersion: 'benchmark-ai-v1',
    ...(raw as Record<string, unknown>),
  });
}

export function validateStage2PromptOutput(raw: unknown) {
  return SynthesizedBriefPromptZodSchema.safeParse(raw);
}

export function validateStage3SitePlanOutput(raw: unknown) {
  return SitePlanSchema.safeParse(raw);
}

export function validateStage4SectionPropsOutput(sectionType: SectionType, rawProps: unknown) {
  const propResult = SECTION_PROP_SCHEMAS[sectionType].safeParse(rawProps);
  if (!propResult.success) {
    return propResult;
  }
  return SectionSchema.safeParse({
    id: `bench-${sectionType}`,
    type: sectionType,
    version: 1,
    visible: true,
    props: propResult.data as Record<string, unknown>,
  });
}
