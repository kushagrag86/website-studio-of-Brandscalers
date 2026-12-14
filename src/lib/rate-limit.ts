import crypto from 'crypto';
import type { NextRequest } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { HttpRequestError } from '@/lib/http';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';

export const RATE_LIMIT_POLICIES = {
  ai_build: { limit: 5, windowSeconds: 3600 },     // 5 AI website builds per user per hour
  ai_edit: { limit: 20, windowSeconds: 3600 },     // 20 AI-powered section edits per user per hour
  ai_plan: { limit: 20, windowSeconds: 3600 },     // 20 plan requests per user per hour
  project_write: { limit: 60, windowSeconds: 60 }, // 60 project/revision mutations per user per min
  project_read: { limit: 120, windowSeconds: 60 }, // 120 project/credit reads per user per min
  asset_upload: { limit: 20, windowSeconds: 900 }, // 20 upload attempts per user per 15 min
  asset_write: { limit: 60, windowSeconds: 60 },   // 60 asset metadata mutations per user per min
  asset_read: { limit: 120, windowSeconds: 60 },   // 120 asset library/preview reads per user per min
  auth_ip: { limit: 20, windowSeconds: 900 },      // 20 auth attempts per hashed IP per 15 min
} as const;

export type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES;

export interface RateLimitPolicy {
  limit: number;
  windowSeconds: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: string;
  retryAfterSeconds: number;
}

export interface RateLimitStore {
  consume(bucketKey: string, policy: RateLimitPolicy): Promise<RateLimitDecision>;
}

export class RateLimitExceededError extends HttpRequestError {
  constructor(public readonly retryAfterSeconds: number, public readonly resetAt: string) {
    super(
      429,
      'RATE_LIMIT_EXCEEDED',
      `Rate limit exceeded. Please wait ${retryAfterSeconds} seconds before retrying.`,
      undefined,
      {
        'Retry-After': String(retryAfterSeconds),
        'X-RateLimit-Reset': resetAt,
      },
      { retryAfterSeconds }
    );
    this.name = 'RateLimitExceededError';
  }
}

export class LocalMemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { windowStartMs: number; count: number }>();

  clear(): void {
    this.buckets.clear();
  }

  async consume(bucketKey: string, policy: RateLimitPolicy): Promise<RateLimitDecision> {
    const nowMs = Date.now();
    const windowMs = policy.windowSeconds * 1000;
    let bucket = this.buckets.get(bucketKey);

    if (!bucket || bucket.windowStartMs + windowMs <= nowMs) {
      bucket = { windowStartMs: nowMs, count: 0 };
      this.buckets.set(bucketKey, bucket);
    }

    const resetMs = bucket.windowStartMs + windowMs;
    if (bucket.count >= policy.limit) {
      return {
        allowed: false,
        limit: policy.limit,
        remaining: 0,
        resetAt: new Date(resetMs).toISOString(),
        retryAfterSeconds: Math.max(1, Math.ceil((resetMs - nowMs) / 1000)),
      };
    }

    bucket.count += 1;
    this.buckets.set(bucketKey, bucket);

    if (this.buckets.size > 1000) {
      for (const [key, entry] of this.buckets.entries()) {
        if (entry.windowStartMs + windowMs <= nowMs) {
          this.buckets.delete(key);
        }
      }
    }

    return {
      allowed: true,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - bucket.count),
      resetAt: new Date(resetMs).toISOString(),
      retryAfterSeconds: 0,
    };
  }
}

class PostgresRateLimitStore implements RateLimitStore {
  async consume(bucketKey: string, policy: RateLimitPolicy): Promise<RateLimitDecision> {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.rpc('consume_rate_limit', {
      p_bucket_key: bucketKey,
      p_limit: policy.limit,
      p_window_seconds: policy.windowSeconds,
    });

    if (error || !data || !Array.isArray(data) || data.length === 0) {
      throw new HttpRequestError(
        503,
        'RATE_LIMIT_UNAVAILABLE',
        'Rate-limit enforcement service is temporarily unavailable.'
      );
    }

    const row = data[0] as {
      allowed: boolean;
      request_limit: number;
      remaining: number;
      reset_at: string;
      retry_after_seconds: number;
    };

    return {
      allowed: Boolean(row.allowed),
      limit: Number(row.request_limit),
      remaining: Number(row.remaining),
      resetAt: String(row.reset_at),
      retryAfterSeconds: Number(row.retry_after_seconds),
    };
  }
}

const globalForRateLimit = globalThis as typeof globalThis & {
  __wsLocalRateLimitStore?: LocalMemoryRateLimitStore;
  __wsEphemeralRateLimitSalt?: string;
};

const sharedLocalRateLimitStore =
  globalForRateLimit.__wsLocalRateLimitStore ??
  (globalForRateLimit.__wsLocalRateLimitStore = new LocalMemoryRateLimitStore());
const postgresRateLimitStore = new PostgresRateLimitStore();
let injectedTestRateLimitStore: RateLimitStore | null = null;
const ephemeralProcessSecret =
  globalForRateLimit.__wsEphemeralRateLimitSalt ??
  (globalForRateLimit.__wsEphemeralRateLimitSalt = crypto.randomBytes(32).toString('hex'));

export function setTestRateLimitStore(store: RateLimitStore | null): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Test rate-limit store injection is forbidden in production.');
  }
  injectedTestRateLimitStore = store;
}

export function getSharedLocalRateLimitStore(): LocalMemoryRateLimitStore {
  if (!isLocalMemoryPersistenceAuthorized()) {
    throw new HttpRequestError(
      503,
      'RATE_LIMIT_UNAVAILABLE',
      'Local memory rate limiting is not permitted in this environment.'
    );
  }
  return sharedLocalRateLimitStore;
}

function getRateLimitStore(): RateLimitStore {
  const env = getServerEnv();
  if (env.NODE_ENV !== 'production' && injectedTestRateLimitStore) {
    return injectedTestRateLimitStore;
  }

  if (isSupabaseAdminConfigured()) {
    return postgresRateLimitStore;
  }

  if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
    return sharedLocalRateLimitStore;
  }

  // Fail closed in production or unconfigured environments rather than allowing unlimited requests.
  throw new HttpRequestError(
    503,
    'RATE_LIMIT_UNAVAILABLE',
    'Rate-limit service is unavailable on this server.'
  );
}

/**
 * Extracts a client IP address strictly from platform-verified headers rather than client-spoofable headers.
 * Outside Vercel Edge, headers are ignored unless TRUSTED_PROXY_IP_HEADER is explicitly configured.
 */
export function extractTrustedClientIp(req: Request | NextRequest): string {
  const env = getServerEnv();

  if (process.env.VERCEL === '1') {
    const vercelForwarded = req.headers.get('x-vercel-forwarded-for');
    if (vercelForwarded) {
      const first = vercelForwarded.split(',')[0]?.trim();
      if (first) return first;
    }
    const realIp = req.headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;
  } else if (env.TRUSTED_PROXY_IP_HEADER) {
    const headerVal = req.headers.get(env.TRUSTED_PROXY_IP_HEADER);
    if (headerVal) {
      const first = headerVal.split(',')[0]?.trim();
      if (first) return first;
    }
  }

  return 'unknown-client';
}

/**
 * Computes a non-reversible keyed HMAC-SHA256 digest of a client IP so raw IPs are never stored.
 */
export function hashClientIp(rawIp: string): string {
  const env = getServerEnv();
  const secret =
    env.RATE_LIMIT_HASH_SECRET ??
    (env.SUPABASE_SERVICE_ROLE_KEY
      ? crypto.createHash('sha256').update(`rate-limit:${env.SUPABASE_SERVICE_ROLE_KEY}`).digest('hex')
      : ephemeralProcessSecret);

  return crypto.createHmac('sha256', secret).update(rawIp.trim().toLowerCase()).digest('hex').slice(0, 32);
}

/**
 * Enforces a configured rate limit for a user ID or hashed IP key.
 * Throws RateLimitExceededError (HTTP 429) if the limit is exceeded,
 * or HttpRequestError (503) if the persistent backend is unavailable in production.
 */
export async function enforceRateLimit(params: {
  policyName: RateLimitPolicyName;
  subjectKey: string;
  customPolicy?: RateLimitPolicy;
}): Promise<RateLimitDecision> {
  const policy = params.customPolicy ?? RATE_LIMIT_POLICIES[params.policyName];
  const bucketKey = `${params.policyName}:${params.subjectKey}`;
  const store = getRateLimitStore();
  const decision = await store.consume(bucketKey, policy);

  if (!decision.allowed) {
    throw new RateLimitExceededError(decision.retryAfterSeconds, decision.resetAt);
  }

  return decision;
}

export function enforceIpRateLimit(
  req: Request | NextRequest,
  policyName: RateLimitPolicyName = 'auth_ip',
  extraScope = ''
): Promise<RateLimitDecision> {
  const ipHash = hashClientIp(extractTrustedClientIp(req));
  const subjectKey = extraScope ? `ip:${ipHash}:${extraScope}` : `ip:${ipHash}`;
  return enforceRateLimit({ policyName, subjectKey });
}

export function enforceUserRateLimit(
  userId: string,
  policyName: RateLimitPolicyName
): Promise<RateLimitDecision> {
  let customPolicy: RateLimitPolicy | undefined;
  if (policyName === 'asset_upload') {
    const env = getServerEnv();
    customPolicy = {
      limit: env.ASSET_UPLOAD_RATE_LIMIT,
      windowSeconds: env.ASSET_UPLOAD_WINDOW_SECONDS,
    };
  }
  return enforceRateLimit({
    policyName,
    subjectKey: `user:${userId}`,
    customPolicy,
  });
}
