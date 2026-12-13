import { describe, expect, it } from 'vitest';
import {
  buildAiUsageEventInput,
  buildCostEventFromUsage,
  detectReconciliationDiscrepancies,
  lookupGeminiPricing,
  normalizeUsageMetadata,
  summarizeUsageEvents,
  type AiCostEventRecord,
  type AiUsageEventRecord,
  type GenerationRunRecord,
} from '../../src/lib/accounting';
import type { CreditTransactionRecord } from '../../src/lib/persistence/types';

describe('Phase 3: Internal Usage Telemetry (System B), Provider USD Cost (System C) & Reconciliation', () => {
  it('distinguishes explicit zero token counts from missing null values cleanly', () => {
    const withZeroThoughts = normalizeUsageMetadata({
      promptTokenCount: 500,
      candidatesTokenCount: 200,
      thoughtsTokenCount: 0,
      totalTokenCount: 700,
    });
    expect(withZeroThoughts.thoughtsTokens).toBe(0);
    expect(withZeroThoughts.usageSource).toBe('provider_reported');
    expect(withZeroThoughts.usageAvailabilityStatus).toBe('COMPLETE');

    const withOmittedBreakdown = normalizeUsageMetadata({
      promptTokenCount: 500,
      totalTokenCount: 500,
    });
    expect(withOmittedBreakdown.candidatesTokens).toBeNull();
    expect(withOmittedBreakdown.thoughtsTokens).toBeNull();
    expect(withOmittedBreakdown.usageAvailabilityStatus).toBe('PARTIAL');

    const completelyMissing = normalizeUsageMetadata(null);
    expect(completelyMissing.promptTokens).toBeNull();
    expect(completelyMissing.totalTokens).toBeNull();
    expect(completelyMissing.usageSource).toBe('unavailable');
    expect(completelyMissing.usageAvailabilityStatus).toBe('UNAVAILABLE');
  });

  it('uses versioned effective official Gemini USD pricing windows and handles missing pricing safely', () => {
    const introRate = lookupGeminiPricing('gemini-3.8-flash', '2026-12-12T10:00:00Z');
    expect(introRate?.inputUnitPricePer1M).toBe(0.75);
    expect(introRate?.outputUnitPricePer1M).toBe(3.75);

    const stdRate = lookupGeminiPricing('gemini-3.8-flash', '2027-01-05T10:00:00Z');
    expect(stdRate?.inputUnitPricePer1M).toBe(1.5);
    expect(stdRate?.outputUnitPricePer1M).toBe(7.5);

    const liteRate = lookupGeminiPricing('gemini-3.5-flash-lite', '2026-12-12T10:00:00Z');
    expect(liteRate?.inputUnitPricePer1M).toBe(0.3);
    expect(liteRate?.outputUnitPricePer1M).toBe(2.5);

    expect(lookupGeminiPricing('unverified-experimental-model', '2026-12-12T10:00:00Z')).toBeNull();
  });

  it('calculates USD expenditure including thinking tokens at output rate and marks PARTIAL / UNAVAILABLE accurately', () => {
    const completeUsage: AiUsageEventRecord = {
      ...buildAiUsageEventInput({
        generationRunId: 'run-1',
        logicalRequestId: 'req-1',
        attemptNumber: 1,
        stage: 'stage1_understanding',
        modelId: 'gemini-3.8-flash',
        modelConfigVersion: 'phase3-v1.0',
        startedAt: '2026-12-12T10:00:00.000Z',
        completedAt: '2026-12-12T10:00:02.000Z',
        durationMs: 2000,
        outcome: 'succeeded',
        errorClassification: null,
        rawUsageMetadata: {
          promptTokenCount: 1_000_000,
          candidatesTokenCount: 500_000,
          thoughtsTokenCount: 500_000,
          totalTokenCount: 2_000_000,
        },
      }),
      id: 'usage-1',
      parentRequestId: null,
      providerRequestId: null,
      createdAt: '2026-12-12T10:00:02.000Z',
    };

    const fullCost = buildCostEventFromUsage(completeUsage, '2026-12-12T10:00:02.000Z');
    // 1M input * $0.75 + (0.5M cand + 0.5M thinking) * $3.75 = $4.50
    expect(fullCost.inputCostUsd).toBe(0.75);
    expect(fullCost.outputCostUsd).toBe(3.75);
    expect(fullCost.totalKnownCostUsd).toBe(4.5);
    expect(fullCost.costCompleteness).toBe('COMPLETE');

    const partialUsage: AiUsageEventRecord = {
      ...completeUsage,
      id: 'usage-partial',
      candidatesTokens: null,
      thoughtsTokens: null,
      totalTokens: null,
      usageAvailabilityStatus: 'PARTIAL',
    };
    const partialCost = buildCostEventFromUsage(partialUsage, '2026-12-12T10:00:02.000Z');
    expect(partialCost.costCompleteness).toBe('PARTIAL');
    expect(partialCost.inputCostUsd).toBe(0.75);
    expect(partialCost.outputCostUsd).toBeNull();
    expect(partialCost.totalKnownCostUsd).toBe(0.75);

    const noUsage: AiUsageEventRecord = {
      ...completeUsage,
      id: 'usage-missing',
      promptTokens: null,
      candidatesTokens: null,
      thoughtsTokens: null,
      totalTokens: null,
      usageSource: 'unavailable',
      usageAvailabilityStatus: 'UNAVAILABLE',
    };
    const unavailableCost = buildCostEventFromUsage(noUsage, '2026-12-12T10:00:02.000Z');
    expect(unavailableCost.costCompleteness).toBe('UNAVAILABLE');
    expect(unavailableCost.totalKnownCostUsd).toBeNull();

    const summary = summarizeUsageEvents([completeUsage, noUsage]);
    expect(summary.totalAttempts).toBe(2);
    expect(summary.completeness).toBe('PARTIAL');
    expect(summary.knownPromptTokens).toBe(1_000_000);
  });

  it('detects all critical cross-ledger reconciliation anomalies', () => {
    const baseRun: GenerationRunRecord = {
      id: 'run-broken',
      userId: 'user-1',
      projectId: 'proj-1',
      revisionId: 'rev-1',
      creditTransactionId: 'tx-1',
      operationType: 'ai_build',
      idempotencyKey: 'k-1',
      requestPayloadHash: 'h-1',
      state: 'SUCCEEDED',
      modelConfigVersion: 'phase3-v1.0',
      errorCode: null,
      safeErrorMessage: null,
      startedAt: '2026-12-12T10:00:00Z',
      completedAt: '2026-12-12T10:00:05Z',
      createdAt: '2026-12-12T10:00:00Z',
      updatedAt: '2026-12-12T10:00:05Z',
    };

    const usage: AiUsageEventRecord = {
      id: 'u-1',
      generationRunId: 'run-broken',
      logicalRequestId: 'lr-1',
      parentRequestId: null,
      attemptNumber: 1,
      stage: 'stage1_understanding',
      provider: 'google-gemini',
      modelId: 'gemini-3.8-flash',
      modelConfigVersion: 'phase3-v1.0',
      providerRequestId: null,
      startedAt: '2026-12-12T10:00:01Z',
      completedAt: '2026-12-12T10:00:02Z',
      durationMs: 1000,
      outcome: 'succeeded',
      errorClassification: null,
      promptTokens: 100,
      candidatesTokens: 50,
      thoughtsTokens: null,
      totalTokens: null,
      usageSource: 'provider_reported',
      usageAvailabilityStatus: 'PARTIAL',
      pricingVersion: 'google-gemini-api-2026-09-intro',
      createdAt: '2026-12-12T10:00:02Z',
    };

    // Wrong credit amount (-100 instead of -250) + STILL reserved instead of committed + missing cost event!
    const badTx: CreditTransactionRecord = {
      id: 'tx-1',
      userId: 'user-1',
      projectId: 'proj-1',
      idempotencyKey: 'run:run-broken:reserve',
      operationType: 'ai_build',
      creditsDelta: -100,
      status: 'reserved',
      relatedTransactionId: null,
      createdAt: '2026-12-12T10:00:00Z',
    };

    const findings = detectReconciliationDiscrepancies({
      runs: [baseRun],
      usageEvents: [usage, { ...usage, id: 'u-dup' }],
      costEvents: [] as AiCostEventRecord[],
      creditTransactions: [badTx],
      expectedProviderAttemptCountByRunId: new Map([['run-broken', 5]]),
    });

    const codes = new Set(findings.map((f) => f.findingCode));
    expect(codes.has('DUPLICATE_USAGE_EVENT')).toBe(true);
    expect(codes.has('MISSING_OR_PARTIAL_TOKEN_COUNT')).toBe(true);
    expect(codes.has('USAGE_WITHOUT_COST_EVENT')).toBe(true);
    expect(codes.has('SUCCEEDED_BUILD_WITHOUT_COMMITTED_CHARGE')).toBe(true);
    expect(codes.has('PROVIDER_ATTEMPTS_MISSING_USAGE')).toBe(true);
  });
});
