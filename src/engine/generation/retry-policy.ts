import {
  GoogleGenAI,
  ThinkingLevel as GenAiThinkingLevel,
  type Schema as GenAiSchema,
} from '@google/genai';
import { getServerEnv } from '../../lib/env';
import type { UsageSource } from '../../lib/accounting/types';

export interface ProviderUsageMetadataInput {
  promptTokenCount?: number | null;
  candidatesTokenCount?: number | null;
  thoughtsTokenCount?: number | null;
  cachedContentTokenCount?: number | null;
  totalTokenCount?: number | null;
}
import { getDefaultThinkingLevelForModel, type ThinkingLevel } from './model-routing';

export const PHASE3_ERROR_CODES = [
  'INVALID_INPUT',
  'INSUFFICIENT_CREDITS',
  'PROVIDER_AUTH_ERROR',
  'PROVIDER_PERMISSION_ERROR',
  'PROVIDER_MODEL_NOT_FOUND',
  'PROVIDER_QUOTA_EXHAUSTED',
  'PROVIDER_RATE_LIMITED',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_TIMEOUT',
  'PROVIDER_INVALID_RESPONSE',
  'SCHEMA_VALIDATION_ERROR',
  'COMPLETENESS_VALIDATION_ERROR',
  'PERSISTENCE_ERROR',
  'CREDIT_SETTLEMENT_ERROR',
  'RECONCILIATION_MISMATCH',
] as const;

export type Phase3ErrorCode = (typeof PHASE3_ERROR_CODES)[number];

export class Phase3PipelineError extends Error {
  readonly code: Phase3ErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly publicMessage: string;
  readonly internalDetail: string;
  readonly providerStatusCode: number | null;
  readonly retryAfterMs: number | null;

  constructor(params: {
    code: Phase3ErrorCode;
    httpStatus: number;
    retryable: boolean;
    publicMessage: string;
    internalDetail?: string;
    providerStatusCode?: number | null;
    retryAfterMs?: number | null;
  }) {
    super(params.internalDetail || params.publicMessage);
    this.name = 'Phase3PipelineError';
    this.code = params.code;
    this.httpStatus = params.httpStatus;
    this.retryable = params.retryable;
    this.publicMessage = params.publicMessage;
    this.internalDetail = params.internalDetail || params.publicMessage;
    this.providerStatusCode = params.providerStatusCode ?? null;
    this.retryAfterMs = params.retryAfterMs ?? null;
  }
}

export interface RetryPolicyConfig {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  perAttemptTimeoutMs: number;
  totalDeadlineMs: number;
}

export const DEFAULT_PHASE3_RETRY_POLICY: RetryPolicyConfig = {
  maxRetries: 2,
  baseDelayMs: 600,
  maxDelayMs: 6_000,
  perAttemptTimeoutMs: 45_000,
  totalDeadlineMs: 120_000,
};

export interface GeminiStageRequest {
  logicalRequestId: string;
  stage: string;
  modelId: string;
  thinkingLevel: ThinkingLevel;
  systemInstruction: string;
  prompt: string;
  responseSchema?: GenAiSchema;
  temperature?: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface GeminiStageAttemptRawResult {
  rawText: string;
  httpStatus: number;
  usageMetadata: ProviderUsageMetadataInput | null;
  usageSource: UsageSource;
  providerRequestId?: string | null;
}

export interface GeminiExecutionAttemptTelemetry {
  logicalRequestId: string;
  attemptNumber: number;
  stage: string;
  modelId: string;
  thinkingLevel: ThinkingLevel;
  outcome: 'success' | 'retryable_failure' | 'terminal_failure';
  httpStatus: number | null;
  errorCode: Phase3ErrorCode | null;
  errorMessageSafe: string | null;
  startedAt: string;
  completedAt: string;
  latencyMs: number;
  retryDelayMs: number;
  usageMetadata: ProviderUsageMetadataInput | null;
  usageSource: UsageSource;
}

export interface GeminiRetryExecutionResult<T> {
  parsed: T;
  rawText: string;
  attempts: GeminiExecutionAttemptTelemetry[];
  totalLatencyMs: number;
}

export interface GeminiStageTransport {
  execute(request: GeminiStageRequest): Promise<GeminiStageAttemptRawResult>;
}

let testTransportOverride: GeminiStageTransport | null = null;
let testSleepOverride: ((ms: number) => Promise<void>) | null = null;
let testJitterOverride: ((maxMs: number) => number) | null = null;

/**
 * Test-only hook so offline Vitest suites never call the live Gemini API even when .env has GEMINI_API_KEY.
 */
export function setTestGeminiStageTransport(transport: GeminiStageTransport | null): void {
  testTransportOverride = transport;
}

export function setTestRetryTimingHooks(
  hooks: {
    sleep?: (ms: number) => Promise<void>;
    jitter?: (maxMs: number) => number;
  } | null
): void {
  testSleepOverride = hooks?.sleep ?? null;
  testJitterOverride = hooks?.jitter ?? null;
}

function toGenAiThinkingLevel(level: ThinkingLevel): GenAiThinkingLevel {
  switch (level) {
    case 'minimal':
      return GenAiThinkingLevel.MINIMAL;
    case 'low':
      return GenAiThinkingLevel.LOW;
    case 'medium':
      return GenAiThinkingLevel.MEDIUM;
    case 'high':
      return GenAiThinkingLevel.HIGH;
  }
}

function redactSecrets(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [REDACTED_TOKEN]');
}

function extractRetryAfterMs(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const record = err as Record<string, unknown>;

  if (typeof record.retryAfterMs === 'number' && Number.isFinite(record.retryAfterMs) && record.retryAfterMs > 0) {
    return Math.round(record.retryAfterMs);
  }

  const headers = record.headers as Record<string, string | undefined> | undefined;
  const headerVal = headers?.['retry-after'] || headers?.['Retry-After'];
  if (headerVal) {
    const secs = Number(headerVal);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.round(secs * 1000);
    }
  }

  const msg = typeof record.message === 'string' ? record.message : '';
  const match = msg.match(/retry\s+in\s+([0-9]+(?:\.[0-9]+)?)s/i);
  if (match) {
    const secs = Number(match[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.round(secs * 1000);
    }
  }

  return null;
}

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const record = err as Record<string, unknown>;
  for (const field of ['status', 'statusCode', 'httpStatus']) {
    const val = record[field];
    if (typeof val === 'number' && Number.isInteger(val)) {
      return val;
    }
  }
  return null;
}

function extractProviderUsage(err: unknown): ProviderUsageMetadataInput | null {
  if (!err || typeof err !== 'object') return null;
  const usage = (err as { usageMetadata?: unknown }).usageMetadata;
  if (!usage || typeof usage !== 'object') return null;
  const u = usage as Record<string, unknown>;
  return {
    promptTokenCount: typeof u.promptTokenCount === 'number' ? u.promptTokenCount : null,
    candidatesTokenCount: typeof u.candidatesTokenCount === 'number' ? u.candidatesTokenCount : null,
    thoughtsTokenCount: typeof u.thoughtsTokenCount === 'number' ? u.thoughtsTokenCount : null,
    cachedContentTokenCount:
      typeof u.cachedContentTokenCount === 'number' ? u.cachedContentTokenCount : null,
    totalTokenCount: typeof u.totalTokenCount === 'number' ? u.totalTokenCount : null,
  };
}

/**
 * Map raw SDK / network / HTTP errors into the strict Phase 3 error taxonomy.
 * Never classifies project quota exhaustion or auth failures as retryable.
 */
export function classifyGeminiProviderError(err: unknown): Phase3PipelineError {
  if (err instanceof Phase3PipelineError) {
    return err;
  }

  const rawMsg = redactSecrets(err instanceof Error ? err.message : String(err ?? 'Unknown AI error'));
  const lower = rawMsg.toLowerCase();
  const status = extractHttpStatus(err);
  const retryAfterMs = extractRetryAfterMs(err);

  if (
    lower.includes('aborted') ||
    lower.includes('timeout') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('timed out') ||
    status === 504 ||
    status === 408
  ) {
    return new Phase3PipelineError({
      code: 'PROVIDER_TIMEOUT',
      httpStatus: 504,
      retryable: true,
      publicMessage: 'Website generation timed out. No credits were charged.',
      internalDetail: `Provider timeout: ${rawMsg}`,
      providerStatusCode: status ?? 504,
      retryAfterMs,
    });
  }

  if (
    status === 401 ||
    lower.includes('api key not valid') ||
    lower.includes('invalid authentication') ||
    lower.includes('unauthenticated') ||
    lower.includes('missing gemini_api_key')
  ) {
    return new Phase3PipelineError({
      code: 'PROVIDER_AUTH_ERROR',
      httpStatus: 502,
      retryable: false,
      publicMessage: 'Website generation service authentication failed. No credits were charged.',
      internalDetail: `Provider auth failure: ${rawMsg}`,
      providerStatusCode: status ?? 401,
    });
  }

  if (status === 403 || lower.includes('permission_denied') || lower.includes('forbidden')) {
    return new Phase3PipelineError({
      code: 'PROVIDER_PERMISSION_ERROR',
      httpStatus: 502,
      retryable: false,
      publicMessage: 'Website generation service is unavailable. No credits were charged.',
      internalDetail: `Provider permission failure: ${rawMsg}`,
      providerStatusCode: status ?? 403,
    });
  }

  if (status === 404 || lower.includes('is not found for api version') || lower.includes('model not found')) {
    return new Phase3PipelineError({
      code: 'PROVIDER_MODEL_NOT_FOUND',
      httpStatus: 502,
      retryable: false,
      publicMessage: 'Website generation configuration is unavailable. No credits were charged.',
      internalDetail: `Provider model not found: ${rawMsg}`,
      providerStatusCode: status ?? 404,
    });
  }

  if (status === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    const hasHardQuotaIndicator =
      lower.includes('daily limit') ||
      lower.includes('limit: 0') ||
      lower.includes('billing') ||
      /perday|requestsperday|tokensperday|requests?\s+per\s+day|"quotavalue"\s*:\s*"0"/i.test(rawMsg) ||
      (retryAfterMs !== null && retryAfterMs > 180_000);

    if (hasHardQuotaIndicator) {
      return new Phase3PipelineError({
        code: 'PROVIDER_QUOTA_EXHAUSTED',
        httpStatus: 503,
        retryable: false,
        publicMessage: 'AI generation capacity is temporarily exhausted. No credits were charged.',
        internalDetail: `Provider quota exhausted: ${rawMsg}`,
        providerStatusCode: 429,
      });
    }

    return new Phase3PipelineError({
      code: 'PROVIDER_RATE_LIMITED',
      httpStatus: 503,
      retryable: true,
      publicMessage: 'AI generation is temporarily busy. Please try again shortly.',
      internalDetail: `Provider temporary rate limit: ${rawMsg}`,
      providerStatusCode: 429,
      retryAfterMs: retryAfterMs ?? 5_000,
    });
  }

  if (
    status === 503 ||
    status === 502 ||
    status === 500 ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed')
  ) {
    return new Phase3PipelineError({
      code: 'PROVIDER_UNAVAILABLE',
      httpStatus: 503,
      retryable: true,
      publicMessage: 'AI generation service is temporarily unavailable. No credits were charged.',
      internalDetail: `Provider transient failure: ${rawMsg}`,
      providerStatusCode: status ?? 503,
      retryAfterMs,
    });
  }

  if (status === 400 || lower.includes('invalid_argument')) {
    return new Phase3PipelineError({
      code: 'PROVIDER_INVALID_RESPONSE',
      httpStatus: 502,
      retryable: false,
      publicMessage: 'AI generation returned an invalid response. No credits were charged.',
      internalDetail: `Provider rejected request payload: ${rawMsg}`,
      providerStatusCode: 400,
    });
  }

  return new Phase3PipelineError({
    code: 'PROVIDER_UNAVAILABLE',
    httpStatus: 503,
    retryable: false,
    publicMessage: 'Website generation failed unexpectedly. No credits were charged.',
    internalDetail: `Unclassified provider failure: ${rawMsg}`,
    providerStatusCode: status,
  });
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function computeFullJitterBackoffMs(
  retryIndex: number,
  policy: RetryPolicyConfig,
  retryAfterMs: number | null
): number {
  const exp = Math.min(policy.maxDelayMs, policy.baseDelayMs * Math.pow(2, retryIndex));
  const jitterFn = testJitterOverride ?? ((maxMs: number) => Math.floor(Math.random() * Math.max(1, maxMs)));
  const jittered = Math.min(policy.maxDelayMs, jitterFn(exp));
  if (retryAfterMs !== null && retryAfterMs > 0) {
    return Math.min(policy.maxDelayMs, Math.max(jittered, retryAfterMs));
  }
  return Math.max(0, jittered);
}

class LiveSdkGeminiTransport implements GeminiStageTransport {
  async execute(request: GeminiStageRequest): Promise<GeminiStageAttemptRawResult> {
    const env = getServerEnv();
    const apiKey = env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new Phase3PipelineError({
        code: 'PROVIDER_AUTH_ERROR',
        httpStatus: 503,
        retryable: false,
        publicMessage: 'AI generation credentials are not configured on the server.',
        internalDetail: 'Missing GEMINI_API_KEY in server environment.',
      });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: request.timeoutMs,
      },
    });

    const thinkingLevel = request.thinkingLevel || getDefaultThinkingLevelForModel(request.modelId);
    const abortController = new AbortController();
    const timeoutId = setTimeout(() => {
      abortController.abort(new Error(`Gemini stage timeout after ${request.timeoutMs}ms`));
    }, request.timeoutMs);

    const onParentAbort = () => abortController.abort(request.signal?.reason);
    if (request.signal) {
      if (request.signal.aborted) {
        abortController.abort(request.signal.reason);
      } else {
        request.signal.addEventListener('abort', onParentAbort, { once: true });
      }
    }

    try {
      const response = await ai.models.generateContent({
        model: request.modelId,
        contents: request.prompt,
        config: {
          systemInstruction: request.systemInstruction,
          responseMimeType: 'application/json',
          ...(request.responseSchema ? { responseSchema: request.responseSchema } : {}),
          temperature: request.temperature ?? 0.25,
          thinkingConfig: {
            thinkingLevel: toGenAiThinkingLevel(thinkingLevel),
          },
          abortSignal: abortController.signal,
          // Disable hidden SDK internal retries so retry-policy owns every attempt and records exact telemetry.
          httpOptions: {
            timeout: request.timeoutMs,
            retryOptions: { attempts: 1 },
          },
        },
      });

      const rawText = (response.text || '').trim();
      const rawUsage = response.usageMetadata;
      const usageMetadata: ProviderUsageMetadataInput | null = rawUsage
        ? {
            promptTokenCount:
              typeof rawUsage.promptTokenCount === 'number' ? rawUsage.promptTokenCount : null,
            candidatesTokenCount:
              typeof rawUsage.candidatesTokenCount === 'number' ? rawUsage.candidatesTokenCount : null,
            thoughtsTokenCount:
              typeof rawUsage.thoughtsTokenCount === 'number' ? rawUsage.thoughtsTokenCount : null,
            cachedContentTokenCount:
              typeof rawUsage.cachedContentTokenCount === 'number'
                ? rawUsage.cachedContentTokenCount
                : null,
            totalTokenCount:
              typeof rawUsage.totalTokenCount === 'number' ? rawUsage.totalTokenCount : null,
          }
        : null;

      const hasAnyTokenCount =
        usageMetadata !== null &&
        (usageMetadata.promptTokenCount !== null ||
          usageMetadata.candidatesTokenCount !== null ||
          usageMetadata.thoughtsTokenCount !== null ||
          usageMetadata.totalTokenCount !== null);

      return {
        rawText,
        httpStatus: 200,
        usageMetadata,
        usageSource: hasAnyTokenCount ? 'provider_reported' : 'unavailable',
      };
    } finally {
      clearTimeout(timeoutId);
      request.signal?.removeEventListener('abort', onParentAbort);
    }
  }
}

export function extractJsonFromAiText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

/**
 * Execute one logical AI stage call with bounded retries on the exact same assigned model.
 * Never falls back to a different model or provider.
 */
export async function executeStageWithRetry<T>(params: {
  logicalRequestId: string;
  stage: string;
  modelId: string;
  thinkingLevel: ThinkingLevel;
  systemInstruction: string;
  prompt: string;
  responseSchema?: GenAiSchema;
  parseAndValidate: (rawJson: unknown, rawText: string) => T;
  policy?: Partial<RetryPolicyConfig>;
  transport?: GeminiStageTransport;
  temperature?: number;
  pipelineDeadlineAtMs?: number;
}): Promise<GeminiRetryExecutionResult<T>> {
  const policy: RetryPolicyConfig = {
    ...DEFAULT_PHASE3_RETRY_POLICY,
    ...params.policy,
  };
  const transport = params.transport ?? testTransportOverride ?? new LiveSdkGeminiTransport();
  const sleep = testSleepOverride ?? defaultSleep;

  const startedAt = Date.now();
  const deadlineAtMs = params.pipelineDeadlineAtMs ?? startedAt + policy.totalDeadlineMs;
  const attempts: GeminiExecutionAttemptTelemetry[] = [];
  let lastError: Phase3PipelineError | null = null;

  for (let attemptIdx = 0; attemptIdx <= policy.maxRetries; attemptIdx++) {
    const attemptNumber = attemptIdx + 1;
    const remainingMs = deadlineAtMs - Date.now();
    if (remainingMs <= 0) {
      throw new Phase3PipelineError({
        code: 'PROVIDER_TIMEOUT',
        httpStatus: 504,
        retryable: false,
        publicMessage: 'Website generation exceeded the maximum processing window. No credits were charged.',
        internalDetail: `Stage ${params.stage} exhausted overall deadline before attempt ${attemptNumber}.`,
      });
    }

    const attemptTimeoutMs = Math.max(500, Math.min(policy.perAttemptTimeoutMs, remainingMs));
    const attemptStart = Date.now();
    const attemptStartedIso = new Date(attemptStart).toISOString();

    try {
      const rawResult = await transport.execute({
        logicalRequestId: params.logicalRequestId,
        stage: params.stage,
        modelId: params.modelId,
        thinkingLevel: params.thinkingLevel,
        systemInstruction: params.systemInstruction,
        prompt: params.prompt,
        ...(params.responseSchema ? { responseSchema: params.responseSchema } : {}),
        temperature: params.temperature,
        timeoutMs: attemptTimeoutMs,
      });

      const latencyMs = Math.max(0, Date.now() - attemptStart);

      if (!rawResult.rawText || rawResult.rawText.trim().length === 0) {
        const emptyErr = new Phase3PipelineError({
          code: 'PROVIDER_INVALID_RESPONSE',
          httpStatus: 502,
          retryable: attemptIdx < policy.maxRetries,
          publicMessage: 'AI generation returned an empty response. No credits were charged.',
          internalDetail: `Stage ${params.stage} attempt ${attemptNumber} returned empty text.`,
          providerStatusCode: rawResult.httpStatus,
        });
        lastError = emptyErr;

        const retryDelayMs =
          attemptIdx < policy.maxRetries
            ? computeFullJitterBackoffMs(attemptIdx, policy, null)
            : 0;

        attempts.push({
          logicalRequestId: params.logicalRequestId,
          attemptNumber,
          stage: params.stage,
          modelId: params.modelId,
          thinkingLevel: params.thinkingLevel,
          outcome: attemptIdx < policy.maxRetries ? 'retryable_failure' : 'terminal_failure',
          httpStatus: rawResult.httpStatus,
          errorCode: emptyErr.code,
          errorMessageSafe: emptyErr.internalDetail,
          startedAt: attemptStartedIso,
          completedAt: new Date().toISOString(),
          latencyMs,
          retryDelayMs,
          usageMetadata: rawResult.usageMetadata,
          usageSource: rawResult.usageSource,
        });

        if (attemptIdx < policy.maxRetries && Date.now() + retryDelayMs < deadlineAtMs) {
          if (retryDelayMs > 0) await sleep(retryDelayMs);
          continue;
        }
        throw emptyErr;
      }

      let decodedJson: unknown;
      try {
        decodedJson = JSON.parse(extractJsonFromAiText(rawResult.rawText));
      } catch (jsonErr) {
        const parseErr = new Phase3PipelineError({
          code: 'PROVIDER_INVALID_RESPONSE',
          httpStatus: 502,
          retryable: attemptIdx < policy.maxRetries,
          publicMessage: 'AI generation returned malformed JSON. No credits were charged.',
          internalDetail: `Stage ${params.stage} JSON parse failed: ${
            jsonErr instanceof Error ? jsonErr.message : 'invalid json'
          }`,
          providerStatusCode: rawResult.httpStatus,
        });
        lastError = parseErr;

        const retryDelayMs =
          attemptIdx < policy.maxRetries
            ? computeFullJitterBackoffMs(attemptIdx, policy, null)
            : 0;

        attempts.push({
          logicalRequestId: params.logicalRequestId,
          attemptNumber,
          stage: params.stage,
          modelId: params.modelId,
          thinkingLevel: params.thinkingLevel,
          outcome: attemptIdx < policy.maxRetries ? 'retryable_failure' : 'terminal_failure',
          httpStatus: rawResult.httpStatus,
          errorCode: parseErr.code,
          errorMessageSafe: parseErr.internalDetail,
          startedAt: attemptStartedIso,
          completedAt: new Date().toISOString(),
          latencyMs,
          retryDelayMs,
          usageMetadata: rawResult.usageMetadata,
          usageSource: rawResult.usageSource,
        });

        if (attemptIdx < policy.maxRetries && Date.now() + retryDelayMs < deadlineAtMs) {
          if (retryDelayMs > 0) await sleep(retryDelayMs);
          continue;
        }
        throw parseErr;
      }

      try {
        const validated = params.parseAndValidate(decodedJson, rawResult.rawText);
        attempts.push({
          logicalRequestId: params.logicalRequestId,
          attemptNumber,
          stage: params.stage,
          modelId: params.modelId,
          thinkingLevel: params.thinkingLevel,
          outcome: 'success',
          httpStatus: rawResult.httpStatus,
          errorCode: null,
          errorMessageSafe: null,
          startedAt: attemptStartedIso,
          completedAt: new Date().toISOString(),
          latencyMs,
          retryDelayMs: 0,
          usageMetadata: rawResult.usageMetadata,
          usageSource: rawResult.usageSource,
        });

        return {
          parsed: validated,
          rawText: rawResult.rawText,
          attempts,
          totalLatencyMs: Math.max(0, Date.now() - startedAt),
        };
      } catch (schemaErr) {
        const valErr =
          schemaErr instanceof Phase3PipelineError
            ? schemaErr
            : new Phase3PipelineError({
                code: 'SCHEMA_VALIDATION_ERROR',
                httpStatus: 502,
                retryable: false,
                publicMessage: 'Generated content did not match the strict website schema.',
                internalDetail:
                  schemaErr instanceof Error ? schemaErr.message : 'Schema validation error',
                providerStatusCode: rawResult.httpStatus,
              });

        attempts.push({
          logicalRequestId: params.logicalRequestId,
          attemptNumber,
          stage: params.stage,
          modelId: params.modelId,
          thinkingLevel: params.thinkingLevel,
          outcome: 'terminal_failure',
          httpStatus: rawResult.httpStatus,
          errorCode: valErr.code,
          errorMessageSafe: valErr.internalDetail,
          startedAt: attemptStartedIso,
          completedAt: new Date().toISOString(),
          latencyMs,
          retryDelayMs: 0,
          usageMetadata: rawResult.usageMetadata,
          usageSource: rawResult.usageSource,
        });
        throw valErr;
      }
    } catch (err) {
      if (err instanceof Phase3PipelineError && err.code === 'SCHEMA_VALIDATION_ERROR') {
        throw Object.assign(err, { attempts });
      }
      if (
        err instanceof Phase3PipelineError &&
        err.code === 'PROVIDER_INVALID_RESPONSE' &&
        attempts.some((a) => a.attemptNumber === attemptNumber)
      ) {
        if (attemptIdx >= policy.maxRetries) {
          throw Object.assign(err, { attempts });
        }
        continue;
      }

      const latencyMs = Math.max(0, Date.now() - attemptStart);
      const classified = classifyGeminiProviderError(err);
      lastError = classified;

      const providerUsage = extractProviderUsage(err);
      const canRetry =
        classified.retryable &&
        attemptIdx < policy.maxRetries &&
        Date.now() + 50 < deadlineAtMs;
      const retryDelayMs = canRetry
        ? computeFullJitterBackoffMs(attemptIdx, policy, classified.retryAfterMs)
        : 0;
      const fitsDeadline = canRetry && Date.now() + retryDelayMs < deadlineAtMs;

      attempts.push({
        logicalRequestId: params.logicalRequestId,
        attemptNumber,
        stage: params.stage,
        modelId: params.modelId,
        thinkingLevel: params.thinkingLevel,
        outcome: fitsDeadline ? 'retryable_failure' : 'terminal_failure',
        httpStatus: classified.providerStatusCode,
        errorCode: classified.code,
        errorMessageSafe: classified.internalDetail,
        startedAt: attemptStartedIso,
        completedAt: new Date().toISOString(),
        latencyMs,
        retryDelayMs: fitsDeadline ? retryDelayMs : 0,
        usageMetadata: providerUsage,
        usageSource: providerUsage ? 'provider_reported' : 'unavailable',
      });

      if (!fitsDeadline) {
        throw Object.assign(classified, { attempts });
      }

      if (retryDelayMs > 0) {
        await sleep(retryDelayMs);
      }
    }
  }

  throw Object.assign(
    lastError ??
      new Phase3PipelineError({
        code: 'PROVIDER_UNAVAILABLE',
        httpStatus: 503,
        retryable: false,
        publicMessage: 'Website generation failed after exhausting retries.',
      }),
    { attempts }
  );
}
