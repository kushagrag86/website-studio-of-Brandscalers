import { z } from 'zod';

const PLACEHOLDER_API_KEYS = new Set([
  'your_gemini_api_key_here',
  'your_api_key_here',
  'changeme',
  'placeholder',
]);

function normalizeOptionalString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || PLACEHOLDER_API_KEYS.has(trimmed.toLowerCase())) {
    return undefined;
  }
  return trimmed;
}

/**
 * Strictly parses documented boolean env values ('true' | 'false', case-insensitive).
 * Omitted or empty/whitespace-only values return undefined so defaults apply;
 * invalid strings (e.g. 'tru', 'yes', '1') fail validation rather than failing open/closed silently.
 */
function parseStrictBooleanEnv(val: unknown): unknown {
  if (val === undefined) return undefined;
  if (typeof val === 'boolean') return val;
  if (typeof val !== 'string') return val;
  const trimmed = val.trim().toLowerCase();
  if (trimmed === '') return undefined;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  return val;
}

const strictBooleanFlag = z.preprocess(
  parseStrictBooleanEnv,
  z.boolean({ invalid_type_error: "Boolean environment variable must be 'true' or 'false'" }).default(false)
);

const optionalNonEmptyString = z.preprocess(
  normalizeOptionalString,
  z.string().min(1).optional()
);

function parseUrlProtocol(raw: string): string | null {
  try {
    return new URL(raw).protocol;
  } catch {
    return null;
  }
}

const optionalHttpUrl = z.preprocess(
  normalizeOptionalString,
  z
    .string()
    .url()
    .refine((val) => {
      const protocol = parseUrlProtocol(val);
      return protocol === 'https:' || protocol === 'http:';
    }, 'Must be a valid HTTP or HTTPS URL')
    .optional()
);

const optionalEmail = z.preprocess(
  normalizeOptionalString,
  z.string().email('Must be a valid email address').optional()
);

export const ServerEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

    // AI Provider (Gemini) — model selection remains configurable for controlled benchmarking & routing
    GEMINI_API_KEY: optionalNonEmptyString,
    GEMINI_MODEL: optionalNonEmptyString,
    GEMINI_STAGE1_MODEL: optionalNonEmptyString,
    GEMINI_STAGE2_MODEL: optionalNonEmptyString,
    GEMINI_STAGE3_MODEL: optionalNonEmptyString,
    GEMINI_STAGE4_MODEL: optionalNonEmptyString,
    GEMINI_EDIT_MODEL: optionalNonEmptyString,
    GEMINI_REPAIR_MODEL: optionalNonEmptyString,

    // Customer billing configuration
    INITIAL_BUILD_CREDIT_CAP: z.preprocess((val) => {
      const normalized = normalizeOptionalString(val);
      return normalized === undefined ? 250 : Number(normalized);
    }, z.number().int().positive().max(10000).default(250)),

    // Optional Supabase integration (Phase 2+)
    ENABLE_SUPABASE: strictBooleanFlag,
    NEXT_PUBLIC_SUPABASE_URL: optionalHttpUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: optionalNonEmptyString,
    SUPABASE_SERVICE_ROLE_KEY: optionalNonEmptyString,

    // Optional Upstash Redis rate limiting (Phase 2+)
    ENABLE_REDIS_RATE_LIMIT: strictBooleanFlag,
    UPSTASH_REDIS_REST_URL: optionalHttpUrl,
    UPSTASH_REDIS_REST_TOKEN: optionalNonEmptyString,

    // Optional Resend email notifications (Phase 6+)
    ENABLE_RESEND: strictBooleanFlag,
    RESEND_API_KEY: optionalNonEmptyString,
    RESEND_FROM_EMAIL: optionalEmail,

    // Production security guard flags
    REQUIRE_PRODUCTION_CONFIG: strictBooleanFlag,
    ALLOW_UNAUTHENTICATED_DEMO: strictBooleanFlag,
    ALLOW_LOCAL_MEMORY_PERSISTENCE: strictBooleanFlag,

    // Server-side HMAC salt for privacy-preserving IP rate limiting
    RATE_LIMIT_HASH_SECRET: optionalNonEmptyString,

    // Optional explicit trusted reverse-proxy header when not running behind Vercel Edge
    TRUSTED_PROXY_IP_HEADER: z
      .enum(['x-vercel-forwarded-for', 'cf-connecting-ip', 'x-real-ip'])
      .optional(),
  })
  .superRefine((env, ctx) => {
    const hasAnySupabaseVar = Boolean(
      env.NEXT_PUBLIC_SUPABASE_URL ||
        env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
        env.SUPABASE_SERVICE_ROLE_KEY
    );

    if (env.ENABLE_SUPABASE || hasAnySupabaseVar) {
      if (!env.NEXT_PUBLIC_SUPABASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['NEXT_PUBLIC_SUPABASE_URL'],
          message: 'Required when Supabase is enabled or partially configured',
        });
      }
      if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['NEXT_PUBLIC_SUPABASE_ANON_KEY'],
          message: 'Required when Supabase is enabled or partially configured',
        });
      }
    }

    if (env.ENABLE_SUPABASE && !env.SUPABASE_SERVICE_ROLE_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SUPABASE_SERVICE_ROLE_KEY'],
        message: 'Required on server when ENABLE_SUPABASE=true',
      });
    }

    const hasAnyRedisVar = Boolean(env.UPSTASH_REDIS_REST_URL || env.UPSTASH_REDIS_REST_TOKEN);
    if (env.ENABLE_REDIS_RATE_LIMIT || hasAnyRedisVar) {
      if (!env.UPSTASH_REDIS_REST_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['UPSTASH_REDIS_REST_URL'],
          message: 'Required when Redis rate limiting is enabled or partially configured',
        });
      }
      if (!env.UPSTASH_REDIS_REST_TOKEN) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['UPSTASH_REDIS_REST_TOKEN'],
          message: 'Required when Redis rate limiting is enabled or partially configured',
        });
      }
    }

    if (env.ENABLE_RESEND && !env.RESEND_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['RESEND_API_KEY'],
        message: 'Required when ENABLE_RESEND=true',
      });
    }

    if (env.NODE_ENV === 'production') {
      if (env.ALLOW_UNAUTHENTICATED_DEMO) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ALLOW_UNAUTHENTICATED_DEMO'],
          message: 'Unauthenticated demo bypass is forbidden in production',
        });
      }

      if (env.ALLOW_LOCAL_MEMORY_PERSISTENCE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ALLOW_LOCAL_MEMORY_PERSISTENCE'],
          message: 'In-memory persistence is forbidden in production',
        });
      }

      if (env.NEXT_PUBLIC_SUPABASE_URL && parseUrlProtocol(env.NEXT_PUBLIC_SUPABASE_URL) !== 'https:') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['NEXT_PUBLIC_SUPABASE_URL'],
          message: 'HTTPS is required for Supabase URL in production',
        });
      }

      if (env.UPSTASH_REDIS_REST_URL && parseUrlProtocol(env.UPSTASH_REDIS_REST_URL) !== 'https:') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['UPSTASH_REDIS_REST_URL'],
          message: 'HTTPS is required for Upstash Redis URL in production',
        });
      }

      if (hasAnySupabaseVar && !env.SUPABASE_SERVICE_ROLE_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SUPABASE_SERVICE_ROLE_KEY'],
          message: 'Service-role key is required in production whenever Supabase is configured',
        });
      }

      if (env.REQUIRE_PRODUCTION_CONFIG) {
        if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['REQUIRE_PRODUCTION_CONFIG'],
            message: 'Supabase URL, anon key, and service-role key are required when REQUIRE_PRODUCTION_CONFIG=true',
          });
        }
      }
    }
  });

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

export interface PublicEnvSummary {
  nodeEnv: ServerEnv['NODE_ENV'];
  supabaseConfigured: boolean;
  supabaseUrl?: string;
}

export class EnvConfigurationError extends Error {
  public readonly issues: ReadonlyArray<{ key: string; message: string }>;

  constructor(issues: ReadonlyArray<{ key: string; message: string }>) {
    const summary = issues.map((i) => `${i.key}: ${i.message}`).join('; ');
    super(`Invalid server environment configuration: ${summary}`);
    this.name = 'EnvConfigurationError';
    this.issues = issues;
  }
}

function assertServerOnly(): void {
  if (typeof window !== 'undefined') {
    throw new Error('Server environment configuration cannot be accessed in browser/client bundles.');
  }
}

/**
 * Validates server environment variables without exposing secret values in error messages.
 */
export function validateServerEnv(rawEnv: Record<string, string | undefined> = process.env): ServerEnv {
  assertServerOnly();
  const parsed = ServerEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const sanitizedIssues = parsed.error.issues.map((issue) => ({
      key: issue.path.length > 0 ? issue.path.join('.') : 'ENV',
      message: issue.message,
    }));
    throw new EnvConfigurationError(sanitizedIssues);
  }
  return parsed.data;
}

/**
 * Returns validated server environment variables (safe alias for server modules).
 */
export function getServerEnv(rawEnv: Record<string, string | undefined> = process.env): ServerEnv {
  return validateServerEnv(rawEnv);
}

/**
 * Returns strictly non-secret public capability metadata safe to expose to client components.
 */
export function getPublicEnvSummary(rawEnv: Record<string, string | undefined> = process.env): PublicEnvSummary {
  const env = validateServerEnv(rawEnv);
  return {
    nodeEnv: env.NODE_ENV,
    supabaseConfigured: Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
  };
}
