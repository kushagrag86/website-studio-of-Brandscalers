import { EnvConfigurationError, getServerEnv, type ServerEnv } from '../../lib/env';

export type GenerationStageKey =
  | 'stage1_understanding'
  | 'stage2_prompt_synthesis'
  | 'stage3_site_planning'
  | 'stage4_section_generation'
  | 'stage5_assembly';

export type AiRoutedOperationKey =
  | Exclude<GenerationStageKey, 'stage5_assembly'>
  | 'edit'
  | 'repair';

export type ApprovedGeminiModelId = 'gemini-3.8-flash' | 'gemini-3.5-flash-lite';
export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface StageModelAssignment {
  stage: GenerationStageKey | 'edit' | 'repair';
  responsibility: string;
  executionMode: 'gemini_ai' | 'deterministic_workflow';
  modelId: string | null;
  thinkingLevel: ThinkingLevel | null;
  benchmarkStatus:
    | 'benchmarked_approved'
    | 'unbenchmarked_override'
    | 'unbenchmarked_configurable_default'
    | 'deterministic';
  allowFallback: false;
}

export interface ModelRoutingConfiguration {
  configVersion: string;
  provider: 'google-gemini';
  assignments: Record<GenerationStageKey | 'edit' | 'repair', StageModelAssignment>;
}

export interface ModelConfigValidationResult {
  valid: boolean;
  configVersion: string;
  hasApiKey: boolean;
  issues: string[];
  warnings: string[];
  routing: ModelRoutingConfiguration | null;
}

export const APPROVED_GEMINI_MODELS: ReadonlySet<string> = new Set<ApprovedGeminiModelId>([
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
]);

export const GENERATION_MODEL_CONFIG_VERSION = 'phase3-v1.0';

const DEFAULT_STAGE_MODELS: Record<AiRoutedOperationKey, ApprovedGeminiModelId> = {
  stage1_understanding: 'gemini-3.8-flash',
  stage2_prompt_synthesis: 'gemini-3.8-flash',
  stage3_site_planning: 'gemini-3.5-flash-lite',
  stage4_section_generation: 'gemini-3.5-flash-lite',
  edit: 'gemini-3.5-flash-lite',
  repair: 'gemini-3.5-flash-lite',
};

const STAGE_RESPONSIBILITIES: Record<GenerationStageKey | 'edit' | 'repair', string> = {
  stage1_understanding: 'Business understanding and verified fact extraction',
  stage2_prompt_synthesis: 'Generation brief and visual prompt synthesis',
  stage3_site_planning: 'Structured site plan, pages, and section allocation',
  stage4_section_generation: 'Schema-validated section content generation',
  stage5_assembly: 'Deterministic website assembly, completeness validation, and SSR verification',
  edit: 'Targeted single-section website edit (configurable unbenchmarked default)',
  repair: 'Bounded schema repair using explicit repair assignment (configurable unbenchmarked default)',
};

const CLIENT_MODEL_OVERRIDE_KEYS = [
  'model',
  'modelId',
  'stageModels',
  'modelRouting',
  'provider',
  'aiProvider',
  'geminiModel',
  'editModel',
  'repairModel',
  'fallbackModel',
] as const;

/**
 * Gemini 3.8 Flash accepts 'low' | 'medium' | 'high' thinking levels ('minimal' is rejected by API).
 * Gemini 3.5 Flash-Lite supports 'minimal' | 'low' | 'medium' | 'high'.
 */
export function getDefaultThinkingLevelForModel(modelId: string): ThinkingLevel {
  if (modelId === 'gemini-3.8-flash') {
    return 'low';
  }
  return 'minimal';
}

export function isApprovedGeminiModel(modelId: string): modelId is ApprovedGeminiModelId {
  return APPROVED_GEMINI_MODELS.has(modelId.trim());
}

/**
 * Reject any client attempt to pick models, providers, or routing overrides.
 * Model assignment is strictly server-controlled.
 */
export function assertNoClientModelOverride(payload: unknown): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return;
  }

  const record = payload as Record<string, unknown>;
  for (const key of CLIENT_MODEL_OVERRIDE_KEYS) {
    if (key in record && record[key] !== undefined) {
      throw new ClientModelOverrideError(
        `Client-specified model or provider parameter "${key}" is not allowed.`
      );
    }
  }
}

export class ClientModelOverrideError extends Error {
  readonly code = 'CLIENT_MODEL_OVERRIDE_FORBIDDEN';
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ClientModelOverrideError';
  }
}

export class ModelConfigurationError extends Error {
  readonly code = 'MODEL_CONFIGURATION_INVALID';
  readonly status = 500;
  readonly issues: string[];

  constructor(message: string, issues: string[] = []) {
    super(message);
    this.name = 'ModelConfigurationError';
    this.issues = issues;
  }
}

function readConfiguredModelId(env: ServerEnv, stage: AiRoutedOperationKey): string {
  switch (stage) {
    case 'stage1_understanding':
      return env.GEMINI_STAGE1_MODEL || DEFAULT_STAGE_MODELS.stage1_understanding;
    case 'stage2_prompt_synthesis':
      return env.GEMINI_STAGE2_MODEL || DEFAULT_STAGE_MODELS.stage2_prompt_synthesis;
    case 'stage3_site_planning':
      return env.GEMINI_STAGE3_MODEL || DEFAULT_STAGE_MODELS.stage3_site_planning;
    case 'stage4_section_generation':
      return env.GEMINI_STAGE4_MODEL || DEFAULT_STAGE_MODELS.stage4_section_generation;
    case 'edit':
      return env.GEMINI_EDIT_MODEL || DEFAULT_STAGE_MODELS.edit;
    case 'repair':
      return env.GEMINI_REPAIR_MODEL || DEFAULT_STAGE_MODELS.repair;
  }
}

/**
 * Resolve the authoritative server-side stage-to-model routing table.
 * Throws safe ModelConfigurationError if any override is unrecognized or non-Gemini.
 */
export function getModelRoutingConfiguration(envOverride?: ServerEnv): ModelRoutingConfiguration {
  const env = envOverride ?? getServerEnv();
  const issues: string[] = [];

  const resolvedModels: Record<AiRoutedOperationKey, string> = {
    stage1_understanding: readConfiguredModelId(env, 'stage1_understanding'),
    stage2_prompt_synthesis: readConfiguredModelId(env, 'stage2_prompt_synthesis'),
    stage3_site_planning: readConfiguredModelId(env, 'stage3_site_planning'),
    stage4_section_generation: readConfiguredModelId(env, 'stage4_section_generation'),
    edit: readConfiguredModelId(env, 'edit'),
    repair: readConfiguredModelId(env, 'repair'),
  };

  for (const [stage, modelId] of Object.entries(resolvedModels) as Array<[AiRoutedOperationKey, string]>) {
    if (!isApprovedGeminiModel(modelId)) {
      issues.push(
        `Unsupported or unrecognized model "${modelId}" configured for ${stage}. Allowed models: ${Array.from(
          APPROVED_GEMINI_MODELS
        ).join(', ')}.`
      );
    }
  }

  if (issues.length > 0) {
    throw new ModelConfigurationError(
      'AI generation model routing configuration is invalid.',
      issues
    );
  }

  const buildAssignment = (
    stage: AiRoutedOperationKey
  ): StageModelAssignment => {
    const modelId = resolvedModels[stage];
    let benchmarkStatus: StageModelAssignment['benchmarkStatus'];
    if (stage === 'edit' || stage === 'repair') {
      benchmarkStatus = 'unbenchmarked_configurable_default';
    } else if (modelId === DEFAULT_STAGE_MODELS[stage]) {
      benchmarkStatus = 'benchmarked_approved';
    } else {
      benchmarkStatus = 'unbenchmarked_override';
    }
    return {
      stage,
      responsibility: STAGE_RESPONSIBILITIES[stage],
      executionMode: 'gemini_ai',
      modelId,
      thinkingLevel: getDefaultThinkingLevelForModel(modelId),
      benchmarkStatus,
      allowFallback: false,
    };
  };

  return {
    configVersion: GENERATION_MODEL_CONFIG_VERSION,
    provider: 'google-gemini',
    assignments: {
      stage1_understanding: buildAssignment('stage1_understanding'),
      stage2_prompt_synthesis: buildAssignment('stage2_prompt_synthesis'),
      stage3_site_planning: buildAssignment('stage3_site_planning'),
      stage4_section_generation: buildAssignment('stage4_section_generation'),
      stage5_assembly: {
        stage: 'stage5_assembly',
        responsibility: STAGE_RESPONSIBILITIES.stage5_assembly,
        executionMode: 'deterministic_workflow',
        modelId: null,
        thinkingLevel: null,
        benchmarkStatus: 'deterministic',
        allowFallback: false,
      },
      edit: buildAssignment('edit'),
      repair: buildAssignment('repair'),
    },
  };
}

export function resolveStageModelAssignment(
  stage: GenerationStageKey | 'edit' | 'repair',
  envOverride?: ServerEnv
): StageModelAssignment {
  const routing = getModelRoutingConfiguration(envOverride);
  return routing.assignments[stage];
}

/**
 * Startup/pre-flight validation helper.
 * Never logs or returns API keys or secret values.
 */
export function validateGenerationModelConfiguration(options?: {
  requireApiKey?: boolean;
  env?: ServerEnv;
}): ModelConfigValidationResult {
  const issues: string[] = [];
  const warnings: string[] = [];

  let env: ServerEnv;
  try {
    env = options?.env ?? getServerEnv();
  } catch (err) {
    const message =
      err instanceof EnvConfigurationError ? err.message : 'Server environment configuration is invalid.';
    return {
      valid: false,
      configVersion: GENERATION_MODEL_CONFIG_VERSION,
      hasApiKey: false,
      issues: [message],
      warnings,
      routing: null,
    };
  }

  const hasApiKey = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
  if (options?.requireApiKey && !hasApiKey) {
    issues.push('GEMINI_API_KEY is not configured for server-side AI generation.');
  }

  let routing: ModelRoutingConfiguration | null = null;
  try {
    routing = getModelRoutingConfiguration(env);
  } catch (err) {
    if (err instanceof ModelConfigurationError) {
      issues.push(...err.issues);
    } else {
      issues.push('Model routing validation failed.');
    }
  }

  if (routing) {
    if (routing.assignments.stage1_understanding.modelId !== 'gemini-3.8-flash') {
      warnings.push('Stage 1 model differs from benchmark-approved default gemini-3.8-flash.');
    }
    if (routing.assignments.stage2_prompt_synthesis.modelId !== 'gemini-3.8-flash') {
      warnings.push('Stage 2 model differs from benchmark-approved default gemini-3.8-flash.');
    }
    if (routing.assignments.stage3_site_planning.modelId !== 'gemini-3.5-flash-lite') {
      warnings.push('Stage 3 model differs from benchmark-approved default gemini-3.5-flash-lite.');
    }
    if (routing.assignments.stage4_section_generation.modelId !== 'gemini-3.5-flash-lite') {
      warnings.push('Stage 4 model differs from benchmark-approved default gemini-3.5-flash-lite.');
    }
  }

  return {
    valid: issues.length === 0,
    configVersion: GENERATION_MODEL_CONFIG_VERSION,
    hasApiKey,
    issues,
    warnings,
    routing,
  };
}
