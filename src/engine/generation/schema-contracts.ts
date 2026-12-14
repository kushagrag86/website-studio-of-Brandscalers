import { Type, type Schema } from '@google/genai';
import { z } from 'zod';
import {
  SECTION_PROP_SCHEMAS,
  type SectionType,
} from '../schemas/website-document';
import {
  BusinessUnderstandingSchema,
  GenerationBriefSchema,
  SectionEditProposalSchema,
  ValidatedSitePlanSchema,
} from './schemas';

export type GenerationContractStage =
  | 'stage1_understanding'
  | 'stage2_prompt_synthesis'
  | 'stage3_site_planning'
  | 'stage4_section_generation'
  | 'repair'
  | 'edit';

export interface SchemaContract {
  stage: GenerationContractStage;
  responseSchema: Schema;
  contractText: string;
}

const MAX_ZOD_TRAVERSAL_DEPTH = 24;

interface UnwrapResult {
  inner: z.ZodTypeAny;
  isOptional: boolean;
  isNullable: boolean;
  hasDefault: boolean;
  defaultValue?: unknown;
  descriptions: string[];
  constraints: string[];
}

const PATH_GUIDANCE_HINTS: Record<string, string> = {
  'primaryCta.target':
    'Functional action target matching actionType/type: lowercase page slug (or #section) for internal-link; verified digits phone (no tel:) for tel; verified email (no mailto:) for mailto; verified phone/https://wa.me URL for whatsapp; valid https URL for external-link.',
  'secondaryCta.target':
    'Functional action target matching actionType/type; omit secondaryCta completely if unused.',
  'cta.target':
    'Functional action target matching type: allowed nav slug for internal-link; verified phone for tel; verified email for mailto; verified phone/wa.me for whatsapp; valid https URL for external-link.',
  'action.target':
    'Functional action target matching type: allowed nav slug for internal-link; verified phone for tel; verified email for mailto; verified phone/wa.me for whatsapp; valid https URL for external-link.',
  phone:
    'Canonical telephone string with 7-15 digits (no tel: prefix). Omit completely if no verified phone exists.',
  email:
    'Canonical email address (no mailto: prefix). Omit completely if no verified email exists.',
  website:
    'Valid public http/https URL from verified profile. Omit completely if unknown.',
  logoUrl:
    'Verified safe image URL (https:// or /demo/...). Never invent stock or placeholder URLs; omit completely if unprovided.',
  mediaUrl:
    'Verified safe image URL (https:// or /demo/...). Never invent stock or placeholder URLs; omit completely if unprovided.',
  mediaAsset:
    'Verified uploaded customer asset reference `{ assetId: uuid, role?, alt?, objectPosition? }` from input assets only; omit completely if unprovided.',
  logoAsset:
    'Verified uploaded customer asset reference `{ assetId: uuid, role?, alt?, objectPosition? }` from input assets only; omit completely if unprovided.',
  backgroundAsset:
    'Verified uploaded customer asset reference `{ assetId: uuid, role?, alt?, objectPosition? }` from input assets only; omit completely if unprovided.',
  avatarAsset:
    'Verified uploaded customer asset reference `{ assetId: uuid, role?, alt?, objectPosition? }` from input assets only; omit completely if unprovided.',
  'verifiedFacts.proofPoints':
    'Only verified customer proof points supplied in input; empty array [] if none.',
  'verifiedFacts.differentiators':
    'Differentiators supplied in input profile; empty array [] if none.',
  requiredPages:
    'Array of 4-8 lowercase URL-safe slugs matching ^[a-z0-9-]+$; must always include home, about, services, contact.',
  navLinks:
    'Array of 1-8 navigation links using only verified allowed site page slugs.',
  isDemoMode:
    'Boolean true (must never be false).',
  isDemoData:
    'Boolean true (must never be false).',
  columns:
    'String literal "2", "3", or "4" (string, not integer).',
};

function getZodDefTypeName(schema: z.ZodTypeAny): string | undefined {
  return (schema._def as { typeName?: string } | undefined)?.typeName;
}

function unwrapZodSchema(schema: z.ZodTypeAny): UnwrapResult {
  let current: z.ZodTypeAny = schema;
  let isOptional = false;
  let isNullable = false;
  let hasDefault = false;
  let defaultValue: unknown;
  const descriptions: string[] = [];
  const constraints: string[] = [];

  for (let depth = 0; depth < MAX_ZOD_TRAVERSAL_DEPTH; depth++) {
    if (current.description && !descriptions.includes(current.description)) {
      descriptions.push(current.description);
    }

    const typeName = getZodDefTypeName(current);
    const def = current._def as Record<string, unknown>;

    if (typeName === z.ZodFirstPartyTypeKind.ZodOptional) {
      isOptional = true;
      current = def.innerType as z.ZodTypeAny;
      continue;
    }

    if (typeName === z.ZodFirstPartyTypeKind.ZodNullable) {
      isNullable = true;
      current = def.innerType as z.ZodTypeAny;
      continue;
    }

    if (typeName === z.ZodFirstPartyTypeKind.ZodDefault) {
      isOptional = true;
      hasDefault = true;
      try {
        defaultValue = (def.defaultValue as () => unknown)();
      } catch {
        defaultValue = undefined;
      }
      if (defaultValue !== undefined) {
        constraints.push(`default=${JSON.stringify(defaultValue)}`);
      }
      current = def.innerType as z.ZodTypeAny;
      continue;
    }

    if (typeName === z.ZodFirstPartyTypeKind.ZodEffects) {
      constraints.push('validated');
      current = def.schema as z.ZodTypeAny;
      continue;
    }

    if (typeName === z.ZodFirstPartyTypeKind.ZodReadonly) {
      current = def.innerType as z.ZodTypeAny;
      continue;
    }

    break;
  }

  return {
    inner: current,
    isOptional,
    isNullable,
    hasDefault,
    defaultValue,
    descriptions,
    constraints,
  };
}

function collectStringConstraints(checks: Array<Record<string, unknown>>): string[] {
  const notes: string[] = [];
  for (const check of checks) {
    if (check.kind === 'min' && typeof check.value === 'number') {
      notes.push(`minLength=${check.value}`);
    } else if (check.kind === 'max' && typeof check.value === 'number') {
      notes.push(`maxLength=${check.value}`);
    } else if (check.kind === 'regex' && check.regex instanceof RegExp) {
      notes.push(`pattern=${check.regex.source}`);
    } else if (check.kind === 'uuid') {
      notes.push('format=uuid');
    } else if (check.kind === 'email') {
      notes.push('format=email');
    } else if (check.kind === 'url') {
      notes.push('format=url');
    }
  }
  return notes;
}

function resolvePathGuidance(pathSegments: string[]): string | undefined {
  if (pathSegments.length === 0) return undefined;
  const fullPath = pathSegments.join('.');
  if (PATH_GUIDANCE_HINTS[fullPath]) return PATH_GUIDANCE_HINTS[fullPath];
  const lastTwo = pathSegments.slice(-2).join('.');
  if (PATH_GUIDANCE_HINTS[lastTwo]) return PATH_GUIDANCE_HINTS[lastTwo];
  const lastOne = pathSegments[pathSegments.length - 1];
  if (lastOne && PATH_GUIDANCE_HINTS[lastOne]) return PATH_GUIDANCE_HINTS[lastOne];
  return undefined;
}

function buildDescription(
  pathSegments: string[],
  unwrapped: UnwrapResult,
  extraNotes: string[]
): string | undefined {
  const parts: string[] = [...unwrapped.descriptions];
  const guidance = resolvePathGuidance(pathSegments);
  if (guidance) parts.push(guidance);

  for (const note of extraNotes) {
    if (note && !parts.includes(note)) {
      parts.push(note);
    }
  }
  for (const constraint of unwrapped.constraints) {
    if (constraint !== 'validated' && !parts.includes(constraint)) {
      parts.push(constraint);
    }
  }
  if (unwrapped.isOptional && !unwrapped.hasDefault && !unwrapped.isNullable) {
    parts.push('Optional field: omit key completely when unused or unknown (do not output null).');
  }

  return parts.length > 0 ? parts.join(' ') : undefined;
}

export interface ZodToGeminiOptions {
  depth?: number;
  path?: string[];
  /** Optional custom literal constraint hint on root fields, e.g. sectionId or type */
  rootKeyOverrides?: Record<string, string>;
}

/**
 * Compiles an authoritative Zod schema into an OpenAPI-compatible @google/genai `Schema`
 * without altering `.strict()` validation on parse or weakening schema rules.
 */
export function zodToGeminiSchema(
  zodSchema: z.ZodTypeAny,
  options: ZodToGeminiOptions = {}
): Schema {
  const depth = options.depth ?? 0;
  const pathSegments = options.path ?? [];
  if (depth > MAX_ZOD_TRAVERSAL_DEPTH) {
    throw new Error(`Exceeded maximum Zod schema conversion depth at "${pathSegments.join('.')}".`);
  }

  const unwrapped = unwrapZodSchema(zodSchema);
  const inner = unwrapped.inner;
  const typeName = getZodDefTypeName(inner);
  const def = inner._def as Record<string, unknown>;

  if (typeName === z.ZodFirstPartyTypeKind.ZodObject) {
    const objectSchema = inner as z.ZodObject<z.ZodRawShape>;
    const shape = objectSchema.shape;
    const keys = Object.keys(shape);
    if (keys.length === 0) {
      throw new Error(
        `Cannot compile empty ZodObject to Gemini responseSchema at "${pathSegments.join('.') || 'root'}".`
      );
    }

    const properties: Record<string, Schema> = {};
    const required: string[] = [];

    for (const key of keys) {
      const childSchema = shape[key];
      const childUnwrapped = unwrapZodSchema(childSchema);
      const childGeminiSchema = zodToGeminiSchema(childSchema, {
        depth: depth + 1,
        path: [...pathSegments, key],
        rootKeyOverrides: options.rootKeyOverrides,
      });

      if (pathSegments.length === 0 && options.rootKeyOverrides?.[key]) {
        const extra = options.rootKeyOverrides[key];
        childGeminiSchema.description = childGeminiSchema.description
          ? `${extra} ${childGeminiSchema.description}`
          : extra;
      }

      properties[key] = childGeminiSchema;
      if (!childUnwrapped.isOptional) {
        required.push(key);
      }
    }

    const description = buildDescription(pathSegments, unwrapped, []);
    return {
      type: Type.OBJECT,
      properties,
      propertyOrdering: keys,
      ...(required.length > 0 ? { required } : {}),
      nullable: unwrapped.isNullable ? true : false,
      ...(description ? { description } : {}),
    };
  }

  if (typeName === z.ZodFirstPartyTypeKind.ZodArray) {
    const arraySchema = inner as z.ZodArray<z.ZodTypeAny>;
    const minItems = arraySchema._def.minLength?.value;
    const maxItems = arraySchema._def.maxLength?.value;
    const notes: string[] = [];
    if (typeof minItems === 'number') notes.push(`minItems=${minItems}`);
    if (typeof maxItems === 'number') notes.push(`maxItems=${maxItems}`);

    const itemSchema = zodToGeminiSchema(arraySchema._def.type, {
      depth: depth + 1,
      path: [...pathSegments, '[]'],
      rootKeyOverrides: options.rootKeyOverrides,
    });
    const description = buildDescription(pathSegments, unwrapped, notes);

    return {
      type: Type.ARRAY,
      items: itemSchema,
      ...(typeof minItems === 'number' ? { minItems: String(minItems) } : {}),
      ...(typeof maxItems === 'number' ? { maxItems: String(maxItems) } : {}),
      nullable: unwrapped.isNullable ? true : false,
      ...(description ? { description } : {}),
    };
  }

  if (typeName === z.ZodFirstPartyTypeKind.ZodEnum) {
    const values = [...(def.values as string[])];
    const description = buildDescription(pathSegments, unwrapped, [
      `Allowed enum values: ${values.join(' | ')}.`,
    ]);
    return {
      type: Type.STRING,
      format: 'enum',
      enum: values,
      nullable: unwrapped.isNullable ? true : false,
      ...(description ? { description } : {}),
    };
  }

  if (typeName === z.ZodFirstPartyTypeKind.ZodLiteral) {
    const literalValue = def.value;
    if (typeof literalValue === 'string') {
      const description = buildDescription(pathSegments, unwrapped, [
        `Exact literal string "${literalValue}".`,
      ]);
      return {
        type: Type.STRING,
        format: 'enum',
        enum: [literalValue],
        nullable: unwrapped.isNullable ? true : false,
        ...(description ? { description } : {}),
      };
    }
    if (typeof literalValue === 'boolean') {
      const description = buildDescription(pathSegments, unwrapped, [
        `Exact literal boolean ${String(literalValue)}.`,
      ]);
      return {
        type: Type.BOOLEAN,
        nullable: unwrapped.isNullable ? true : false,
        ...(description ? { description } : {}),
      };
    }
    if (typeof literalValue === 'number') {
      const description = buildDescription(pathSegments, unwrapped, [
        `Exact literal number ${String(literalValue)}.`,
      ]);
      return {
        type: Number.isInteger(literalValue) ? Type.INTEGER : Type.NUMBER,
        minimum: literalValue,
        maximum: literalValue,
        nullable: unwrapped.isNullable ? true : false,
        ...(description ? { description } : {}),
      };
    }
  }

  if (typeName === z.ZodFirstPartyTypeKind.ZodString) {
    const checks = Array.isArray(def.checks)
      ? (def.checks as Array<Record<string, unknown>>)
      : [];
    const notes = collectStringConstraints(checks);
    const description = buildDescription(pathSegments, unwrapped, notes);
    return {
      type: Type.STRING,
      nullable: unwrapped.isNullable ? true : false,
      ...(description ? { description } : {}),
    };
  }

  if (typeName === z.ZodFirstPartyTypeKind.ZodNumber) {
    const checks = Array.isArray(def.checks)
      ? (def.checks as Array<Record<string, unknown>>)
      : [];
    let isInt = false;
    let minimum: number | undefined;
    let maximum: number | undefined;

    for (const check of checks) {
      if (check.kind === 'int') isInt = true;
      if (check.kind === 'min' && typeof check.value === 'number') minimum = check.value;
      if (check.kind === 'max' && typeof check.value === 'number') maximum = check.value;
    }

    const notes: string[] = [];
    if (minimum !== undefined) notes.push(`min=${minimum}`);
    if (maximum !== undefined) notes.push(`max=${maximum}`);
    const description = buildDescription(pathSegments, unwrapped, notes);

    return {
      type: isInt ? Type.INTEGER : Type.NUMBER,
      ...(minimum !== undefined ? { minimum } : {}),
      ...(maximum !== undefined ? { maximum } : {}),
      nullable: unwrapped.isNullable ? true : false,
      ...(description ? { description } : {}),
    };
  }

  if (typeName === z.ZodFirstPartyTypeKind.ZodBoolean) {
    const description = buildDescription(pathSegments, unwrapped, []);
    return {
      type: Type.BOOLEAN,
      nullable: unwrapped.isNullable ? true : false,
      ...(description ? { description } : {}),
    };
  }

  if (typeName === z.ZodFirstPartyTypeKind.ZodUnion || typeName === z.ZodFirstPartyTypeKind.ZodDiscriminatedUnion) {
    const rawOptions = Array.isArray(def.options)
      ? (def.options as z.ZodTypeAny[])
      : def.options instanceof Map
        ? Array.from((def.options as Map<unknown, z.ZodTypeAny>).values())
        : [];
    if (rawOptions.length === 0) {
      throw new Error(`Empty ZodUnion at "${pathSegments.join('.')}".`);
    }
    const nonNullOptions = rawOptions.filter(
      (opt) => getZodDefTypeName(unwrapZodSchema(opt).inner) !== z.ZodFirstPartyTypeKind.ZodNull
    );
    const hasNullOption = nonNullOptions.length < rawOptions.length || unwrapped.isNullable;

    if (nonNullOptions.length === 1) {
      const single = zodToGeminiSchema(nonNullOptions[0], {
        depth: depth + 1,
        path: pathSegments,
        rootKeyOverrides: options.rootKeyOverrides,
      });
      if (hasNullOption) single.nullable = true;
      return single;
    }

    const description = buildDescription(pathSegments, unwrapped, []);
    return {
      anyOf: nonNullOptions.map((opt) =>
        zodToGeminiSchema(opt, {
          depth: depth + 1,
          path: pathSegments,
          rootKeyOverrides: options.rootKeyOverrides,
        })
      ),
      ...(hasNullOption ? { nullable: true } : {}),
      ...(description ? { description } : {}),
    };
  }

  if (typeName === z.ZodFirstPartyTypeKind.ZodRecord) {
    throw new Error(
      `Unsupported ZodRecord in Gemini responseSchema at "${pathSegments.join('.') || 'root'}". Specialize the object schema instead.`
    );
  }

  throw new Error(
    `Unsupported Zod schema kind "${typeName || 'unknown'}" at "${pathSegments.join('.') || 'root'}".`
  );
}

/**
 * Generates an explicit, human-and-model-readable structural JSON contract summary
 * directly from the compiled Schema + Zod metadata so instructions and responseSchema agree.
 */
export function formatGeminiSchemaAsContractText(
  schema: Schema,
  indent = 0,
  fieldName?: string
): string {
  const pad = '  '.repeat(indent);
  const labelPrefix = fieldName ? `${pad}${fieldName}: ` : pad;

  if (schema.anyOf && schema.anyOf.length > 0) {
    const rendered = schema.anyOf
      .map((sub) => formatGeminiSchemaAsContractText(sub, 0).trim())
      .join(' | ');
    const note = schema.description ? ` // ${schema.description}` : '';
    return `${labelPrefix}${rendered}${note}`;
  }

  if (schema.type === Type.OBJECT && schema.properties) {
    const reqSet = new Set(schema.required ?? []);
    const keys = schema.propertyOrdering ?? Object.keys(schema.properties);
    const headerNote = schema.description ? ` // ${schema.description}` : '';
    const lines: string[] = [`${labelPrefix}{${headerNote}`];
    for (const key of keys) {
      const child = schema.properties[key];
      const optMark = reqSet.has(key) ? '' : '?';
      lines.push(formatGeminiSchemaAsContractText(child, indent + 1, `"${key}"${optMark}`));
    }
    lines.push(`${pad}}`);
    return lines.join('\n');
  }

  if (schema.type === Type.ARRAY && schema.items) {
    const bounds: string[] = [];
    if (schema.minItems !== undefined) bounds.push(`min=${schema.minItems}`);
    if (schema.maxItems !== undefined) bounds.push(`max=${schema.maxItems}`);
    const boundStr = bounds.length > 0 ? `[${bounds.join(',')}] ` : '';

    if (schema.items.type === Type.OBJECT && schema.items.properties) {
      const renderedItem = formatGeminiSchemaAsContractText(schema.items, indent + 1).trimStart();
      const note = schema.description ? ` // ${schema.description}` : '';
      return `${labelPrefix}Array<${boundStr}{\n${renderedItem.replace(/^\{[^\n]*\n?/, '')} >${note}`;
    }

    const itemInline = formatGeminiSchemaAsContractText(schema.items, 0).trim();
    const note = schema.description ? ` // ${schema.description}` : '';
    return `${labelPrefix}Array<${boundStr}${itemInline}>${note}`;
  }

  let primitive = (schema.type || 'ANY').toLowerCase();
  if (schema.enum && schema.enum.length > 0) {
    primitive = schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  }
  const nullableStr = schema.nullable ? ' | null' : '';
  const desc = schema.description ? ` // ${schema.description}` : '';
  return `${labelPrefix}${primitive}${nullableStr}${desc}`;
}

export function buildStage4SectionEnvelopeZodSchema(sectionType: SectionType): z.ZodTypeAny {
  const propsSchema = SECTION_PROP_SCHEMAS[sectionType];
  if (!propsSchema) {
    throw new Error(`Unsupported section type "${sectionType}" for Stage 4 contract.`);
  }
  return z
    .object({
      sectionId: z.string().min(1),
      type: z.literal(sectionType),
      props: propsSchema,
    })
    .strict();
}

export function buildEditProposalZodSchemaForSection(sectionType: SectionType): z.ZodTypeAny {
  const propsSchema = SECTION_PROP_SCHEMAS[sectionType];
  if (!propsSchema) {
    throw new Error(`Unsupported section type "${sectionType}" for Edit contract.`);
  }
  const partialProps = (propsSchema as z.ZodObject<z.ZodRawShape>).partial().strict();
  return SectionEditProposalSchema.extend({
    props: partialProps.optional(),
  }).strict();
}

export function getStageSchemaContract(
  stage: 'stage1_understanding' | 'stage2_prompt_synthesis' | 'stage3_site_planning'
): SchemaContract {
  const schemaMap = {
    stage1_understanding: BusinessUnderstandingSchema,
    stage2_prompt_synthesis: GenerationBriefSchema,
    stage3_site_planning: ValidatedSitePlanSchema,
  } as const;

  const zodSchema = schemaMap[stage];
  const responseSchema = zodToGeminiSchema(zodSchema);
  const structure = formatGeminiSchemaAsContractText(responseSchema);

  const stageRules =
    stage === 'stage1_understanding'
      ? [
          '- Return ONLY a single valid JSON object matching the exact keys above.',
          '- Do not add unexpected top-level or nested keys; omit optional keys instead of setting null.',
          '- schemaVersion must be "1.0". requiredPages must have 4-8 lowercase ^[a-z0-9-]+$ slugs including home, about, services, contact.',
        ]
      : stage === 'stage2_prompt_synthesis'
        ? [
            '- Return ONLY a single valid JSON object matching the exact keys above.',
            '- Notice primaryCta and secondaryCta use key "actionType" (NOT "type").',
            '- Do not add unexpected keys; omit optional keys instead of setting null.',
            '- visualDirection.family must match one of local-service | editorial | modern | creative.',
          ]
        : [
            '- Return ONLY a single valid JSON object matching the exact keys above.',
            '- Every page in pages[] uses "primaryCta" with key "actionType" (NOT "type").',
            '- Every section in pages[].sections[] MUST include unique non-empty "id", valid "type", and "purpose".',
            '- Omit unknown optional keys instead of setting null.',
          ];

  const contractText = [
    `JSON OUTPUT CONTRACT (${stage}):`,
    ...stageRules,
    'Exact JSON structure (keys marked with ? are optional and may be omitted):',
    structure,
  ].join('\n');

  return {
    stage,
    responseSchema,
    contractText,
  };
}

export function getSectionSchemaContract(
  sectionType: SectionType,
  options?: { sectionId?: string; isRepair?: boolean }
): SchemaContract {
  const envelopeSchema = buildStage4SectionEnvelopeZodSchema(sectionType);
  const responseSchema = zodToGeminiSchema(envelopeSchema, {
    rootKeyOverrides: {
      ...(options?.sectionId
        ? { sectionId: `Must be "${options.sectionId}".` }
        : {}),
      type: `Must be exact string "${sectionType}".`,
    },
  });
  const structure = formatGeminiSchemaAsContractText(responseSchema);

  const sectionSpecificRules: string[] = [
    `- Return ONLY a single JSON object { "sectionId": "${options?.sectionId || '<planned-section-id>'}", "type": "${sectionType}", "props": { ... } }.`,
    '- Do NOT add any extra keys inside root or props (strict schema enforcement). Omit optional keys instead of using null.',
    '- All CTA/action objects inside props use key "type" (NOT "actionType") with optional "style" ("primary"|"secondary"|"outline"|"ghost").',
    '- phone fields must contain plain digits/punctuation only (no "tel:" prefix). email fields must contain plain email only (no "mailto:" prefix).',
  ];

  if (sectionType === 'gallery-grid') {
    sectionSpecificRules.push(
      '- Every gallery item in props.items MUST include either a safe verified mediaUrl OR a verified mediaAsset { assetId }.'
    );
  }
  if (sectionType === 'contact-form') {
    sectionSpecificRules.push(
      '- props.fields must contain 2-8 items, each with "name" matching ^[a-zA-Z0-9_]+$. props.isDemoMode must be boolean true.'
    );
  }
  if (sectionType === 'testimonial-list') {
    sectionSpecificRules.push(
      '- props.isDemoData must be boolean true. Each rating must be an integer 1..5.'
    );
  }
  if (sectionType === 'location-hours') {
    sectionSpecificRules.push(
      '- props.schedule items must have short strings: days <= 40 chars, hours <= 40 chars.'
    );
  }
  if (sectionType === 'service-grid') {
    sectionSpecificRules.push(
      '- props.columns must be string "2", "3", or "4" (NOT a number).'
    );
  }

  return {
    stage: options?.isRepair ? 'repair' : 'stage4_section_generation',
    responseSchema,
    contractText: [
      `JSON OUTPUT CONTRACT (${options?.isRepair ? 'repair' : 'stage4'}:${sectionType}):`,
      ...sectionSpecificRules,
      'Exact JSON structure (keys marked with ? are optional and may be omitted):',
      structure,
    ].join('\n'),
  };
}

export function getEditProposalSchemaContract(sectionType: SectionType): SchemaContract {
  const zodSchema = buildEditProposalZodSchemaForSection(sectionType);
  const responseSchema = zodToGeminiSchema(zodSchema);
  const structure = formatGeminiSchemaAsContractText(responseSchema);

  return {
    stage: 'edit',
    responseSchema,
    contractText: [
      `JSON OUTPUT CONTRACT (edit:${sectionType}):`,
      '- Return ONLY a JSON object containing only the fields to change among visible?, styleOverrides?, props?, summary?.',
      '- Do NOT add unknown keys inside root, styleOverrides, or props. Omit unchanged optional keys instead of using null.',
      'Exact JSON structure:',
      structure,
    ].join('\n'),
  };
}
