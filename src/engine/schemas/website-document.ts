import { z } from 'zod';
import {
  validateDisplayWebsiteUrl,
  validateEmailAddress,
  validateImageUrl,
  validateInternalTarget,
  validatePhoneNumber,
  validateSafeActionTarget,
  validateWhatsappTarget,
} from '../../lib/url-safety';

/**
 * Tracks schemas that enforce centralized URL, action, or contact security policies.
 * Used by the schema-driven section AST validator so new security-tagged fields
 * are automatically enforced without maintaining manual property lists.
 */
const SECURITY_VALIDATED_SCHEMAS = new WeakSet<z.ZodTypeAny>();

function registerSecuritySchema<T extends z.ZodTypeAny>(schema: T): T {
  SECURITY_VALIDATED_SCHEMAS.add(schema);
  return schema;
}

const URL_OR_CONTACT_KEY_PATTERN = /(?:urls?|uris?|hrefs?|links?|src|websites?|phones?|emails?|whatsapps?|actions?|ctas?|slugs?)$/i;

export const SafeImageUrlSchema = registerSecuritySchema(
  z.string().min(1).superRefine((val, ctx) => {
    const result = validateImageUrl(val, { allowRelativeDemoPath: true });
    if (!result.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: result.reason,
      });
    }
  })
);

export const SafeInternalSlugSchema = registerSecuritySchema(
  z.string().min(1).superRefine((val, ctx) => {
    const res = validateInternalTarget(val);
    if (!res.valid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.reason });
    }
  })
);

export const SafePhoneOptionalSchema = registerSecuritySchema(
  z
    .string()
    .superRefine((val, ctx) => {
      if (val.trim() === '') return;
      const res = validatePhoneNumber(val);
      if (!res.valid) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.reason });
      }
    })
    .optional()
);

export const SafeEmailOptionalSchema = registerSecuritySchema(
  z
    .string()
    .superRefine((val, ctx) => {
      if (val.trim() === '') return;
      const res = validateEmailAddress(val);
      if (!res.valid) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.reason });
      }
    })
    .optional()
);

// ==========================================
// Safe Action & URL Schema
// ==========================================

export const SafeActionSchema = registerSecuritySchema(
  z
    .object({
      label: z.string().min(1).max(60),
      type: z.enum(['internal-link', 'tel', 'mailto', 'whatsapp', 'external-link']),
      target: z.string().min(1),
      style: z.enum(['primary', 'secondary', 'outline', 'ghost']).default('primary'),
    })
    .strict()
    .superRefine((val, ctx) => {
      const result = validateSafeActionTarget(val.type, val.target);
      if (!result.valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['target'],
          message: result.reason,
        });
      }
    })
);
export type SafeAction = z.infer<typeof SafeActionSchema>;

export const AssetRoleEnum = z.enum([
  'logo',
  'hero',
  'section',
  'gallery',
  'service',
  'product',
  'team',
  'background',
  'favicon',
]);
export type AssetRole = z.infer<typeof AssetRoleEnum>;

export const AssetReferenceSchema = registerSecuritySchema(
  z
    .object({
      assetId: z.string().uuid('Asset ID must be a valid UUID.'),
      role: AssetRoleEnum.optional(),
      alt: z.string().trim().max(300).optional(),
      objectPosition: z.enum(['center', 'top', 'bottom', 'left', 'right']).optional(),
    })
    .strict()
);
export type AssetReference = z.infer<typeof AssetReferenceSchema>;

// ==========================================
// 12 Core Component Prop Schemas
// ==========================================

// 1. site-header
export const SiteHeaderPropsSchema = z
  .object({
    businessName: z.string().min(1).max(80),
    tagline: z.string().max(120).optional(),
    logoUrl: SafeImageUrlSchema.optional(),
    logoAsset: AssetReferenceSchema.optional(),
    navLinks: z
      .array(
        z
          .object({
            label: z.string().min(1).max(30),
            slug: SafeInternalSlugSchema,
          })
          .strict()
      )
      .min(1)
      .max(8),
    cta: SafeActionSchema.optional(),
    phone: SafePhoneOptionalSchema,
  })
  .strict();
export type SiteHeaderProps = z.infer<typeof SiteHeaderPropsSchema>;

// 2. hero-split
export const HeroSplitPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    title: z.string().min(1).max(140),
    lead: z.string().min(1).max(400),
    primaryCta: SafeActionSchema,
    secondaryCta: SafeActionSchema.optional(),
    badgeText: z.string().max(60).optional(),
    mediaUrl: SafeImageUrlSchema.optional(),
    mediaAsset: AssetReferenceSchema.optional(),
    mediaAlt: z.string().optional(),
    stats: z
      .array(
        z
          .object({
            value: z.string().max(30),
            label: z.string().max(50),
          })
          .strict()
      )
      .max(4)
      .optional(),
  })
  .strict();
export type HeroSplitProps = z.infer<typeof HeroSplitPropsSchema>;

// 3. hero-centered
export const HeroCenteredPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    title: z.string().min(1).max(140),
    lead: z.string().min(1).max(400),
    primaryCta: SafeActionSchema,
    secondaryCta: SafeActionSchema.optional(),
    trustMarkers: z.array(z.string()).max(5).optional(),
    backgroundVariant: z.enum(['default', 'surface', 'gradient']).default('default'),
    backgroundAsset: AssetReferenceSchema.optional(),
  })
  .strict();
export type HeroCenteredProps = z.infer<typeof HeroCenteredPropsSchema>;

// 4. service-grid
export const ServiceGridPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    heading: z.string().min(1).max(120),
    subheading: z.string().max(300).optional(),
    services: z
      .array(
        z
          .object({
            id: z.string(),
            title: z.string().min(1).max(80),
            description: z.string().min(1).max(250),
            badge: z.string().max(40).optional(),
            icon: z.string().optional(),
            mediaUrl: SafeImageUrlSchema.optional(),
            mediaAsset: AssetReferenceSchema.optional(),
            action: SafeActionSchema.optional(),
          })
          .strict()
      )
      .min(1)
      .max(12),
    columns: z.enum(['2', '3', '4']).default('3'),
  })
  .strict();
export type ServiceGridProps = z.infer<typeof ServiceGridPropsSchema>;

// 5. feature-row
export const FeatureRowPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    title: z.string().min(1).max(120),
    description: z.string().min(1).max(500),
    bullets: z.array(z.string().max(120)).max(6).optional(),
    cta: SafeActionSchema.optional(),
    mediaUrl: SafeImageUrlSchema.optional(),
    mediaAsset: AssetReferenceSchema.optional(),
    mediaAlt: z.string().optional(),
    mediaPosition: z.enum(['left', 'right']).default('right'),
  })
  .strict();
export type FeatureRowProps = z.infer<typeof FeatureRowPropsSchema>;

// 6. testimonial-list
export const TestimonialListPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    heading: z.string().min(1).max(120),
    subheading: z.string().max(300).optional(),
    isDemoData: z.literal(true).default(true),
    testimonials: z
      .array(
        z
          .object({
            id: z.string(),
            quote: z.string().min(1).max(350),
            author: z.string().min(1).max(60),
            roleOrContext: z.string().max(80).optional(),
            avatarAsset: AssetReferenceSchema.optional(),
            rating: z.number().int().min(1).max(5).default(5),
            verified: z.boolean().default(false),
          })
          .strict()
      )
      .min(1)
      .max(8),
  })
  .strict();
export type TestimonialListProps = z.infer<typeof TestimonialListPropsSchema>;

// 7. faq-accordion
export const FaqAccordionPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    heading: z.string().min(1).max(120),
    subheading: z.string().max(300).optional(),
    items: z
      .array(
        z
          .object({
            id: z.string(),
            question: z.string().min(1).max(150),
            answer: z.string().min(1).max(600),
          })
          .strict()
      )
      .min(2)
      .max(12),
  })
  .strict();
export type FaqAccordionProps = z.infer<typeof FaqAccordionPropsSchema>;

// 8. gallery-grid
export const GalleryGridPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    heading: z.string().min(1).max(120),
    subheading: z.string().max(300).optional(),
    items: z
      .array(
        z
          .object({
            id: z.string(),
            title: z.string().max(60).optional(),
            caption: z.string().max(150).optional(),
            mediaUrl: SafeImageUrlSchema.optional(),
            mediaAsset: AssetReferenceSchema.optional(),
            aspectRatio: z.enum(['1/1', '4/3', '16/9']).default('4/3'),
          })
          .strict()
          .superRefine((item, ctx) => {
            if (!item.mediaUrl && !item.mediaAsset) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['mediaAsset'],
                message: 'Gallery item must specify either mediaUrl or mediaAsset.',
              });
            }
          })
      )
      .min(2)
      .max(12),
  })
  .strict();
export type GalleryGridProps = z.infer<typeof GalleryGridPropsSchema>;

// 9. call-to-action
export const CallToActionPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    title: z.string().min(1).max(120),
    description: z.string().min(1).max(350),
    primaryCta: SafeActionSchema,
    secondaryCta: SafeActionSchema.optional(),
    reassuranceNote: z.string().max(120).optional(),
  })
  .strict();
export type CallToActionProps = z.infer<typeof CallToActionPropsSchema>;

// 10. contact-form
export const ContactFormPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    heading: z.string().min(1).max(120),
    subheading: z.string().max(300).optional(),
    fields: z
      .array(
        z
          .object({
            name: z.string().regex(/^[a-zA-Z0-9_]+$/),
            label: z.string().min(1).max(50),
            type: z.enum(['text', 'email', 'tel', 'textarea', 'select']),
            required: z.boolean().default(true),
            placeholder: z.string().optional(),
            options: z.array(z.string()).optional(),
          })
          .strict()
      )
      .min(2)
      .max(8),
    submitButtonText: z.string().min(1).max(50).default('Send Message'),
    isDemoMode: z.literal(true).default(true),
    successMessage: z.string().default('Thank you! Your message has been received (Demo Mode).'),
  })
  .strict();
export type ContactFormProps = z.infer<typeof ContactFormPropsSchema>;

// 11. location-hours
export const LocationHoursPropsSchema = z
  .object({
    eyebrow: z.string().max(80).optional(),
    heading: z.string().min(1).max(120),
    address: z.string().min(1).max(200),
    phone: SafePhoneOptionalSchema,
    email: SafeEmailOptionalSchema,
    schedule: z
      .array(
        z
          .object({
            days: z.string().max(40),
            hours: z.string().max(40),
          })
          .strict()
      )
      .min(1)
      .max(7),
    mapPlaceholderText: z.string().default('Interactive Location Map (Local Preview)'),
  })
  .strict();
export type LocationHoursProps = z.infer<typeof LocationHoursPropsSchema>;

// 12. site-footer
export const SiteFooterPropsSchema = z
  .object({
    businessName: z.string().min(1).max(80),
    tagline: z.string().max(140).optional(),
    copyrightYear: z.number().int().default(new Date().getFullYear()),
    links: z
      .array(
        z
          .object({
            label: z.string().min(1).max(40),
            slug: SafeInternalSlugSchema,
          })
          .strict()
      )
      .min(1)
      .max(10),
    phone: SafePhoneOptionalSchema,
    email: SafeEmailOptionalSchema,
    address: z.string().optional(),
    demoNotice: z.string().optional(),
  })
  .strict();
export type SiteFooterProps = z.infer<typeof SiteFooterPropsSchema>;

// ==========================================
// Discriminated Section Schema & Registry Map
// ==========================================

export const SectionTypeEnum = z.enum([
  'site-header',
  'hero-split',
  'hero-centered',
  'service-grid',
  'feature-row',
  'testimonial-list',
  'faq-accordion',
  'gallery-grid',
  'call-to-action',
  'contact-form',
  'location-hours',
  'site-footer',
]);
export type SectionType = z.infer<typeof SectionTypeEnum>;

/**
 * Authoritative mapping from every registered SectionType to its strict Zod prop schema.
 * TypeScript enforces exhaustive 1:1 coverage across all SectionType members.
 */
export const SECTION_PROP_SCHEMAS: Record<SectionType, z.ZodTypeAny> = {
  'site-header': SiteHeaderPropsSchema,
  'hero-split': HeroSplitPropsSchema,
  'hero-centered': HeroCenteredPropsSchema,
  'service-grid': ServiceGridPropsSchema,
  'feature-row': FeatureRowPropsSchema,
  'testimonial-list': TestimonialListPropsSchema,
  'faq-accordion': FaqAccordionPropsSchema,
  'gallery-grid': GalleryGridPropsSchema,
  'call-to-action': CallToActionPropsSchema,
  'contact-form': ContactFormPropsSchema,
  'location-hours': LocationHoursPropsSchema,
  'site-footer': SiteFooterPropsSchema,
};

const MAX_SECURITY_TRAVERSAL_DEPTH = 64;

interface UnwrappedZodSchema {
  core: z.ZodTypeAny;
  securitySchemas: z.ZodTypeAny[];
  allowsUndefined: boolean;
  allowsNull: boolean;
  lazyCycle: boolean;
}

function unwrapZodWrappers(schema: z.ZodTypeAny): UnwrappedZodSchema {
  let current: z.ZodTypeAny = schema;
  const securitySchemas: z.ZodTypeAny[] = [];
  const visitedLazy = new Set<z.ZodTypeAny>();
  let allowsUndefined = false;
  let allowsNull = false;
  let lazyCycle = false;

  while (current) {
    if (SECURITY_VALIDATED_SCHEMAS.has(current)) {
      securitySchemas.push(current);
    }

    if (current instanceof z.ZodOptional || current instanceof z.ZodDefault) {
      allowsUndefined = true;
      current = current._def.innerType;
      continue;
    }

    if (current instanceof z.ZodNullable) {
      allowsNull = true;
      current = current._def.innerType;
      continue;
    }

    if (current instanceof z.ZodCatch || current instanceof z.ZodReadonly) {
      current = current._def.innerType;
      continue;
    }

    if (current instanceof z.ZodEffects) {
      current = current._def.schema;
      continue;
    }

    if (current instanceof z.ZodBranded) {
      current = current._def.type;
      continue;
    }

    if (current instanceof z.ZodLazy) {
      if (visitedLazy.has(current)) {
        lazyCycle = true;
        break;
      }
      visitedLazy.add(current);
      current = current._def.getter();
      continue;
    }

    break;
  }

  return { core: current, securitySchemas, allowsUndefined, allowsNull, lazyCycle };
}

function getZodSchemaTypeName(schema: z.ZodTypeAny): string {
  const def = schema._def as { typeName?: string } | undefined;
  return def?.typeName || schema.constructor?.name || 'UnknownZodType';
}

function assertSupportedSchemaGraph(
  schema: z.ZodTypeAny,
  ctx: z.RefinementCtx,
  path: Array<string | number>,
  seen: Set<z.ZodTypeAny> = new Set(),
  depth = 0
): void {
  if (depth > MAX_SECURITY_TRAVERSAL_DEPTH) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: 'Schema definition exceeded maximum traversal depth in security validator',
    });
    return;
  }

  if (seen.has(schema)) {
    return;
  }

  const { core, lazyCycle } = unwrapZodWrappers(schema);
  if (lazyCycle) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: 'Cyclic ZodLazy schema cannot be security-validated',
    });
    return;
  }

  if (seen.has(core)) {
    return;
  }
  seen.add(schema);
  seen.add(core);

  if (
    core instanceof z.ZodString ||
    core instanceof z.ZodNumber ||
    core instanceof z.ZodBoolean ||
    core instanceof z.ZodLiteral ||
    core instanceof z.ZodEnum ||
    core instanceof z.ZodNativeEnum ||
    core instanceof z.ZodNull ||
    core instanceof z.ZodUndefined
  ) {
    return;
  }

  if (core instanceof z.ZodObject) {
    if (core._def.unknownKeys === 'passthrough') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Object schemas using .passthrough() are not supported by security validation',
      });
      return;
    }
    const shape = core.shape as Record<string, z.ZodTypeAny>;
    for (const [key, childSchema] of Object.entries(shape)) {
      assertSupportedSchemaGraph(childSchema, ctx, [...path, key], seen, depth + 1);
    }
    if (core._def.catchall && !(core._def.catchall instanceof z.ZodNever)) {
      assertSupportedSchemaGraph(core._def.catchall, ctx, [...path, '*'], seen, depth + 1);
    }
    return;
  }

  if (core instanceof z.ZodArray) {
    assertSupportedSchemaGraph(core._def.type, ctx, [...path, '*'], seen, depth + 1);
    return;
  }

  if (core instanceof z.ZodTuple) {
    const items = core._def.items as z.ZodTypeAny[];
    items.forEach((itemSchema, idx) => {
      assertSupportedSchemaGraph(itemSchema, ctx, [...path, idx], seen, depth + 1);
    });
    if (core._def.rest) {
      assertSupportedSchemaGraph(core._def.rest, ctx, [...path, '*'], seen, depth + 1);
    }
    return;
  }

  if (core instanceof z.ZodRecord) {
    assertSupportedSchemaGraph(core._def.keyType, ctx, [...path, '<key>'], seen, depth + 1);
    assertSupportedSchemaGraph(core._def.valueType, ctx, [...path, '<value>'], seen, depth + 1);
    return;
  }

  if (core instanceof z.ZodMap) {
    assertSupportedSchemaGraph(core._def.keyType, ctx, [...path, '<key>'], seen, depth + 1);
    assertSupportedSchemaGraph(core._def.valueType, ctx, [...path, '<value>'], seen, depth + 1);
    return;
  }

  if (core instanceof z.ZodSet) {
    assertSupportedSchemaGraph(core._def.valueType, ctx, [...path, '*'], seen, depth + 1);
    return;
  }

  if (core instanceof z.ZodUnion) {
    const options = core._def.options as z.ZodTypeAny[];
    for (const option of options) {
      assertSupportedSchemaGraph(option, ctx, path, seen, depth + 1);
    }
    return;
  }

  if (core instanceof z.ZodDiscriminatedUnion) {
    const optionsMap = core._def.optionsMap as Map<unknown, z.ZodTypeAny>;
    for (const option of optionsMap.values()) {
      assertSupportedSchemaGraph(option, ctx, path, seen, depth + 1);
    }
    return;
  }

  if (core instanceof z.ZodIntersection) {
    assertSupportedSchemaGraph(core._def.left, ctx, path, seen, depth + 1);
    assertSupportedSchemaGraph(core._def.right, ctx, path, seen, depth + 1);
    return;
  }

  if (core instanceof z.ZodPipeline) {
    assertSupportedSchemaGraph(core._def.in, ctx, path, seen, depth + 1);
    assertSupportedSchemaGraph(core._def.out, ctx, path, seen, depth + 1);
    return;
  }

  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path,
    message: `Unsupported Zod schema type "${getZodSchemaTypeName(core)}" cannot be security-validated; fail closed`,
  });
}

function validateUntaggedSecurityString(
  propertyName: string,
  value: string,
  ctx: z.RefinementCtx,
  path: Array<string | number>
): void {
  if (!URL_OR_CONTACT_KEY_PATTERN.test(propertyName) || value.trim() === '') {
    return;
  }

  const trimmed = value.trim();
  const fallbackCheck = /phones?/i.test(propertyName)
    ? validatePhoneNumber(value)
    : /emails?/i.test(propertyName)
    ? validateEmailAddress(value)
    : /whatsapps?/i.test(propertyName)
    ? validateWhatsappTarget(value)
    : /slugs?/i.test(propertyName)
    ? validateInternalTarget(value)
    : /(?:actions?|ctas?|hrefs?|links?)$/i.test(propertyName) &&
      (trimmed.startsWith('/') || trimmed.startsWith('#'))
    ? validateInternalTarget(value)
    : validateDisplayWebsiteUrl(value);

  if (!fallbackCheck.valid) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: `Untagged security-sensitive field "${propertyName}" failed central validation: ${fallbackCheck.reason}`,
    });
  }
}

/**
 * Schema-driven security & structural validator for any component prop schema.
 * Traverses all supported Zod wrappers and containers (objects, arrays, tuples, records,
 * maps, sets, unions, discriminated unions, intersections, pipelines, lazy schemas),
 * runs registered centralized Safe* schemas, enforces .strict() unknown-key rejection,
 * applies name-based URL/contact fallback validation for untagged string fields, and
 * fails closed on unsupported schema types (e.g. ZodAny, ZodUnknown, ZodDate, ZodFunction).
 */
export function validateValueAgainstSchemaSecurity(
  schema: z.ZodTypeAny,
  value: unknown,
  ctx: z.RefinementCtx,
  path: Array<string | number>,
  propertyName?: string
): void {
  const staticIssues: z.IssueData[] = [];
  const staticCtx = {
    path: [],
    addIssue: (issue: z.IssueData) => {
      staticIssues.push(issue);
    },
  } as unknown as z.RefinementCtx;

  assertSupportedSchemaGraph(schema, staticCtx, path);
  if (staticIssues.length > 0) {
    for (const issue of staticIssues) {
      ctx.addIssue(issue);
    }
    return;
  }

  validateValueAgainstSchemaSecurityInternal(schema, value, ctx, path, propertyName, 0);
}

function validateValueAgainstSchemaSecurityInternal(
  schema: z.ZodTypeAny,
  value: unknown,
  ctx: z.RefinementCtx,
  path: Array<string | number>,
  propertyName: string | undefined,
  depth: number
): void {
  if (depth > MAX_SECURITY_TRAVERSAL_DEPTH) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: 'Input nesting exceeded maximum security validation depth',
    });
    return;
  }

  const { core, securitySchemas, allowsUndefined, allowsNull, lazyCycle } = unwrapZodWrappers(schema);

  if (lazyCycle) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path,
      message: 'Cyclic ZodLazy schema cannot be security-validated',
    });
    return;
  }

  if (value === undefined && (allowsUndefined || core instanceof z.ZodUndefined)) {
    return;
  }

  if (value === null && (allowsNull || core instanceof z.ZodNull)) {
    return;
  }

  if (securitySchemas.length > 0) {
    let failed = false;
    for (const secSchema of securitySchemas) {
      const res = secSchema.safeParse(value);
      if (!res.success) {
        failed = true;
        for (const issue of res.error.issues) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, ...issue.path],
            message: issue.message,
          });
        }
      }
    }
    if (failed) return;
    if (core instanceof z.ZodString || core instanceof z.ZodNull || core instanceof z.ZodUndefined) {
      return;
    }
  }

  if (core instanceof z.ZodPipeline) {
    validateValueAgainstSchemaSecurityInternal(core._def.in, value, ctx, path, propertyName, depth + 1);
    const inResult = core._def.in.safeParse(value);
    if (!inResult.success) {
      for (const issue of inResult.error.issues) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, ...issue.path],
          message: issue.message,
        });
      }
      return;
    }
    validateValueAgainstSchemaSecurityInternal(
      core._def.out,
      inResult.data,
      ctx,
      path,
      propertyName,
      depth + 1
    );
    return;
  }

  if (core instanceof z.ZodObject) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Expected object value',
      });
      return;
    }

    const record = value as Record<string, unknown>;
    const shape = core.shape as Record<string, z.ZodTypeAny>;
    const catchallSchema =
      core._def.catchall && !(core._def.catchall instanceof z.ZodNever) ? core._def.catchall : null;

    if (core._def.unknownKeys === 'strict') {
      for (const key of Object.keys(record)) {
        if (!(key in shape)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, key],
            message: `Unrecognized property "${key}" is not allowed on component`,
          });
        }
      }
    } else if (catchallSchema) {
      for (const key of Object.keys(record)) {
        if (!(key in shape)) {
          validateValueAgainstSchemaSecurityInternal(
            catchallSchema,
            record[key],
            ctx,
            [...path, key],
            key,
            depth + 1
          );
        }
      }
    }

    for (const [key, childSchema] of Object.entries(shape)) {
      if (key in record) {
        validateValueAgainstSchemaSecurityInternal(
          childSchema,
          record[key],
          ctx,
          [...path, key],
          key,
          depth + 1
        );
      }
    }
    return;
  }

  if (core instanceof z.ZodArray) {
    if (!Array.isArray(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Expected array value',
      });
      return;
    }
    const itemSchema = core._def.type;
    value.forEach((item, idx) => {
      validateValueAgainstSchemaSecurityInternal(
        itemSchema,
        item,
        ctx,
        [...path, idx],
        propertyName,
        depth + 1
      );
    });
    return;
  }

  if (core instanceof z.ZodTuple) {
    if (!Array.isArray(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Expected tuple value',
      });
      return;
    }
    const items = core._def.items as z.ZodTypeAny[];
    items.forEach((itemSchema, idx) => {
      if (idx < value.length) {
        validateValueAgainstSchemaSecurityInternal(
          itemSchema,
          value[idx],
          ctx,
          [...path, idx],
          propertyName,
          depth + 1
        );
      }
    });
    if (value.length > items.length) {
      const restSchema = core._def.rest as z.ZodTypeAny | null;
      for (let idx = items.length; idx < value.length; idx += 1) {
        if (restSchema) {
          validateValueAgainstSchemaSecurityInternal(
            restSchema,
            value[idx],
            ctx,
            [...path, idx],
            propertyName,
            depth + 1
          );
        } else {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...path, idx],
            message: `Unexpected tuple element at index ${idx}`,
          });
        }
      }
    }
    return;
  }

  if (core instanceof z.ZodRecord) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Expected record object value',
      });
      return;
    }
    const keySchema = core._def.keyType as z.ZodTypeAny;
    const valueSchema = core._def.valueType as z.ZodTypeAny;
    for (const [entryKey, entryValue] of Object.entries(value as Record<string, unknown>)) {
      validateValueAgainstSchemaSecurityInternal(
        keySchema,
        entryKey,
        ctx,
        [...path, entryKey],
        undefined,
        depth + 1
      );
      const childPropName = URL_OR_CONTACT_KEY_PATTERN.test(entryKey) ? entryKey : propertyName;
      validateValueAgainstSchemaSecurityInternal(
        valueSchema,
        entryValue,
        ctx,
        [...path, entryKey],
        childPropName,
        depth + 1
      );
    }
    return;
  }

  if (core instanceof z.ZodMap) {
    if (!(value instanceof Map)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Expected Map value',
      });
      return;
    }
    const keySchema = core._def.keyType as z.ZodTypeAny;
    const valueSchema = core._def.valueType as z.ZodTypeAny;
    for (const [entryKey, entryValue] of value.entries()) {
      const pathKey = String(entryKey);
      validateValueAgainstSchemaSecurityInternal(
        keySchema,
        entryKey,
        ctx,
        [...path, pathKey],
        undefined,
        depth + 1
      );
      const childPropName =
        typeof entryKey === 'string' && URL_OR_CONTACT_KEY_PATTERN.test(entryKey)
          ? entryKey
          : propertyName;
      validateValueAgainstSchemaSecurityInternal(
        valueSchema,
        entryValue,
        ctx,
        [...path, pathKey],
        childPropName,
        depth + 1
      );
    }
    return;
  }

  if (core instanceof z.ZodSet) {
    if (!(value instanceof Set)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Expected Set value',
      });
      return;
    }
    const itemSchema = core._def.valueType as z.ZodTypeAny;
    let idx = 0;
    for (const item of value.values()) {
      validateValueAgainstSchemaSecurityInternal(
        itemSchema,
        item,
        ctx,
        [...path, idx],
        propertyName,
        depth + 1
      );
      idx += 1;
    }
    return;
  }

  if (core instanceof z.ZodDiscriminatedUnion) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Expected object value for discriminated union',
      });
      return;
    }
    const discriminator = core._def.discriminator as string;
    const discriminatorValue = (value as Record<string, unknown>)[discriminator];
    const optionsMap = core._def.optionsMap as Map<unknown, z.ZodTypeAny>;
    const matchedOption = optionsMap.get(discriminatorValue);
    if (!matchedOption) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...path, discriminator],
        message: `Invalid discriminator value for "${discriminator}"`,
      });
      return;
    }
    validateValueAgainstSchemaSecurityInternal(
      matchedOption,
      value,
      ctx,
      path,
      propertyName,
      depth + 1
    );
    return;
  }

  if (core instanceof z.ZodUnion) {
    const options = core._def.options as z.ZodTypeAny[];
    let bestBranchIssues: z.IssueData[] | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (const option of options) {
      const branchIssues: z.IssueData[] = [];
      const branchCtx = {
        path: [],
        addIssue: (issue: z.IssueData) => {
          branchIssues.push(issue);
        },
      } as unknown as z.RefinementCtx;

      validateValueAgainstSchemaSecurityInternal(
        option,
        value,
        branchCtx,
        path,
        propertyName,
        depth + 1
      );

      if (branchIssues.length === 0) {
        return;
      }

      const maxIssueDepth = branchIssues.reduce(
        (max, issue) => Math.max(max, (issue.path ?? path).length),
        path.length
      );
      const hasNonTypeFailure = branchIssues.some(
        (issue) => typeof issue.message === 'string' && !issue.message.startsWith('Expected ')
      );
      const score = maxIssueDepth * 100 + (hasNonTypeFailure ? 50 : 0) - branchIssues.length;
      if (score > bestScore) {
        bestScore = score;
        bestBranchIssues = branchIssues;
      }
    }

    if (bestBranchIssues) {
      for (const issue of bestBranchIssues) {
        ctx.addIssue(issue);
      }
    }
    return;
  }

  if (core instanceof z.ZodIntersection) {
    validateValueAgainstSchemaSecurityInternal(
      core._def.left,
      value,
      ctx,
      path,
      propertyName,
      depth + 1
    );
    validateValueAgainstSchemaSecurityInternal(
      core._def.right,
      value,
      ctx,
      path,
      propertyName,
      depth + 1
    );
    return;
  }

  if (core instanceof z.ZodString) {
    if (typeof value !== 'string') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Expected string value',
      });
      return;
    }
    if (propertyName) {
      validateUntaggedSecurityString(propertyName, value, ctx, path);
    }
    return;
  }

  if (
    core instanceof z.ZodNumber ||
    core instanceof z.ZodBoolean ||
    core instanceof z.ZodLiteral ||
    core instanceof z.ZodEnum ||
    core instanceof z.ZodNativeEnum ||
    core instanceof z.ZodNull ||
    core instanceof z.ZodUndefined
  ) {
    const primitiveCheck = core.safeParse(value);
    if (!primitiveCheck.success) {
      for (const issue of primitiveCheck.error.issues) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, ...issue.path],
          message: `Expected ${getZodSchemaTypeName(core)} value: ${issue.message}`,
        });
      }
    }
    return;
  }

  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path,
    message: `Unsupported Zod schema type "${getZodSchemaTypeName(core)}" cannot be security-validated; fail closed`,
  });
}

export const SectionSchema = z
  .object({
    id: z.string().min(1),
    type: SectionTypeEnum,
    version: z.number().int().default(1),
    visible: z.boolean().default(true),
    styleOverrides: z
      .object({
        surfaceStyle: z.enum(['default', 'surface', 'outlined', 'raised', 'flat', 'tinted']).optional(),
        align: z.enum(['left', 'center']).optional(),
        density: z.enum(['airy', 'balanced', 'dense']).optional(),
      })
      .optional(),
    props: z.record(z.unknown()),
  })
  .superRefine((section, ctx) => {
    const authoritativeSchema = SECTION_PROP_SCHEMAS[section.type];
    if (!authoritativeSchema) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['type'],
        message: `Unsupported component type: ${section.type}`,
      });
      return;
    }

    validateValueAgainstSchemaSecurity(authoritativeSchema, section.props, ctx, ['props']);
  });
export type Section = z.infer<typeof SectionSchema>;

// ==========================================
// Page & Document Schema
// ==========================================

export const PageSchema = z.object({
  id: z.string().min(1),
  slug: z.string().regex(/^[a-z0-9-]+$/, 'Slug must be lower-case alphanumeric with hyphens'),
  title: z.string().min(1).max(80),
  purpose: z.string().max(200),
  seo: z.object({
    title: z.string().min(1).max(100),
    description: z.string().min(1).max(200),
  }),
  sections: z.array(SectionSchema).min(1, 'Page must contain at least one section'),
});
export type Page = z.infer<typeof PageSchema>;

export const DesignTokensSchema = z.object({
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  ink: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  bg: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  surface: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  footerBg: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  font: z.string(),
  headWeight: z.enum(['400', '500', '600', '700', '800']).default('700'),
  headCase: z.enum(['normal', 'uppercase']).default('normal'),
  radius: z.enum(['sharp', 'soft', 'rounded', 'round']).default('soft'),
  buttons: z.enum(['solid', 'outline', 'pill', 'underline']).default('solid'),
  surface_style: z.enum(['flat', 'outlined', 'raised', 'tinted']).default('outlined'),
  images: z.enum(['follow', 'square', 'arch', 'circle']).default('follow'),
  density: z.enum(['airy', 'balanced', 'dense']).default('balanced'),
  align: z.enum(['center', 'left']).default('center'),
  motion: z.enum(['none', 'reveal', 'lift']).default('none'),
  mode: z.enum(['light', 'dark']).default('light'),
});
export type DesignTokens = z.infer<typeof DesignTokensSchema>;

export const WebsiteDocumentSchema = z.object({
  schemaVersion: z.literal('1.0').default('1.0'),
  projectId: z.string().min(1),
  businessProfileId: z.string().min(1),
  design: z.object({
    family: z.enum(['local-service', 'editorial', 'modern', 'creative']),
    preset: z.string(),
    tokens: DesignTokensSchema,
  }),
  brandAssets: z
    .object({
      logoAsset: AssetReferenceSchema.optional(),
      faviconAsset: AssetReferenceSchema.optional(),
    })
    .strict()
    .optional(),
  pages: z.array(PageSchema).min(3, 'Website must contain at least 3 pages (e.g. Home, About, Services, Contact)'),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  generation: z.object({
    model: z.string(),
    promptVersion: z.string().default('v1.0'),
    estimatedCredits: z.number().int().min(0).max(250),
    actualCredits: z.number().int().min(0).max(250),
    durationMs: z.number().optional(),
    isMocked: z.boolean().default(false),
  }),
});
export type WebsiteDocument = z.infer<typeof WebsiteDocumentSchema>;

function collectAssetRefsRecursive(value: unknown, ids: Set<string>): void {
  if (!value || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectAssetRefsRecursive(item, ids);
    }
    return;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.assetId === 'string' && obj.assetId.trim().length > 0) {
    ids.add(obj.assetId.trim());
  }
  for (const child of Object.values(obj)) {
    if (child && typeof child === 'object') {
      collectAssetRefsRecursive(child, ids);
    }
  }
}

export function extractAssetIdsFromWebsiteDocument(document: WebsiteDocument): string[] {
  const ids = new Set<string>();
  collectAssetRefsRecursive(document.brandAssets, ids);
  for (const page of document.pages) {
    for (const section of page.sections) {
      collectAssetRefsRecursive(section.props, ids);
    }
  }
  return Array.from(ids);
}

// Validate section props against the authoritative component schema
export function validateSectionProps(type: SectionType, props: unknown): z.SafeParseReturnType<unknown, any> {
  const schema = SECTION_PROP_SCHEMAS[type];
  if (!schema) {
    return {
      success: false as const,
      error: new z.ZodError([
        {
          code: z.ZodIssueCode.custom,
          path: ['type'],
          message: `Unsupported component type: ${type}`,
        },
      ]),
    };
  }
  return schema.safeParse(props);
}
