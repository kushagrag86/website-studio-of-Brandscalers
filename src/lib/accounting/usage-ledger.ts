import type {
  AiUsageEventInput,
  AiUsageEventRecord,
  AvailabilityCompleteness,
  UsageOutcome,
} from './types';
import { lookupGeminiPricing } from './pricing';

function asNullableNonNegativeInt(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
    return null;
  }
  return Math.trunc(val);
}

/**
 * Normalizes raw provider usageMetadata for System B durable accounting.
 * - Preserves explicit 0 values cleanly as 0.
 * - Preserves missing/undefined/invalid fields strictly as null (never 0 or estimated numbers).
 */
export function normalizeUsageMetadata(raw: unknown): {
  promptTokens: number | null;
  candidatesTokens: number | null;
  thoughtsTokens: number | null;
  totalTokens: number | null;
  usageSource: 'provider_reported' | 'unavailable';
  usageAvailabilityStatus: AvailabilityCompleteness;
} {
  if (!raw || typeof raw !== 'object') {
    return {
      promptTokens: null,
      candidatesTokens: null,
      thoughtsTokens: null,
      totalTokens: null,
      usageSource: 'unavailable',
      usageAvailabilityStatus: 'UNAVAILABLE',
    };
  }

  const meta = raw as Record<string, unknown>;
  const promptTokens = asNullableNonNegativeInt(meta.promptTokenCount);
  const candidatesTokens = asNullableNonNegativeInt(meta.candidatesTokenCount);
  const thoughtsTokens = asNullableNonNegativeInt(meta.thoughtsTokenCount);
  const totalTokens = asNullableNonNegativeInt(meta.totalTokenCount);

  const hasAny =
    promptTokens !== null ||
    candidatesTokens !== null ||
    thoughtsTokens !== null ||
    totalTokens !== null;

  if (!hasAny) {
    return {
      promptTokens: null,
      candidatesTokens: null,
      thoughtsTokens: null,
      totalTokens: null,
      usageSource: 'unavailable',
      usageAvailabilityStatus: 'UNAVAILABLE',
    };
  }

  const hasCoreBreakdown = promptTokens !== null && candidatesTokens !== null && totalTokens !== null;
  return {
    promptTokens,
    candidatesTokens,
    thoughtsTokens,
    totalTokens,
    usageSource: 'provider_reported',
    usageAvailabilityStatus: hasCoreBreakdown ? 'COMPLETE' : 'PARTIAL',
  };
}

export function buildAiUsageEventInput(params: {
  generationRunId: string | null;
  logicalRequestId: string;
  parentRequestId?: string | null;
  attemptNumber: number;
  stage: string;
  modelId: string;
  modelConfigVersion: string;
  providerRequestId?: string | null;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  outcome: UsageOutcome;
  errorClassification: string | null;
  rawUsageMetadata: unknown;
}): AiUsageEventInput {
  const normalized = normalizeUsageMetadata(params.rawUsageMetadata);
  const pricing = lookupGeminiPricing(params.modelId, params.completedAt);

  return {
    generationRunId: params.generationRunId,
    logicalRequestId: params.logicalRequestId,
    parentRequestId: params.parentRequestId ?? null,
    attemptNumber: Math.max(1, Math.trunc(params.attemptNumber)),
    stage: params.stage,
    provider: 'google-gemini',
    modelId: params.modelId,
    modelConfigVersion: params.modelConfigVersion,
    providerRequestId: params.providerRequestId ?? null,
    startedAt: params.startedAt,
    completedAt: params.completedAt,
    durationMs: Math.max(0, Math.trunc(params.durationMs)),
    outcome: params.outcome,
    errorClassification: params.errorClassification,
    promptTokens: normalized.promptTokens,
    candidatesTokens: normalized.candidatesTokens,
    thoughtsTokens: normalized.thoughtsTokens,
    totalTokens: normalized.totalTokens,
    usageSource: normalized.usageSource,
    usageAvailabilityStatus: normalized.usageAvailabilityStatus,
    pricingVersion: pricing?.pricingVersion ?? null,
  };
}

export interface AggregateUsageSummary {
  totalAttempts: number;
  succeededAttempts: number;
  failedAttempts: number;
  retryAttempts: number;
  knownPromptTokens: number | null;
  knownCandidatesTokens: number | null;
  knownThoughtsTokens: number | null;
  knownTotalTokens: number | null;
  completeness: AvailabilityCompleteness;
}

export function summarizeUsageEvents(events: readonly AiUsageEventRecord[]): AggregateUsageSummary {
  if (events.length === 0) {
    return {
      totalAttempts: 0,
      succeededAttempts: 0,
      failedAttempts: 0,
      retryAttempts: 0,
      knownPromptTokens: null,
      knownCandidatesTokens: null,
      knownThoughtsTokens: null,
      knownTotalTokens: null,
      completeness: 'UNAVAILABLE',
    };
  }

  let promptSum = 0;
  let hasPrompt = false;
  let candSum = 0;
  let hasCand = false;
  let thoughtSum = 0;
  let hasThought = false;
  let totalSum = 0;
  let hasTotal = false;
  let hasMissing = false;

  for (const e of events) {
    if (e.usageAvailabilityStatus !== 'COMPLETE') {
      hasMissing = true;
    }
    if (e.promptTokens !== null) {
      hasPrompt = true;
      promptSum += e.promptTokens;
    } else {
      hasMissing = true;
    }
    if (e.candidatesTokens !== null) {
      hasCand = true;
      candSum += e.candidatesTokens;
    } else {
      hasMissing = true;
    }
    if (e.thoughtsTokens !== null) {
      hasThought = true;
      thoughtSum += e.thoughtsTokens;
    }
    if (e.totalTokens !== null) {
      hasTotal = true;
      totalSum += e.totalTokens;
    } else {
      hasMissing = true;
    }
  }

  const anyReported = hasPrompt || hasCand || hasThought || hasTotal;

  return {
    totalAttempts: events.length,
    succeededAttempts: events.filter((e) => e.outcome === 'succeeded').length,
    failedAttempts: events.filter((e) => e.outcome !== 'succeeded').length,
    retryAttempts: events.filter((e) => e.attemptNumber > 1).length,
    knownPromptTokens: hasPrompt ? promptSum : null,
    knownCandidatesTokens: hasCand ? candSum : null,
    knownThoughtsTokens: hasThought ? thoughtSum : null,
    knownTotalTokens: hasTotal ? totalSum : null,
    completeness: !anyReported ? 'UNAVAILABLE' : hasMissing ? 'PARTIAL' : 'COMPLETE',
  };
}
