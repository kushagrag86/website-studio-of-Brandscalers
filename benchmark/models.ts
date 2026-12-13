import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  BenchmarkModelId,
  CallErrorCategory,
  ModelCallRequest,
  ModelCallResult,
  ModelClient,
  ModelPricingRates,
  ProviderCostBreakdown,
  ProviderUsageTelemetry,
  RetryAttemptRecord,
  RetryPolicyConfig,
  StageThinkingLevel,
} from './types';

export const DEFAULT_RETRY_POLICY: RetryPolicyConfig = {
  maxTransientRetries: 2, // up to 3 attempts total for transient 503/504/5xx/timeout
  maxRateLimitRetries: 2, // up to 3 attempts total for temporary 429 RPM/TPM rate limits
  initialBackoffMs: 1_500,
  maxBackoffMs: 15_000,
  maxRateLimitWaitMs: 65_000, // avoid waiting minutes/hours if delay is excessive
};

/**
 * Defensible request timeout based on observed SDK + run telemetry:
 * - Observed gemini-3.8-flash medium thinking took 31.3s on simple repair and timed out at 42-43s against X-Server-Timeout: 45.
 * - Switching benchmark default thinking to 'low' reduces latency while 60_000ms gives sufficient headroom for multi-page Stage 3/4 outputs without hanging endlessly.
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

/**
 * Verified against official Google Gemini API docs:
 * - gemini-api-guides/models/gemini-3.8-flash.md
 * - gemini-api-guides/models/gemini-3.5-flash-lite.md
 * - gemini-api-guides/pricing.md (Paid Tier Standard rates in USD per 1M tokens)
 * - gemini-api-guides/thinking.md (gemini-3.8-flash supports low/medium/high; minimal errors)
 */
export const VERIFIED_MODEL_CATALOG: Record<string, ModelPricingRates> = {
  'gemini-3.8-flash': {
    modelId: 'gemini-3.8-flash',
    pricingVersion: 'google-gemini-api-docs-2026-09',
    effectiveWindow: 'Intro through 2026-12-31 ($0.75/$3.75); Standard from 2027-01-01 ($1.50/$7.50)',
    introInputPer1MUsd: 0.75,
    introOutputPer1MUsd: 3.75,
    standard2027InputPer1MUsd: 1.5,
    standard2027OutputPer1MUsd: 7.5,
    supportedThinkingLevels: ['low', 'medium', 'high'],
    defaultThinkingLevel: 'low', // Avoid burning >40s on medium thinking for JSON schema prompts
    maxInputTokens: 1_048_576,
    maxOutputTokens: 65_536,
  },
  'gemini-3.5-flash-lite': {
    modelId: 'gemini-3.5-flash-lite',
    pricingVersion: 'google-gemini-api-docs-2026-07',
    effectiveWindow: 'Standard Paid Tier ($0.30/$2.50)',
    introInputPer1MUsd: 0.3,
    introOutputPer1MUsd: 2.5,
    standard2027InputPer1MUsd: 0.3,
    standard2027OutputPer1MUsd: 2.5,
    supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
    defaultThinkingLevel: 'minimal',
    maxInputTokens: 1_048_576,
    maxOutputTokens: 65_536,
  },
};

export function getModelRates(modelId: BenchmarkModelId): ModelPricingRates {
  const rates = VERIFIED_MODEL_CATALOG[modelId];
  if (!rates) {
    throw new Error(
      `Unsupported benchmark model "${modelId}". Verified models: ${Object.keys(VERIFIED_MODEL_CATALOG).join(', ')}`
    );
  }
  return rates;
}

export function resolveThinkingLevel(
  modelId: BenchmarkModelId,
  requested?: StageThinkingLevel
): ThinkingLevel | undefined {
  const rates = getModelRates(modelId);
  const chosen = requested ?? rates.defaultThinkingLevel;

  if (!rates.supportedThinkingLevels.includes(chosen)) {
    throw new Error(
      `Model "${modelId}" does not support thinking level "${chosen}". Supported: ${rates.supportedThinkingLevels.join(', ')}`
    );
  }

  switch (chosen) {
    case 'minimal':
      return ThinkingLevel.MINIMAL;
    case 'low':
      return ThinkingLevel.LOW;
    case 'medium':
      return ThinkingLevel.MEDIUM;
    case 'high':
      return ThinkingLevel.HIGH;
  }
}

function asNullableNonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : null;
}

/**
 * Extracts exact provider-reported usageMetadata without fabricating defaults.
 * Missing fields remain null so unavailable telemetry is never invented.
 */
export function extractProviderUsageTelemetry(rawMetadata: unknown): ProviderUsageTelemetry {
  if (!rawMetadata || typeof rawMetadata !== 'object') {
    return {
      promptTokens: null,
      candidatesTokens: null,
      thoughtsTokens: null,
      toolUsePromptTokens: null,
      totalTokens: null,
      usageSource: 'unavailable',
      rawUsageMetadata: null,
    };
  }

  const record = rawMetadata as Record<string, unknown>;
  const promptTokens = asNullableNonNegativeInt(record.promptTokenCount);
  const candidatesTokens = asNullableNonNegativeInt(record.candidatesTokenCount);
  const thoughtsTokens = asNullableNonNegativeInt(record.thoughtsTokenCount);
  const toolUsePromptTokens = asNullableNonNegativeInt(record.toolUsePromptTokenCount);
  const totalTokens = asNullableNonNegativeInt(record.totalTokenCount);

  const hasAny =
    promptTokens !== null ||
    candidatesTokens !== null ||
    thoughtsTokens !== null ||
    totalTokens !== null;

  return {
    promptTokens,
    candidatesTokens,
    thoughtsTokens,
    toolUsePromptTokens,
    totalTokens,
    usageSource: hasAny ? 'provider_reported' : 'unavailable',
    rawUsageMetadata: { ...record },
  };
}

/**
 * Calculates USD expenditure per Gemini pricing docs:
 * Output rate applies to output tokens INCLUDING thinking tokens.
 */
export function calculateCallCostUsd(
  modelId: BenchmarkModelId,
  usage: ProviderUsageTelemetry
): ProviderCostBreakdown {
  if (usage.usageSource !== 'provider_reported' || usage.promptTokens === null) {
    return { introUsd: null, standard2027Usd: null, costStatus: 'partial_or_unavailable' };
  }

  if (usage.candidatesTokens === null) {
    return { introUsd: null, standard2027Usd: null, costStatus: 'partial_or_unavailable' };
  }

  const rates = getModelRates(modelId);
  const inputTokens = usage.promptTokens + (usage.toolUsePromptTokens ?? 0);
  const billableOutputTokens = usage.candidatesTokens + (usage.thoughtsTokens ?? 0);

  const introUsd = Number(
    (
      (inputTokens / 1_000_000) * rates.introInputPer1MUsd +
      (billableOutputTokens / 1_000_000) * rates.introOutputPer1MUsd
    ).toFixed(8)
  );

  const standard2027Usd = Number(
    (
      (inputTokens / 1_000_000) * rates.standard2027InputPer1MUsd +
      (billableOutputTokens / 1_000_000) * rates.standard2027OutputPer1MUsd
    ).toFixed(8)
  );

  return {
    introUsd,
    standard2027Usd,
    costStatus: 'calculated',
  };
}

function parseDurationStringToMs(raw: string): number | null {
  const secMatch = raw.match(/^\s*(\d+(?:\.\d+)?)s\s*$/i);
  if (secMatch) {
    return Math.ceil(Number(secMatch[1]) * 1000);
  }
  const hmsMatch = raw.match(/(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
  if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
    const hours = Number(hmsMatch[1] ?? 0);
    const mins = Number(hmsMatch[2] ?? 0);
    const secs = Number(hmsMatch[3] ?? 0);
    return Math.ceil(((hours * 60 + mins) * 60 + secs) * 1000);
  }
  return null;
}

/**
 * Extracts Retry-After delay (ms) and distinguishes temporary RPM/TPM rate limiting
 * from hard project/daily/billing quota exhaustion based on Google RPC error details.
 */
export function parseProviderRateLimitAndQuota(
  message: string,
  headers?: Headers | Record<string, string | undefined> | null
): {
  retryAfterMs: number | null;
  isQuotaExhausted: boolean;
  quotaIds: string[];
} {
  let retryAfterMs: number | null = null;
  const quotaIds: string[] = [];

  if (headers) {
    const rawHeader =
      headers instanceof Headers
        ? headers.get('retry-after')
        : headers['retry-after'] ?? headers['Retry-After'];
    if (rawHeader) {
      const asSeconds = Number(rawHeader);
      if (Number.isFinite(asSeconds) && asSeconds >= 0) {
        retryAfterMs = Math.ceil(asSeconds * 1000);
      } else {
        const parsedDate = Date.parse(rawHeader);
        if (!Number.isNaN(parsedDate)) {
          retryAfterMs = Math.max(0, parsedDate - Date.now());
        }
      }
    }
  }

  // Extract structured Google RPC details if present in error JSON
  try {
    const jsonStart = message.indexOf('{');
    if (jsonStart !== -1) {
      const parsed = JSON.parse(message.slice(jsonStart)) as {
        error?: {
          details?: Array<Record<string, unknown>>;
        };
      };
      const details = parsed?.error?.details;
      if (Array.isArray(details)) {
        for (const item of details) {
          if (typeof item.retryDelay === 'string') {
            const parsedDelay = parseDurationStringToMs(item.retryDelay);
            if (parsedDelay !== null) {
              retryAfterMs = Math.max(retryAfterMs ?? 0, parsedDelay);
            }
          }
          if (Array.isArray(item.violations)) {
            for (const v of item.violations) {
              if (v && typeof v === 'object' && typeof (v as Record<string, unknown>).quotaId === 'string') {
                quotaIds.push((v as Record<string, unknown>).quotaId as string);
              }
            }
          }
        }
      }
    }
  } catch {
    // Non-JSON error message: fall back to text heuristics cleanly below
  }

  if (retryAfterMs === null) {
    const textRetryMatch = message.match(/please\s+retry\s+in\s+([0-9hms.]+)/i);
    if (textRetryMatch) {
      retryAfterMs = parseDurationStringToMs(textRetryMatch[1]);
    }
  }

  const combinedText = `${quotaIds.join(' ')} ${message}`;
  const isDailyOrHardQuota =
    /(?:PerDay|RequestsPerDay|TokensPerDay|requests?\s+per\s+day|daily\s+limit|"quotaValue"\s*:\s*"0"|limit:\s*0\b|billing\s+(?:not\s+enabled|account))/i.test(
      combinedText
    ) || (retryAfterMs !== null && retryAfterMs > 180_000);

  const isExplicitPerMinute = /(?:PerMinute|RequestsPerMinute|TokensPerMinute|per\s+minute|rate.?limit)/i.test(
    combinedText
  );

  const isQuotaExhausted = isDailyOrHardQuota && !isExplicitPerMinute
    ? true
    : isDailyOrHardQuota;

  return {
    retryAfterMs,
    isQuotaExhausted,
    quotaIds,
  };
}

export function classifyProviderError(err: unknown): {
  category: CallErrorCategory;
  message: string;
  httpStatus?: number;
  retryAfterMs?: number | null;
  isQuotaExhausted?: boolean;
} {
  const anyErr = err as
    | {
        status?: number;
        statusCode?: number;
        name?: string;
        message?: string;
        response?: { headers?: Headers };
        headers?: Record<string, string | undefined> | Headers;
      }
    | undefined;
  const status = anyErr?.status ?? anyErr?.statusCode;
  const rawMessage = anyErr?.message ?? String(err);
  const message = rawMessage.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]');
  const headers = anyErr?.response?.headers ?? anyErr?.headers ?? null;

  if (anyErr?.name === 'AbortError' || status === 408 || /timeout|aborted|deadline/i.test(message)) {
    if (status === 504) {
      return { category: 'server_5xx', message, httpStatus: 504 };
    }
    return { category: 'timeout', message, httpStatus: status };
  }
  if (status === 429 || /rate.?limit|quota|resource exhausted/i.test(message)) {
    const quotaInfo = parseProviderRateLimitAndQuota(message, headers);
    return {
      category: quotaInfo.isQuotaExhausted ? 'quota_exhausted' : 'rate_limit_429',
      message,
      httpStatus: 429,
      retryAfterMs: quotaInfo.retryAfterMs,
      isQuotaExhausted: quotaInfo.isQuotaExhausted,
    };
  }
  if (status === 401 || status === 403 || /api key|permission|unauthorized/i.test(message)) {
    return { category: 'auth_config', message, httpStatus: status };
  }
  if (status === 404 || /not found|unsupported model|model .* not available/i.test(message)) {
    return { category: 'model_unavailable', message, httpStatus: status ?? 404 };
  }
  if (typeof status === 'number' && status >= 500) {
    return { category: 'server_5xx', message, httpStatus: status };
  }
  return { category: 'unknown_error', message, httpStatus: status };
}

export function computeBackoffWithJitterMs(params: {
  attemptNumber: number; // 1-based failed attempt index
  retryPolicy: RetryPolicyConfig;
  retryAfterMs?: number | null;
  randomFn?: () => number;
}): number {
  const rand = (params.randomFn ?? Math.random)();
  const exp = params.retryPolicy.initialBackoffMs * Math.pow(2, params.attemptNumber - 1);
  const cappedExp = Math.min(params.retryPolicy.maxBackoffMs, exp);
  // Bounded full-jitter in [50%, 100%] of cappedExp plus any server-requested Retry-After
  const jittered = Math.round(cappedExp * (0.5 + rand * 0.5));
  if (params.retryAfterMs !== undefined && params.retryAfterMs !== null) {
    return Math.min(
      params.retryPolicy.maxRateLimitWaitMs,
      Math.max(jittered, params.retryAfterMs + Math.round(rand * 750))
    );
  }
  return jittered;
}

export interface GeminiClientOptions {
  retryPolicy?: Partial<RetryPolicyConfig>;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class GeminiBenchmarkClient implements ModelClient {
  private readonly ai: GoogleGenAI;
  private readonly retryPolicy: RetryPolicyConfig;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly randomFn: () => number;

  constructor(apiKey: string, options?: GeminiClientOptions) {
    if (!apiKey || apiKey.trim().length < 10) {
      throw new Error('A valid server-side GEMINI_API_KEY is required for live Gemini benchmark runs.');
    }
    this.ai = new GoogleGenAI({ apiKey: apiKey.trim() });
    this.retryPolicy = { ...DEFAULT_RETRY_POLICY, ...options?.retryPolicy };
    this.sleepFn = options?.sleepFn ?? defaultSleep;
    this.randomFn = options?.randomFn ?? Math.random;
  }

  public async checkAccess(modelId: BenchmarkModelId, timeoutMs = 15_000): Promise<{
    modelId: BenchmarkModelId;
    accessible: boolean;
    message: string;
    httpStatus?: number;
  }> {
    getModelRates(modelId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const modelInfo = await this.ai.models.get({
        model: modelId,
        config: {
          abortSignal: controller.signal,
          httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 1 } },
        },
      });

      const resolvedName = modelInfo.name ?? modelId;
      return {
        modelId,
        accessible: true,
        message: `Model endpoint accessible (${resolvedName}).`,
      };
    } catch (err) {
      const classified = classifyProviderError(err);
      return {
        modelId,
        accessible: false,
        message: classified.message,
        httpStatus: classified.httpStatus,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async generateStructuredJson(request: ModelCallRequest): Promise<ModelCallResult> {
    const overallStartIso = new Date().toISOString();
    const overallStartMs = performance.now();
    const callId = crypto.randomUUID();
    const attemptsHistory: RetryAttemptRecord[] = [];

    let transientRetriesUsed = 0;
    let rateLimitRetriesUsed = 0;
    let attempt = 0;

    while (true) {
      attempt += 1;
      const attemptStartIso = new Date().toISOString();
      const attemptStartMs = performance.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), request.timeoutMs);

      try {
        const thinkingLevel = resolveThinkingLevel(request.modelId, request.thinkingLevel);

        const response = await this.ai.models.generateContent({
          model: request.modelId,
          contents: request.prompt,
          config: {
            systemInstruction: request.systemInstruction,
            responseMimeType: 'application/json',
            responseJsonSchema: request.responseJsonSchema,
            temperature: request.temperature,
            maxOutputTokens: request.maxOutputTokens,
            ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
            abortSignal: controller.signal,
            // Explicitly disable opaque SDK-internal retries so every attempt, delay, and error is audited transparently
            httpOptions: {
              timeout: request.timeoutMs,
              retryOptions: { attempts: 1 },
            },
          },
        });

        clearTimeout(timer);
        const attemptDurationMs = Math.round(performance.now() - attemptStartMs);
        const attemptEndIso = new Date().toISOString();
        const rawText = response.text ?? null;
        const usage = extractProviderUsageTelemetry(response.usageMetadata);
        const cost = calculateCallCostUsd(request.modelId, usage);

        if (!rawText) {
          attemptsHistory.push({
            attempt,
            startedAt: attemptStartIso,
            completedAt: attemptEndIso,
            durationMs: attemptDurationMs,
            errorCategory: 'invalid_json',
            errorMessage: 'Model returned empty text payload.',
          });
          return {
            callId,
            stage: request.stage,
            scenarioId: request.scenarioId,
            modelId: request.modelId,
            attempt,
            retryCount: attempt - 1,
            attemptsHistory,
            startedAt: overallStartIso,
            completedAt: attemptEndIso,
            durationMs: Math.round(performance.now() - overallStartMs),
            rawText: null,
            parsedJson: null,
            usage,
            cost,
            errorCategory: 'invalid_json',
            errorMessage: 'Model returned empty text payload.',
          };
        }

        try {
          const parsedJson = JSON.parse(rawText);
          attemptsHistory.push({
            attempt,
            startedAt: attemptStartIso,
            completedAt: attemptEndIso,
            durationMs: attemptDurationMs,
            errorCategory: 'none',
            errorMessage: null,
          });
          return {
            callId,
            stage: request.stage,
            scenarioId: request.scenarioId,
            modelId: request.modelId,
            attempt,
            retryCount: attempt - 1,
            attemptsHistory,
            startedAt: overallStartIso,
            completedAt: attemptEndIso,
            durationMs: Math.round(performance.now() - overallStartMs),
            rawText,
            parsedJson,
            usage,
            cost,
            errorCategory: 'none',
            errorMessage: null,
          };
        } catch (parseErr) {
          const msg = `Malformed JSON output: ${(parseErr as Error).message}`;
          attemptsHistory.push({
            attempt,
            startedAt: attemptStartIso,
            completedAt: attemptEndIso,
            durationMs: attemptDurationMs,
            errorCategory: 'invalid_json',
            errorMessage: msg,
          });
          return {
            callId,
            stage: request.stage,
            scenarioId: request.scenarioId,
            modelId: request.modelId,
            attempt,
            retryCount: attempt - 1,
            attemptsHistory,
            startedAt: overallStartIso,
            completedAt: attemptEndIso,
            durationMs: Math.round(performance.now() - overallStartMs),
            rawText,
            parsedJson: null,
            usage,
            cost,
            errorCategory: 'invalid_json',
            errorMessage: msg,
          };
        }
      } catch (err) {
        clearTimeout(timer);
        const attemptDurationMs = Math.round(performance.now() - attemptStartMs);
        const attemptEndIso = new Date().toISOString();
        const classified = classifyProviderError(err);

        const isTransient =
          classified.category === 'server_5xx' || classified.category === 'timeout';
        const isTemporaryRateLimit =
          classified.category === 'rate_limit_429' && !classified.isQuotaExhausted;

        let delayMs: number | undefined;
        let shouldRetry = false;

        if (isTransient && transientRetriesUsed < this.retryPolicy.maxTransientRetries) {
          transientRetriesUsed += 1;
          delayMs = computeBackoffWithJitterMs({
            attemptNumber: transientRetriesUsed,
            retryPolicy: this.retryPolicy,
            retryAfterMs: classified.retryAfterMs,
            randomFn: this.randomFn,
          });
          shouldRetry = true;
        } else if (
          isTemporaryRateLimit &&
          rateLimitRetriesUsed < this.retryPolicy.maxRateLimitRetries
        ) {
          const requestedWait = classified.retryAfterMs ?? this.retryPolicy.initialBackoffMs * 4;
          if (requestedWait <= this.retryPolicy.maxRateLimitWaitMs) {
            rateLimitRetriesUsed += 1;
            delayMs = computeBackoffWithJitterMs({
              attemptNumber: rateLimitRetriesUsed,
              retryPolicy: this.retryPolicy,
              retryAfterMs: requestedWait,
              randomFn: this.randomFn,
            });
            shouldRetry = true;
          }
        }

        attemptsHistory.push({
          attempt,
          startedAt: attemptStartIso,
          completedAt: attemptEndIso,
          durationMs: attemptDurationMs,
          errorCategory: classified.category,
          httpStatus: classified.httpStatus,
          errorMessage: classified.message,
          ...(delayMs !== undefined ? { retryDelayMsApplied: delayMs } : {}),
        });

        if (shouldRetry && delayMs !== undefined) {
          await this.sleepFn(delayMs);
          continue;
        }

        const emptyUsage = extractProviderUsageTelemetry(null);
        return {
          callId,
          stage: request.stage,
          scenarioId: request.scenarioId,
          modelId: request.modelId,
          attempt,
          retryCount: attempt - 1,
          attemptsHistory,
          startedAt: overallStartIso,
          completedAt: attemptEndIso,
          durationMs: Math.round(performance.now() - overallStartMs),
          rawText: null,
          parsedJson: null,
          usage: emptyUsage,
          cost: calculateCallCostUsd(request.modelId, emptyUsage),
          errorCategory: classified.category,
          errorMessage: classified.message,
          httpStatus: classified.httpStatus,
          retryAfterMs: classified.retryAfterMs ?? null,
          isQuotaExhausted: classified.isQuotaExhausted ?? classified.category === 'quota_exhausted',
        };
      }
    }
  }
}
