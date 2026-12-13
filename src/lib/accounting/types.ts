export const GENERATION_RUN_STATES = [
  'CREATED',
  'AUTHORIZED',
  'CREDITS_RESERVED',
  'UNDERSTANDING',
  'PROMPT_SYNTHESIS',
  'SITE_PLANNING',
  'SECTION_GENERATION',
  'VALIDATING',
  'ASSEMBLING',
  'PERSISTING',
  'SUCCEEDED',
  'STATIC_FALLBACK_SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'REFUNDED',
] as const;

export type GenerationRunState = (typeof GENERATION_RUN_STATES)[number];

export type GenerationOperationType = 'ai_build' | 'ai_edit' | 'static_fallback';

export type UsageOutcome =
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  | 'rate_limited'
  | 'quota_exhausted';

export type UsageSource = 'provider_reported' | 'unavailable';

export type AvailabilityCompleteness = 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE';

export interface GenerationRunRecord {
  id: string;
  userId: string | null;
  projectId: string | null;
  revisionId: string | null;
  creditTransactionId: string | null;
  operationType: GenerationOperationType;
  idempotencyKey: string;
  requestPayloadHash: string;
  state: GenerationRunState;
  modelConfigVersion: string;
  errorCode: string | null;
  safeErrorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GenerationStageEventRecord {
  id: string;
  generationRunId: string;
  fromState: GenerationRunState | null;
  toState: GenerationRunState;
  stage: string;
  status: 'entered' | 'succeeded' | 'failed' | 'skipped';
  errorCode: string | null;
  diagnosticsJson: Record<string, unknown> | null;
  createdAt: string;
}

export interface AiUsageEventInput {
  generationRunId: string | null;
  logicalRequestId: string;
  parentRequestId?: string | null;
  attemptNumber: number;
  stage: string;
  provider: 'google-gemini';
  modelId: string;
  modelConfigVersion: string;
  providerRequestId?: string | null;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  outcome: UsageOutcome;
  errorClassification: string | null;
  promptTokens: number | null;
  candidatesTokens: number | null;
  thoughtsTokens: number | null;
  totalTokens: number | null;
  usageSource: UsageSource;
  usageAvailabilityStatus: AvailabilityCompleteness;
  pricingVersion: string | null;
}

export interface AiUsageEventRecord extends AiUsageEventInput {
  id: string;
  parentRequestId: string | null;
  providerRequestId: string | null;
  createdAt: string;
}

export interface AiCostEventInput {
  generationRunId: string | null;
  usageEventId: string;
  provider: 'google-gemini';
  modelId: string;
  pricingVersion: string;
  pricingEffectiveDate: string;
  currency: 'USD';
  inputTokensQty: number | null;
  outputTokensQty: number | null;
  thinkingTokensQty: number | null;
  inputUnitPricePer1M: number | null;
  outputUnitPricePer1M: number | null;
  inputCostUsd: number | null;
  outputCostUsd: number | null;
  otherCostUsd: number | null;
  totalKnownCostUsd: number | null;
  costCompleteness: AvailabilityCompleteness;
  incompletenessReason: string | null;
  calculatedAt: string;
}

export interface AiCostEventRecord extends AiCostEventInput {
  id: string;
  createdAt: string;
}

export interface ReconciliationFindingInput {
  generationRunId?: string | null;
  creditTransactionId?: string | null;
  usageEventId?: string | null;
  costEventId?: string | null;
  findingCode: string;
  severity: 'P0' | 'P1' | 'P2';
  expectedState: string;
  actualState: string;
  resolutionStatus?: 'open' | 'acknowledged' | 'resolved';
}

export interface ReconciliationFindingRecord extends ReconciliationFindingInput {
  id: string;
  generationRunId: string | null;
  creditTransactionId: string | null;
  usageEventId: string | null;
  costEventId: string | null;
  resolutionStatus: 'open' | 'acknowledged' | 'resolved';
  createdAt: string;
}
