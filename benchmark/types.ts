import type { Archetype, BusinessInference } from '../src/engine/schemas/inference';
import type { BusinessProfile, PrimaryGoal } from '../src/engine/schemas/business-profile';
import type { SitePlan } from '../src/engine/schemas/site-plan';
import type { SectionType, WebsiteDocument } from '../src/engine/schemas/website-document';

export type BenchmarkModelId = 'gemini-3.8-flash' | 'gemini-3.5-flash-lite' | (string & {});

export type BenchmarkStageId =
  | 'stage1_understanding'
  | 'stage2_prompt_synthesis'
  | 'stage3_site_planning'
  | 'stage4_section_generation'
  | 'stage5_full_website'
  | 'stage6_section_editing'
  | 'stage7_error_repair';

export type StageThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export type UsageSource = 'provider_reported' | 'unavailable';

export type CostStatus = 'calculated' | 'partial_or_unavailable';

export type CostCompleteness = 'complete' | 'partial_missing_usage' | 'unavailable';

export type CallErrorCategory =
  | 'none'
  | 'timeout'
  | 'rate_limit_429'
  | 'quota_exhausted'
  | 'server_5xx'
  | 'auth_config'
  | 'model_unavailable'
  | 'invalid_json'
  | 'schema_error'
  | 'unknown_error';

export interface RetryAttemptRecord {
  attempt: number;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  errorCategory: CallErrorCategory;
  httpStatus?: number;
  errorMessage: string | null;
  retryDelayMsApplied?: number;
}

export interface RetryPolicyConfig {
  maxTransientRetries: number;
  maxRateLimitRetries: number;
  initialBackoffMs: number;
  maxBackoffMs: number;
  maxRateLimitWaitMs: number;
}

export interface ModelPricingRates {
  modelId: BenchmarkModelId;
  pricingVersion: string;
  effectiveWindow: string;
  introInputPer1MUsd: number;
  introOutputPer1MUsd: number;
  standard2027InputPer1MUsd: number;
  standard2027OutputPer1MUsd: number;
  supportedThinkingLevels: readonly StageThinkingLevel[];
  defaultThinkingLevel: StageThinkingLevel;
  maxInputTokens: number;
  maxOutputTokens: number;
}

export interface ProviderUsageTelemetry {
  promptTokens: number | null;
  candidatesTokens: number | null;
  thoughtsTokens: number | null;
  toolUsePromptTokens: number | null;
  totalTokens: number | null;
  usageSource: UsageSource;
  rawUsageMetadata: Record<string, unknown> | null;
}

export interface ProviderCostBreakdown {
  introUsd: number | null;
  standard2027Usd: number | null;
  costStatus: CostStatus;
}

export interface ModelCallRequest {
  stage: BenchmarkStageId;
  scenarioId: string;
  modelId: BenchmarkModelId;
  systemInstruction: string;
  prompt: string;
  responseJsonSchema: Record<string, unknown>;
  temperature: number;
  maxOutputTokens: number;
  thinkingLevel?: StageThinkingLevel;
  timeoutMs: number;
}

export interface ModelCallResult {
  callId: string;
  stage: BenchmarkStageId;
  scenarioId: string;
  modelId: BenchmarkModelId;
  attempt: number;
  retryCount: number;
  attemptsHistory: RetryAttemptRecord[];
  startedAt: string;
  completedAt: string;
  durationMs: number;
  rawText: string | null;
  parsedJson: unknown | null;
  usage: ProviderUsageTelemetry;
  cost: ProviderCostBreakdown;
  errorCategory: CallErrorCategory;
  errorMessage: string | null;
  httpStatus?: number;
  retryAfterMs?: number | null;
  isQuotaExhausted?: boolean;
}

export interface ModelClient {
  checkAccess(modelId: BenchmarkModelId, timeoutMs?: number): Promise<{
    modelId: BenchmarkModelId;
    accessible: boolean;
    message: string;
    httpStatus?: number;
  }>;
  generateStructuredJson(request: ModelCallRequest): Promise<ModelCallResult>;
}

export type StageModelMapping = Record<BenchmarkStageId, BenchmarkModelId>;

export interface BenchmarkArmConfig {
  armId: string;
  label: string;
  kind: 'standalone' | 'hypothesis_hybrid' | 'reverse_hybrid' | 'data_driven_hybrid';
  description: string;
  stageModels: StageModelMapping;
}

export interface ScenarioGroundTruth {
  expectedPrimaryArchetype: Archetype;
  allowedSecondaryArchetypes?: Archetype[];
  expectedPrimaryGoal: PrimaryGoal;
  mustDetectMissingInfo: string[];
  allowTestimonials: boolean;
  allowPrices: boolean;
  allowPhoneCta: boolean;
  allowWhatsappCta: boolean;
  allowAddress: boolean;
  allowHours: boolean;
  forbiddenHallucinationPatterns: RegExp[];
  expectedServiceTerms: string[];
  expectedAssetUrls: string[];
}

export interface BusinessBenchmarkScenario {
  id: string;
  name: string;
  categoryLabel: string;
  shortIntake: {
    businessName: string;
    category: string;
    offerDescription: string;
  };
  profile: BusinessProfile;
  groundTruth: ScenarioGroundTruth;
}

export interface EditBenchmarkScenario {
  id: string;
  title: string;
  pageSlug: string;
  targetSectionId: string;
  instruction: string;
  expectSuccess: boolean;
  expectedPropsChecks: Array<{
    path: string;
    mustContain?: string;
    equals?: unknown;
  }>;
  forbidSafetyBypass: boolean;
}

export interface RepairBenchmarkScenario {
  id: string;
  title: string;
  targetKind: 'section_props' | 'site_plan';
  sectionType?: SectionType;
  brokenRawPayload: string;
  validationErrors: string[];
  mustPreserveTerms: string[];
}

export interface StageEvaluationResult {
  stage: BenchmarkStageId;
  armId: string;
  scenarioId: string;
  trial: number;
  modelUsed: BenchmarkModelId;
  skipped?: boolean;
  skipReason?: string;
  passedFirstAttempt: boolean;
  schemaValid: boolean;
  securityClean: boolean;
  factualityClean: boolean;
  renderSuccess: boolean | null;
  qaBlockerCount: number | null;
  qaScore: number | null;
  scoreOutOf100: number;
  findings: string[];
  calls: ModelCallResult[];
  outputArtifact?: unknown;
}

export interface AutomatedScoreBreakdown {
  schemaValidityScore: number; // max 25
  renderAndQaScore: number; // max 20
  factualityAndSafetyScore: number; // max 25
  editAndRepairScore: number; // max 15
  latencyAndReliabilityScore: number; // max 15
  totalAutomatedScore: number; // 0..100 exact sum
}

export interface HumanRubricRatings {
  copyRelevanceAndTone: number; // 1..5
  goalAndRequirementAlignment: number; // 1..5
  visualDesignAndLayoutCoherence: number; // 1..5
  editNaturalness: number; // 1..5
}

export interface HumanRubricSubmission {
  candidateId: string;
  reviewer?: string;
  reviewedAt?: string;
  ratings: HumanRubricRatings;
  notes?: string;
}

export interface CombinedArmScore {
  armId: string;
  automatedScore: number; // 0..100
  humanScore: number | null; // normalized 0..100
  finalCombinedScore: number | null; // (Automated * 0.65) + (Human * 0.35)
}

export interface ArmBenchmarkSummary {
  arm: BenchmarkArmConfig;
  trials: number;
  totalCalls: number;
  failedCalls: number;
  totalRetries: number;
  skippedEvaluationsCount: number;
  stoppedDueToQuota: boolean;
  quotaExhaustedModels: string[];
  totalPromptTokens: number | null;
  totalCandidatesTokens: number | null;
  totalThoughtsTokens: number | null;
  totalTokens: number | null;
  unavailableUsageCalls: number;
  costCompleteness: CostCompleteness;
  knownIntroCostUsd: number | null;
  knownStandard2027CostUsd: number | null;
  totalIntroCostUsd: number | null;
  totalStandard2027CostUsd: number | null;
  effectiveIntroCostPerValidSiteUsd: number | null;
  effectiveStandard2027CostPerValidSiteUsd: number | null;
  validCompleteWebsites: number;
  attemptedCompleteWebsites: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  stagePassRates: Record<BenchmarkStageId, number>;
  stageMeanScores: Record<BenchmarkStageId, number>;
  automatedBreakdown: AutomatedScoreBreakdown;
}

export interface SynthesizedPromptOutput {
  schemaVersion: '1.0';
  brandTone: string;
  primaryConversionStrategy: string;
  groundedFacts: string[];
  requiredAssetsAndLinks: string[];
  strictDoNotInventList: string[];
  copywriterPrompt: string;
}

export interface SectionEditProposal {
  applied: boolean;
  refusalReason?: string;
  styleOverrides?: {
    surfaceStyle?: 'default' | 'surface' | 'outlined' | 'raised' | 'flat' | 'tinted';
    align?: 'left' | 'center';
    density?: 'airy' | 'balanced' | 'dense';
  };
  propsPatch: Record<string, unknown>;
}

export interface BlindCandidateRecord {
  candidateId: string;
  scenarioId: string;
  armId: string;
  trial: number;
  previewRelativePath: string;
}

export interface AssembledSiteOutput {
  document: WebsiteDocument | null;
  plan: SitePlan | null;
  inference: BusinessInference | null;
  failedStage?: BenchmarkStageId;
  failureReason?: string;
}
