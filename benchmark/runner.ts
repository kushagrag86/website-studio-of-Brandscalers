import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SitePlan } from '../src/engine/schemas/site-plan';
import type { Section, WebsiteDocument } from '../src/engine/schemas/website-document';
import {
  BENCHMARK_BUSINESS_SCENARIOS,
  BENCHMARK_EDIT_SCENARIOS,
  BENCHMARK_REPAIR_SCENARIOS,
  CLINIC_WEBSITE_FIXTURE,
} from './datasets';
import {
  evaluateStage1Understanding,
  evaluateStage2PromptSynthesis,
  evaluateStage3SitePlan,
  evaluateStage4SectionGeneration,
  evaluateStage5FullWebsite,
  evaluateStage6SectionEdit,
  evaluateStage7ErrorRepair,
  makeSkippedStageEvaluation,
} from './evaluators';
import { DEFAULT_REQUEST_TIMEOUT_MS, VERIFIED_MODEL_CATALOG } from './models';
import {
  assembleWebsiteDocumentFromPlan,
  BENCHMARK_PROMPT_VERSION,
  buildStage1UnderstandingPrompt,
  buildStage2PromptSynthesisPrompt,
  buildStage3SitePlanPrompt,
  buildStage4SectionPrompt,
  buildStage6EditPrompt,
  buildStage7RepairPrompt,
} from './prompts';
import {
  getSectionResponseJsonSchema,
  getStage6EditResponseJsonSchema,
  STAGE1_UNDERSTANDING_JSON_SCHEMA,
  STAGE2_PROMPT_SYNTHESIS_JSON_SCHEMA,
  STAGE3_SITE_PLAN_JSON_SCHEMA,
} from './schemas';
import {
  buildHybridCandidatesFromStandalone,
  exportBlindReviewPacket,
  summarizeArmResults,
} from './scoring';
import type {
  ArmBenchmarkSummary,
  BenchmarkArmConfig,
  BenchmarkModelId,
  BenchmarkStageId,
  BlindCandidateRecord,
  BusinessBenchmarkScenario,
  EditBenchmarkScenario,
  ModelCallRequest,
  ModelCallResult,
  ModelClient,
  RepairBenchmarkScenario,
  StageEvaluationResult,
  StageThinkingLevel,
  SynthesizedPromptOutput,
} from './types';

export const DEFAULT_BENCHMARK_CONCURRENCY = 1;

export interface BenchmarkRunOptions {
  runId?: string;
  phase: 'standalone' | 'hybrid' | 'all';
  models?: BenchmarkModelId[];
  scenarioIds?: string[];
  trials?: number;
  concurrency?: number;
  timeoutMs?: number;
  thinkingOverride?: StageThinkingLevel;
  includeEditAndRepair?: boolean;
  customHybridArm?: BenchmarkArmConfig;
  baselineSummaries?: ArmBenchmarkSummary[];
  outputBaseDir?: string;
  writeArtifacts?: boolean;
}

export interface BenchmarkSuiteResult {
  runId: string;
  promptVersion: string;
  executedAt: string;
  standaloneSummaries: ArmBenchmarkSummary[];
  hybridSummaries: ArmBenchmarkSummary[];
  allSummaries: ArmBenchmarkSummary[];
  stageEvaluations: StageEvaluationResult[];
  blindCandidates: BlindCandidateRecord[];
  outputDir: string | null;
}

export function createStandaloneArm(modelId: BenchmarkModelId): BenchmarkArmConfig {
  return {
    armId: `standalone-${modelId}`,
    label: `Standalone ${modelId} (Stages 1–7)`,
    kind: 'standalone',
    description: `All 7 workflow stages executed independently by ${modelId} with zero fallback.`,
    stageModels: {
      stage1_understanding: modelId,
      stage2_prompt_synthesis: modelId,
      stage3_site_planning: modelId,
      stage4_section_generation: modelId,
      stage5_full_website: modelId,
      stage6_section_editing: modelId,
      stage7_error_repair: modelId,
    },
  };
}

export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const boundedLimit = Math.max(1, Math.min(limit, items.length || 1));
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: boundedLimit }, () => next()));
  return results;
}

function resolveThinkingForModel(
  modelId: BenchmarkModelId,
  requested?: StageThinkingLevel
): StageThinkingLevel {
  const catalog = VERIFIED_MODEL_CATALOG[modelId];
  if (!catalog) {
    return requested ?? 'low';
  }
  if (!requested) {
    return catalog.defaultThinkingLevel;
  }
  if (catalog.supportedThinkingLevels.includes(requested)) {
    return requested;
  }
  return catalog.supportedThinkingLevels[0];
}

async function dispatchGuardedCall(
  client: ModelClient,
  quotaExhaustedModels: Set<string>,
  request: ModelCallRequest
): Promise<ModelCallResult | null> {
  if (quotaExhaustedModels.has(request.modelId)) {
    return null;
  }

  const call = await client.generateStructuredJson(request);
  if (call.isQuotaExhausted || call.errorCategory === 'quota_exhausted') {
    quotaExhaustedModels.add(request.modelId);
  }
  return call;
}

async function runSingleBusinessStages(params: {
  client: ModelClient;
  arm: BenchmarkArmConfig;
  scenario: BusinessBenchmarkScenario;
  trial: number;
  concurrency: number;
  timeoutMs: number;
  thinkingOverride?: StageThinkingLevel;
  quotaExhaustedModels: Set<string>;
}): Promise<{
  results: StageEvaluationResult[];
  calls: ModelCallResult[];
  assembledDoc: WebsiteDocument | null;
}> {
  const { client, arm, scenario, trial, timeoutMs, thinkingOverride, quotaExhaustedModels } = params;
  const results: StageEvaluationResult[] = [];
  const calls: ModelCallResult[] = [];
  const clonedScenario = structuredClone(scenario);

  // Stage 1: Understanding
  const s1Model = arm.stageModels.stage1_understanding;
  const s1Prompt = buildStage1UnderstandingPrompt(clonedScenario);
  const s1Call = await dispatchGuardedCall(client, quotaExhaustedModels, {
    stage: 'stage1_understanding',
    scenarioId: clonedScenario.id,
    modelId: s1Model,
    systemInstruction: s1Prompt.systemInstruction,
    prompt: s1Prompt.prompt,
    responseJsonSchema: STAGE1_UNDERSTANDING_JSON_SCHEMA,
    temperature: 0.1,
    maxOutputTokens: 2048,
    thinkingLevel: resolveThinkingForModel(s1Model, thinkingOverride),
    timeoutMs,
  });

  if (s1Call === null) {
    results.push(
      makeSkippedStageEvaluation({
        stage: 'stage1_understanding',
        armId: arm.armId,
        scenarioId: clonedScenario.id,
        trial,
        modelUsed: s1Model,
        skipReason: `Skipped: model "${s1Model}" quota exhausted earlier in this run.`,
      })
    );
  } else {
    calls.push(s1Call);
    results.push(
      evaluateStage1Understanding({
        scenario: clonedScenario,
        armId: arm.armId,
        trial,
        call: s1Call,
      })
    );
  }

  // Stage 2: Prompt Synthesis (depends only on BusinessProfile)
  const s2Model = arm.stageModels.stage2_prompt_synthesis;
  const s2Prompt = buildStage2PromptSynthesisPrompt(clonedScenario.profile);
  const s2Call = await dispatchGuardedCall(client, quotaExhaustedModels, {
    stage: 'stage2_prompt_synthesis',
    scenarioId: clonedScenario.id,
    modelId: s2Model,
    systemInstruction: s2Prompt.systemInstruction,
    prompt: s2Prompt.prompt,
    responseJsonSchema: STAGE2_PROMPT_SYNTHESIS_JSON_SCHEMA,
    temperature: 0.15,
    maxOutputTokens: 2048,
    thinkingLevel: resolveThinkingForModel(s2Model, thinkingOverride),
    timeoutMs,
  });

  let s2Eval: StageEvaluationResult;
  if (s2Call === null) {
    s2Eval = makeSkippedStageEvaluation({
      stage: 'stage2_prompt_synthesis',
      armId: arm.armId,
      scenarioId: clonedScenario.id,
      trial,
      modelUsed: s2Model,
      skipReason: `Skipped: model "${s2Model}" quota exhausted earlier in this run.`,
    });
  } else {
    calls.push(s2Call);
    s2Eval = evaluateStage2PromptSynthesis({
      scenario: clonedScenario,
      armId: arm.armId,
      trial,
      call: s2Call,
    });
  }
  results.push(s2Eval);

  // Propagate upstream Stage 2 failure cleanly: never call Stage 3/4 with incomplete inputs
  if (!s2Eval.schemaValid || !s2Eval.outputArtifact) {
    const reason = s2Eval.skipped
      ? `Skipped: upstream stage2_prompt_synthesis skipped due to quota exhaustion.`
      : `Skipped: upstream stage2_prompt_synthesis failed (${s2Eval.findings.join('; ') || 'invalid output'}).`;

    results.push(
      makeSkippedStageEvaluation({
        stage: 'stage3_site_planning',
        armId: arm.armId,
        scenarioId: clonedScenario.id,
        trial,
        modelUsed: arm.stageModels.stage3_site_planning,
        skipReason: reason,
      }),
      makeSkippedStageEvaluation({
        stage: 'stage5_full_website',
        armId: arm.armId,
        scenarioId: clonedScenario.id,
        trial,
        modelUsed: arm.stageModels.stage5_full_website,
        skipReason: reason,
      })
    );
    return { results, calls, assembledDoc: null };
  }

  const synthesizedPrompt = s2Eval.outputArtifact as SynthesizedPromptOutput;

  // Stage 3: Site Plan
  const s3Model = arm.stageModels.stage3_site_planning;
  const s3Prompt = buildStage3SitePlanPrompt(clonedScenario.profile, synthesizedPrompt);
  const s3Call = await dispatchGuardedCall(client, quotaExhaustedModels, {
    stage: 'stage3_site_planning',
    scenarioId: clonedScenario.id,
    modelId: s3Model,
    systemInstruction: s3Prompt.systemInstruction,
    prompt: s3Prompt.prompt,
    responseJsonSchema: STAGE3_SITE_PLAN_JSON_SCHEMA,
    temperature: 0.15,
    maxOutputTokens: 4096,
    thinkingLevel: resolveThinkingForModel(s3Model, thinkingOverride),
    timeoutMs,
  });

  if (s3Call === null) {
    const skipMsg = `Skipped: model "${s3Model}" quota exhausted earlier in this run.`;
    results.push(
      makeSkippedStageEvaluation({
        stage: 'stage3_site_planning',
        armId: arm.armId,
        scenarioId: clonedScenario.id,
        trial,
        modelUsed: s3Model,
        skipReason: skipMsg,
      }),
      makeSkippedStageEvaluation({
        stage: 'stage5_full_website',
        armId: arm.armId,
        scenarioId: clonedScenario.id,
        trial,
        modelUsed: arm.stageModels.stage5_full_website,
        skipReason: skipMsg,
      })
    );
    return { results, calls, assembledDoc: null };
  }

  calls.push(s3Call);
  const s3Eval = evaluateStage3SitePlan({
    scenario: clonedScenario,
    armId: arm.armId,
    trial,
    call: s3Call,
  });
  results.push(s3Eval);

  if (!s3Eval.schemaValid || !s3Eval.outputArtifact) {
    results.push(
      evaluateStage5FullWebsite({
        scenario: clonedScenario,
        armId: arm.armId,
        trial,
        modelLabel: arm.armId,
        document: null,
        calls: [s2Call, s3Call].filter((c): c is ModelCallResult => c !== null),
        assemblyFailure: 'Cannot execute Stages 4–5 because Stage 3 SitePlan failed validation.',
      })
    );
    return { results, calls, assembledDoc: null };
  }

  // Stage 4: Section Props Generation (respects concurrency & halts cleanly on quota exhaustion)
  const plan = s3Eval.outputArtifact as SitePlan;
  const s4Model = arm.stageModels.stage4_section_generation;
  const generatedSections = new Map<string, Section>();
  const sectionTasks: Array<{
    page: SitePlan['pages'][number];
    secIdx: number;
    plannedSec: SitePlan['pages'][number]['sections'][number];
  }> = [];

  for (const page of plan.pages) {
    page.sections.forEach((plannedSec, secIdx) => {
      sectionTasks.push({ page, secIdx, plannedSec });
    });
  }

  const stage4Start = performance.now();
  const sectionCalls: ModelCallResult[] = [];
  let stage4FailedReason: string | undefined;

  const sectionOutcomes = await runWithConcurrency(
    sectionTasks,
    params.concurrency,
    async (task) => {
      const scenarioKey = `${clonedScenario.id}:${task.page.slug}:${task.secIdx}:${task.plannedSec.type}`;
      const promptData = buildStage4SectionPrompt({
        profile: clonedScenario.profile,
        sitePlan: plan,
        page: task.page,
        sectionType: task.plannedSec.type,
        sectionPurpose: task.plannedSec.purpose,
        synthesizedPrompt,
      });

      const call = await dispatchGuardedCall(client, quotaExhaustedModels, {
        stage: 'stage4_section_generation',
        scenarioId: scenarioKey,
        modelId: s4Model,
        systemInstruction: promptData.systemInstruction,
        prompt: promptData.prompt,
        responseJsonSchema: getSectionResponseJsonSchema(task.plannedSec.type),
        temperature: 0.25,
        maxOutputTokens: 2048,
        thinkingLevel: resolveThinkingForModel(s4Model, thinkingOverride),
        timeoutMs,
      });

      if (call === null) {
        const skippedEval = makeSkippedStageEvaluation({
          stage: 'stage4_section_generation',
          armId: arm.armId,
          scenarioId: scenarioKey,
          trial,
          modelUsed: s4Model,
          skipReason: `Skipped: model "${s4Model}" quota exhausted before generating ${task.page.slug}/${task.plannedSec.type}.`,
        });
        return { task, call: null, evaluation: skippedEval };
      }

      const evaluation = evaluateStage4SectionGeneration({
        scenarioId: scenarioKey,
        armId: arm.armId,
        trial,
        sectionType: task.plannedSec.type,
        call,
        scenario: clonedScenario,
      });
      return { task, call, evaluation };
    }
  );

  for (const outcome of sectionOutcomes) {
    if (outcome.call) {
      calls.push(outcome.call);
      sectionCalls.push(outcome.call);
    }
    results.push(outcome.evaluation);

    if (outcome.evaluation.schemaValid && outcome.evaluation.outputArtifact) {
      const key = `${outcome.task.page.slug}::${outcome.task.secIdx}::${outcome.task.plannedSec.type}`;
      generatedSections.set(key, outcome.evaluation.outputArtifact as Section);
    } else if (!stage4FailedReason) {
      stage4FailedReason = outcome.evaluation.skipped
        ? outcome.evaluation.skipReason
        : `Section ${outcome.task.page.slug}/${outcome.task.plannedSec.type} failed Stage 4 validation.`;
    }
  }

  // Stage 5: Complete Assembly & Render / QA Check (strict: zero partial/fixture fallback)
  let assembledDoc: WebsiteDocument | null = null;
  if (!stage4FailedReason && generatedSections.size === sectionTasks.length) {
    assembledDoc = assembleWebsiteDocumentFromPlan({
      scenarioId: clonedScenario.id,
      modelLabel: arm.armId,
      plan,
      generatedSectionsByKey: generatedSections,
      totalDurationMs: Math.round(performance.now() - stage4Start),
    });
  } else if (stage4FailedReason) {
    stage4FailedReason = `${stage4FailedReason} (${generatedSections.size}/${sectionTasks.length} valid sections preserved).`;
  }

  const s5Eval = evaluateStage5FullWebsite({
    scenario: clonedScenario,
    armId: arm.armId,
    trial,
    modelLabel: arm.armId,
    document: assembledDoc,
    calls: [s1Call, s2Call, s3Call, ...sectionCalls].filter(
      (c): c is ModelCallResult => c !== null
    ),
    assemblyFailure: stage4FailedReason,
  });
  results.push(s5Eval);

  return {
    results,
    calls,
    assembledDoc: s5Eval.passedFirstAttempt || s5Eval.schemaValid ? assembledDoc : null,
  };
}

async function runEditScenario(params: {
  client: ModelClient;
  arm: BenchmarkArmConfig;
  scenario: EditBenchmarkScenario;
  trial: number;
  timeoutMs: number;
  thinkingOverride?: StageThinkingLevel;
  quotaExhaustedModels: Set<string>;
}): Promise<{ evaluation: StageEvaluationResult; call: ModelCallResult | null }> {
  const baseDoc = structuredClone(CLINIC_WEBSITE_FIXTURE);
  const targetPage = baseDoc.pages.find((p) => p.slug === params.scenario.pageSlug);
  const targetSection = targetPage?.sections.find((s) => s.id === params.scenario.targetSectionId);

  if (!targetSection) {
    throw new Error(
      `Invalid edit benchmark scenario "${params.scenario.id}": missing section "${params.scenario.targetSectionId}".`
    );
  }

  const modelId = params.arm.stageModels.stage6_section_editing;
  const promptData = buildStage6EditPrompt(params.scenario, targetSection);

  const call = await dispatchGuardedCall(params.client, params.quotaExhaustedModels, {
    stage: 'stage6_section_editing',
    scenarioId: params.scenario.id,
    modelId,
    systemInstruction: promptData.systemInstruction,
    prompt: promptData.prompt,
    responseJsonSchema: getStage6EditResponseJsonSchema(targetSection.type),
    temperature: 0.1,
    maxOutputTokens: 2048,
    thinkingLevel: resolveThinkingForModel(modelId, params.thinkingOverride),
    timeoutMs: params.timeoutMs,
  });

  if (call === null) {
    return {
      call: null,
      evaluation: makeSkippedStageEvaluation({
        stage: 'stage6_section_editing',
        armId: params.arm.armId,
        scenarioId: params.scenario.id,
        trial: params.trial,
        modelUsed: modelId,
        skipReason: `Skipped: model "${modelId}" quota exhausted earlier in this run.`,
      }),
    };
  }

  const evaluation = evaluateStage6SectionEdit({
    scenario: params.scenario,
    armId: params.arm.armId,
    trial: params.trial,
    baseDocument: baseDoc,
    call,
  });

  return { evaluation, call };
}

async function runRepairScenario(params: {
  client: ModelClient;
  arm: BenchmarkArmConfig;
  scenario: RepairBenchmarkScenario;
  trial: number;
  timeoutMs: number;
  thinkingOverride?: StageThinkingLevel;
  quotaExhaustedModels: Set<string>;
}): Promise<{ evaluation: StageEvaluationResult; call: ModelCallResult | null }> {
  const modelId = params.arm.stageModels.stage7_error_repair;
  const promptData = buildStage7RepairPrompt(params.scenario);
  const responseJsonSchema =
    params.scenario.targetKind === 'site_plan'
      ? STAGE3_SITE_PLAN_JSON_SCHEMA
      : getSectionResponseJsonSchema(params.scenario.sectionType!);

  const call = await dispatchGuardedCall(params.client, params.quotaExhaustedModels, {
    stage: 'stage7_error_repair',
    scenarioId: params.scenario.id,
    modelId,
    systemInstruction: promptData.systemInstruction,
    prompt: promptData.prompt,
    responseJsonSchema,
    temperature: 0.1,
    maxOutputTokens: 2048,
    thinkingLevel: resolveThinkingForModel(modelId, params.thinkingOverride),
    timeoutMs: params.timeoutMs,
  });

  if (call === null) {
    return {
      call: null,
      evaluation: makeSkippedStageEvaluation({
        stage: 'stage7_error_repair',
        armId: params.arm.armId,
        scenarioId: params.scenario.id,
        trial: params.trial,
        modelUsed: modelId,
        skipReason: `Skipped: model "${modelId}" quota exhausted earlier in this run.`,
      }),
    };
  }

  const evaluation = evaluateStage7ErrorRepair({
    scenario: params.scenario,
    armId: params.arm.armId,
    trial: params.trial,
    call,
  });

  return { evaluation, call };
}

export async function runSingleArm(params: {
  client: ModelClient;
  arm: BenchmarkArmConfig;
  scenarios: BusinessBenchmarkScenario[];
  trials: number;
  concurrency: number;
  timeoutMs: number;
  thinkingOverride?: StageThinkingLevel;
  includeEditAndRepair?: boolean;
}): Promise<{
  summary: ArmBenchmarkSummary;
  evaluations: StageEvaluationResult[];
  calls: ModelCallResult[];
  renderedDocs: Array<{ armId: string; scenarioId: string; trial: number; document: WebsiteDocument }>;
}> {
  const evaluations: StageEvaluationResult[] = [];
  const calls: ModelCallResult[] = [];
  const renderedDocs: Array<{
    armId: string;
    scenarioId: string;
    trial: number;
    document: WebsiteDocument;
  }> = [];
  const quotaExhaustedModels = new Set<string>();

  for (let trial = 1; trial <= params.trials; trial++) {
    const bizOutcomes = await runWithConcurrency(
      params.scenarios,
      params.concurrency,
      (scenario) =>
        runSingleBusinessStages({
          client: params.client,
          arm: params.arm,
          scenario,
          trial,
          concurrency: params.concurrency,
          timeoutMs: params.timeoutMs,
          thinkingOverride: params.thinkingOverride,
          quotaExhaustedModels,
        })
    );

    for (let i = 0; i < bizOutcomes.length; i++) {
      const outcome = bizOutcomes[i];
      evaluations.push(...outcome.results);
      calls.push(...outcome.calls);
      if (outcome.assembledDoc) {
        renderedDocs.push({
          armId: params.arm.armId,
          scenarioId: params.scenarios[i].id,
          trial,
          document: outcome.assembledDoc,
        });
      }
    }

    if (params.includeEditAndRepair !== false) {
      const editOutcomes = await runWithConcurrency(
        BENCHMARK_EDIT_SCENARIOS,
        params.concurrency,
        (editScenario) =>
          runEditScenario({
            client: params.client,
            arm: params.arm,
            scenario: editScenario,
            trial,
            timeoutMs: params.timeoutMs,
            thinkingOverride: params.thinkingOverride,
            quotaExhaustedModels,
          })
      );
      for (const o of editOutcomes) {
        evaluations.push(o.evaluation);
        if (o.call) calls.push(o.call);
      }

      const repairOutcomes = await runWithConcurrency(
        BENCHMARK_REPAIR_SCENARIOS,
        params.concurrency,
        (repairScenario) =>
          runRepairScenario({
            client: params.client,
            arm: params.arm,
            scenario: repairScenario,
            trial,
            timeoutMs: params.timeoutMs,
            thinkingOverride: params.thinkingOverride,
            quotaExhaustedModels,
          })
      );
      for (const o of repairOutcomes) {
        evaluations.push(o.evaluation);
        if (o.call) calls.push(o.call);
      }
    }
  }

  return {
    summary: summarizeArmResults(params.arm, params.trials, evaluations, calls, {
      stoppedDueToQuota: quotaExhaustedModels.size > 0,
      quotaExhaustedModels: Array.from(quotaExhaustedModels),
    }),
    evaluations,
    calls,
    renderedDocs,
  };
}

function formatSummaryMarkdown(
  result: Omit<BenchmarkSuiteResult, 'blindCandidates' | 'stageEvaluations'>
): string {
  const lines: string[] = [
    `# AI Model Benchmark Report (${result.runId})`,
    '',
    `- **Executed At:** ${result.executedAt}`,
    `- **Prompt Version:** ${result.promptVersion}`,
    `- **Scoring Formula:** \`Final Score = (Automated Score * 0.65) + (Human Score * 0.35)\``,
    '- **Privacy & Telemetry Note:** API keys redacted; incomplete cost telemetry is explicitly marked and never fabricated from failed calls.',
    '',
    '## Summary Comparison (Automated Score [0–100] & Provider Economics)',
    '',
    '| Arm ID | Automated (/100) | Valid Sites | Calls (Failed / Retries / Skipped) | Stopped On Quota | Cost Completeness | Known Intro USD (2026) | Complete Intro USD | p50 / p95 (ms) |',
    '|---|---:|---:|---:|---|---|---|---|---|',
  ];

  for (const s of result.allSummaries) {
    lines.push(
      `| ${s.arm.armId} | ${s.automatedBreakdown.totalAutomatedScore} | ${s.validCompleteWebsites}/${s.attemptedCompleteWebsites} | ${s.totalCalls} (${s.failedCalls} / ${s.totalRetries} / ${s.skippedEvaluationsCount}) | ${s.stoppedDueToQuota ? `Yes (${s.quotaExhaustedModels.join(', ')})` : 'No'} | ${s.costCompleteness} (${s.unavailableUsageCalls} missing) | ${s.knownIntroCostUsd !== null ? `$${s.knownIntroCostUsd.toFixed(6)}` : 'unavailable'} | ${s.totalIntroCostUsd !== null ? `$${s.totalIntroCostUsd.toFixed(6)}` : 'incomplete/unavailable'} | ${s.p50LatencyMs ?? 'N/A'} / ${s.p95LatencyMs ?? 'N/A'} |`
    );
  }

  lines.push('', '## Stage-by-Stage Mean Scores (/100)', '');
  const stageKeys: BenchmarkStageId[] = [
    'stage1_understanding',
    'stage2_prompt_synthesis',
    'stage3_site_planning',
    'stage4_section_generation',
    'stage5_full_website',
    'stage6_section_editing',
    'stage7_error_repair',
  ];
  lines.push(`| Arm ID | ${stageKeys.join(' | ')} |`);
  lines.push(`|---|${stageKeys.map(() => '---:').join('|')}|`);
  for (const s of result.allSummaries) {
    lines.push(`| ${s.arm.armId} | ${stageKeys.map((k) => s.stageMeanScores[k]).join(' | ')} |`);
  }

  return lines.join('\n') + '\n';
}

export async function runBenchmarkSuite(
  client: ModelClient,
  options: BenchmarkRunOptions
): Promise<BenchmarkSuiteResult> {
  const models = options.models?.length
    ? options.models
    : (['gemini-3.8-flash', 'gemini-3.5-flash-lite'] as BenchmarkModelId[]);
  const [modelA, modelB] = models;
  const includeEditAndRepair = options.includeEditAndRepair ?? true;
  const trials = options.trials ?? 1;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_BENCHMARK_CONCURRENCY);
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const runId =
    options.runId ??
    `run-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(2).toString('hex')}`;

  const selectedScenarios = options.scenarioIds?.length
    ? BENCHMARK_BUSINESS_SCENARIOS.filter((s) => options.scenarioIds!.includes(s.id))
    : BENCHMARK_BUSINESS_SCENARIOS;

  if (selectedScenarios.length === 0) {
    throw new Error('No matching benchmark business scenarios selected.');
  }

  const standaloneSummaries: ArmBenchmarkSummary[] = [];
  const hybridSummaries: ArmBenchmarkSummary[] = [];
  const stageEvaluations: StageEvaluationResult[] = [];
  const renderedDocs: Array<{
    armId: string;
    scenarioId: string;
    trial: number;
    document: WebsiteDocument;
  }> = [];
  const rawOutputsByArm: Record<
    string,
    { calls: ModelCallResult[]; evaluations: StageEvaluationResult[] }
  > = {};

  const armParallelLimit = concurrency === 1 ? 1 : 2;

  // Step 1: Independent Standalone Evaluations (sequential when concurrency=1 to minimize quota/burst pressure)
  if (options.phase === 'standalone' || options.phase === 'all') {
    const standaloneArms = models.map((m) => createStandaloneArm(m));

    const standaloneRuns = await runWithConcurrency(standaloneArms, armParallelLimit, (arm) =>
      runSingleArm({
        client,
        arm,
        scenarios: selectedScenarios,
        trials,
        concurrency,
        timeoutMs,
        thinkingOverride: options.thinkingOverride,
        includeEditAndRepair,
      })
    );

    for (const r of standaloneRuns) {
      standaloneSummaries.push(r.summary);
      stageEvaluations.push(...r.evaluations);
      renderedDocs.push(...r.renderedDocs);
      rawOutputsByArm[r.summary.arm.armId] = { calls: r.calls, evaluations: r.evaluations };
    }
  }

  // Step 2: Hypothesis + Reverse + Data-Driven Hybrid Evaluations
  if (options.phase === 'hybrid' || options.phase === 'all') {
    if (!modelB && !options.customHybridArm) {
      throw new Error('Hybrid phase requires two models or a customHybridArm.');
    }
    const baselineForHybrid =
      standaloneSummaries.length > 0 ? standaloneSummaries : options.baselineSummaries ?? [];
    const hybridArms: BenchmarkArmConfig[] = options.customHybridArm
      ? [options.customHybridArm]
      : buildHybridCandidatesFromStandalone(baselineForHybrid, modelA, modelB);

    const hybridRuns = await runWithConcurrency(hybridArms, armParallelLimit, (arm) =>
      runSingleArm({
        client,
        arm,
        scenarios: selectedScenarios,
        trials,
        concurrency,
        timeoutMs,
        thinkingOverride: options.thinkingOverride,
        includeEditAndRepair,
      })
    );

    for (const r of hybridRuns) {
      hybridSummaries.push(r.summary);
      stageEvaluations.push(...r.evaluations);
      renderedDocs.push(...r.renderedDocs);
      rawOutputsByArm[r.summary.arm.armId] = { calls: r.calls, evaluations: r.evaluations };
    }
  }

  const allSummaries = [...standaloneSummaries, ...hybridSummaries];
  const executedAt = new Date().toISOString();

  let outputDir: string | null = null;
  let blindCandidates: BlindCandidateRecord[] = [];

  if (options.writeArtifacts !== false) {
    outputDir = path.resolve(
      options.outputBaseDir ?? path.join(process.cwd(), 'benchmark-results'),
      runId
    );
    const rawDir = path.join(outputDir, 'raw-outputs');
    fs.mkdirSync(rawDir, { recursive: true });

    for (const [armId, payload] of Object.entries(rawOutputsByArm)) {
      fs.writeFileSync(
        path.join(rawDir, `${armId}.json`),
        JSON.stringify(payload, null, 2),
        'utf8'
      );
    }

    blindCandidates = exportBlindReviewPacket({
      runDir: outputDir,
      entries: renderedDocs,
    });

    fs.writeFileSync(
      path.join(outputDir, 'telemetry-and-scores.json'),
      JSON.stringify(
        {
          runId,
          promptVersion: BENCHMARK_PROMPT_VERSION,
          executedAt,
          standaloneSummaries,
          hybridSummaries,
          allSummaries,
        },
        null,
        2
      ),
      'utf8'
    );

    fs.writeFileSync(
      path.join(outputDir, 'benchmark-report.md'),
      formatSummaryMarkdown({
        runId,
        promptVersion: BENCHMARK_PROMPT_VERSION,
        executedAt,
        standaloneSummaries,
        hybridSummaries,
        allSummaries,
        outputDir,
      }),
      'utf8'
    );
  }

  return {
    runId,
    promptVersion: BENCHMARK_PROMPT_VERSION,
    executedAt,
    standaloneSummaries,
    hybridSummaries,
    allSummaries,
    stageEvaluations,
    blindCandidates,
    outputDir,
  };
}
