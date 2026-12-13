import type {
  AiCostEventInput,
  AiUsageEventRecord,
  AvailabilityCompleteness,
} from './types';

export interface GeminiPricingEntry {
  modelId: string;
  provider: 'google-gemini';
  pricingVersion: string;
  effectiveFromIso: string; // YYYY-MM-DD
  effectiveUntilIso: string | null; // inclusive YYYY-MM-DD, null = open-ended
  currency: 'USD';
  inputUnitPricePer1M: number;
  outputUnitPricePer1M: number; // Applies to candidate output tokens + thinking tokens
  sourceDocumentation: string;
}

/**
 * Versioned official Gemini Developer API Paid Tier Standard pricing table.
 * Source: Google Gemini API Pricing documentation (gemini-api-guides/pricing.md).
 * Never derived from or coupled to customer credits.
 */
export const VERIFIED_GEMINI_PRICING_SCHEDULE: readonly GeminiPricingEntry[] = [
  {
    modelId: 'gemini-3.8-flash',
    provider: 'google-gemini',
    pricingVersion: 'google-gemini-api-2026-09-intro',
    effectiveFromIso: '2026-09-01',
    effectiveUntilIso: '2026-12-31',
    currency: 'USD',
    inputUnitPricePer1M: 0.75,
    outputUnitPricePer1M: 3.75,
    sourceDocumentation: 'ai.google.dev/gemini-api/docs/pricing#gemini-3.8-flash',
  },
  {
    modelId: 'gemini-3.8-flash',
    provider: 'google-gemini',
    pricingVersion: 'google-gemini-api-2027-01-standard',
    effectiveFromIso: '2027-01-01',
    effectiveUntilIso: null,
    currency: 'USD',
    inputUnitPricePer1M: 1.5,
    outputUnitPricePer1M: 7.5,
    sourceDocumentation: 'ai.google.dev/gemini-api/docs/pricing#gemini-3.8-flash',
  },
  {
    modelId: 'gemini-3.5-flash-lite',
    provider: 'google-gemini',
    pricingVersion: 'google-gemini-api-2026-07-standard',
    effectiveFromIso: '2026-07-21',
    effectiveUntilIso: null,
    currency: 'USD',
    inputUnitPricePer1M: 0.3,
    outputUnitPricePer1M: 2.5,
    sourceDocumentation: 'ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite',
  },
];

function roundUsd8(value: number): number {
  return Number(value.toFixed(8));
}

/**
 * Resolves the verified pricing entry effective at the given timestamp.
 * Returns null if the model or effective window has no verified pricing entry.
 */
export function lookupGeminiPricing(
  modelId: string,
  timestampIso: string
): GeminiPricingEntry | null {
  const datePart = timestampIso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    return null;
  }

  for (const entry of VERIFIED_GEMINI_PRICING_SCHEDULE) {
    if (entry.modelId !== modelId) continue;
    if (datePart < entry.effectiveFromIso) continue;
    if (entry.effectiveUntilIso !== null && datePart > entry.effectiveUntilIso) continue;
    return entry;
  }

  return null;
}

/**
 * Calculates System C actual provider USD expenditure strictly from System B actual token usage
 * and versioned official Gemini rates.
 *
 * Rules:
 * - Never estimates or fabricates missing tokens (missing values remain null).
 * - Preserves known cost components when usage metadata is partial and marks completeness as PARTIAL.
 * - Marks missing usage or missing pricing explicitly as UNAVAILABLE.
 * - Thinking tokens are billed at the verified output rate alongside candidate tokens.
 */
export function buildCostEventFromUsage(
  usageEvent: AiUsageEventRecord,
  calculatedAtIso: string = new Date().toISOString()
): AiCostEventInput {
  const pricing = lookupGeminiPricing(usageEvent.modelId, usageEvent.completedAt || calculatedAtIso);

  if (!pricing) {
    return {
      generationRunId: usageEvent.generationRunId,
      usageEventId: usageEvent.id,
      provider: 'google-gemini',
      modelId: usageEvent.modelId,
      pricingVersion: 'unverified-or-missing',
      pricingEffectiveDate: (usageEvent.completedAt || calculatedAtIso).slice(0, 10),
      currency: 'USD',
      inputTokensQty: usageEvent.promptTokens,
      outputTokensQty: usageEvent.candidatesTokens,
      thinkingTokensQty: usageEvent.thoughtsTokens,
      inputUnitPricePer1M: null,
      outputUnitPricePer1M: null,
      inputCostUsd: null,
      outputCostUsd: null,
      otherCostUsd: null,
      totalKnownCostUsd: null,
      costCompleteness: 'UNAVAILABLE',
      incompletenessReason: `No verified official pricing entry for model "${usageEvent.modelId}".`,
      calculatedAt: calculatedAtIso,
    };
  }

  if (usageEvent.usageSource !== 'provider_reported') {
    return {
      generationRunId: usageEvent.generationRunId,
      usageEventId: usageEvent.id,
      provider: 'google-gemini',
      modelId: usageEvent.modelId,
      pricingVersion: pricing.pricingVersion,
      pricingEffectiveDate: pricing.effectiveFromIso,
      currency: 'USD',
      inputTokensQty: null,
      outputTokensQty: null,
      thinkingTokensQty: null,
      inputUnitPricePer1M: pricing.inputUnitPricePer1M,
      outputUnitPricePer1M: pricing.outputUnitPricePer1M,
      inputCostUsd: null,
      outputCostUsd: null,
      otherCostUsd: null,
      totalKnownCostUsd: null,
      costCompleteness: 'UNAVAILABLE',
      incompletenessReason: 'Provider usage metadata was unavailable for this attempt.',
      calculatedAt: calculatedAtIso,
    };
  }

  const hasInput = usageEvent.promptTokens !== null;
  const hasCandidates = usageEvent.candidatesTokens !== null;

  const inputCostUsd = hasInput
    ? roundUsd8((usageEvent.promptTokens! / 1_000_000) * pricing.inputUnitPricePer1M)
    : null;

  const billableOutputTokens = hasCandidates
    ? usageEvent.candidatesTokens! + (usageEvent.thoughtsTokens ?? 0)
    : null;

  const outputCostUsd =
    billableOutputTokens !== null
      ? roundUsd8((billableOutputTokens / 1_000_000) * pricing.outputUnitPricePer1M)
      : null;

  let costCompleteness: AvailabilityCompleteness = 'UNAVAILABLE';
  let totalKnownCostUsd: number | null = null;
  let incompletenessReason: string | null = null;

  if (inputCostUsd !== null && outputCostUsd !== null) {
    totalKnownCostUsd = roundUsd8(inputCostUsd + outputCostUsd);
    if (usageEvent.usageAvailabilityStatus === 'COMPLETE') {
      costCompleteness = 'COMPLETE';
    } else {
      costCompleteness = 'PARTIAL';
      incompletenessReason = 'Token usage availability was PARTIAL (for example, unseparated thinking or total field mismatch).';
    }
  } else if (inputCostUsd !== null || outputCostUsd !== null) {
    costCompleteness = 'PARTIAL';
    totalKnownCostUsd = roundUsd8((inputCostUsd ?? 0) + (outputCostUsd ?? 0));
    incompletenessReason =
      inputCostUsd === null
        ? 'Prompt token count was omitted by provider response; only output cost is known.'
        : 'Candidate output token count was omitted by provider response; only input cost is known.';
  } else {
    costCompleteness = 'UNAVAILABLE';
    totalKnownCostUsd = null;
    incompletenessReason = 'Both prompt and candidate output token counts were missing.';
  }

  return {
    generationRunId: usageEvent.generationRunId,
    usageEventId: usageEvent.id,
    provider: 'google-gemini',
    modelId: usageEvent.modelId,
    pricingVersion: pricing.pricingVersion,
    pricingEffectiveDate: pricing.effectiveFromIso,
    currency: 'USD',
    inputTokensQty: usageEvent.promptTokens,
    outputTokensQty: usageEvent.candidatesTokens,
    thinkingTokensQty: usageEvent.thoughtsTokens,
    inputUnitPricePer1M: pricing.inputUnitPricePer1M,
    outputUnitPricePer1M: pricing.outputUnitPricePer1M,
    inputCostUsd,
    outputCostUsd,
    otherCostUsd: 0,
    totalKnownCostUsd,
    costCompleteness,
    incompletenessReason,
    calculatedAt: calculatedAtIso,
  };
}
