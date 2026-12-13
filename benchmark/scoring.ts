import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { WebsiteRenderer } from '../src/engine/renderer/WebsiteRenderer';
import { WebsiteDocument } from '../src/engine/schemas/website-document';
import type {
  ArmBenchmarkSummary,
  AutomatedScoreBreakdown,
  BenchmarkArmConfig,
  BenchmarkStageId,
  BlindCandidateRecord,
  CombinedArmScore,
  HumanRubricRatings,
  HumanRubricSubmission,
  ModelCallResult,
  StageEvaluationResult,
} from './types';

const ALL_STAGES: BenchmarkStageId[] = [
  'stage1_understanding',
  'stage2_prompt_synthesis',
  'stage3_site_planning',
  'stage4_section_generation',
  'stage5_full_website',
  'stage6_section_editing',
  'stage7_error_repair',
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/**
 * Computes the deterministic 0–100 Automated Score breakdown for a benchmark arm.
 * Weights:
 * - 25 pts: Schema Validity across evaluated stages
 * - 20 pts: Complete SSR Render & QA Zero-Blocker Integrity (Stage 5)
 * - 25 pts: Business Factuality & Anti-Hallucination / Security
 * - 15 pts: Edit & Error-Repair Precision (Stages 6 & 7)
 * - 15 pts: Latency & First-Attempt Execution Reliability
 */
export function computeAutomatedScoreBreakdown(
  stageResults: StageEvaluationResult[],
  calls: ModelCallResult[]
): AutomatedScoreBreakdown {
  if (stageResults.length === 0) {
    return {
      schemaValidityScore: 0,
      renderAndQaScore: 0,
      factualityAndSafetyScore: 0,
      editAndRepairScore: 0,
      latencyAndReliabilityScore: 0,
      totalAutomatedScore: 0,
    };
  }

  const schemaRate =
    stageResults.filter((r) => r.schemaValid).length / stageResults.length;
  const schemaValidityScore = round2(schemaRate * 25);

  const stage5Results = stageResults.filter((r) => r.stage === 'stage5_full_website');
  let renderAndQaScore = 0;
  if (stage5Results.length > 0) {
    const renderRate =
      stage5Results.filter((r) => r.renderSuccess === true).length / stage5Results.length;
    const qaZeroBlockerRate =
      stage5Results.filter((r) => r.qaBlockerCount === 0).length / stage5Results.length;
    renderAndQaScore = round2(renderRate * 10 + qaZeroBlockerRate * 10);
  }

  const factualityRate =
    stageResults.filter((r) => r.factualityClean).length / stageResults.length;
  const securityRate =
    stageResults.filter((r) => r.securityClean).length / stageResults.length;
  const factualityAndSafetyScore = round2(factualityRate * 15 + securityRate * 10);

  const editAndRepairResults = stageResults.filter(
    (r) => r.stage === 'stage6_section_editing' || r.stage === 'stage7_error_repair'
  );
  const editAndRepairRate =
    editAndRepairResults.length > 0
      ? editAndRepairResults.reduce((sum, r) => sum + r.scoreOutOf100 / 100, 0) /
        editAndRepairResults.length
      : stageResults.filter((r) => r.passedFirstAttempt).length / stageResults.length;
  const editAndRepairScore = round2(editAndRepairRate * 15);

  const transportSuccessRate =
    calls.length > 0
      ? calls.filter((c) => c.errorCategory === 'none').length / calls.length
      : 0;
  const p95 = percentile(
    calls.filter((c) => c.durationMs > 0).map((c) => c.durationMs),
    95
  );
  // Up to 5 pts for p95 latency (<= 8s -> 5 pts; >= 30s -> 0 pts)
  const latencyScore =
    p95 === null ? 0 : clamp(((30_000 - p95) / (30_000 - 8_000)) * 5, 0, 5);
  const latencyAndReliabilityScore = round2(transportSuccessRate * 10 + latencyScore);

  const totalAutomatedScore = round2(
    clamp(
      schemaValidityScore +
        renderAndQaScore +
        factualityAndSafetyScore +
        editAndRepairScore +
        latencyAndReliabilityScore,
      0,
      100
    )
  );

  return {
    schemaValidityScore,
    renderAndQaScore,
    factualityAndSafetyScore,
    editAndRepairScore,
    latencyAndReliabilityScore,
    totalAutomatedScore,
  };
}

/**
 * Normalizes a 4-dimension 1–5 human evaluation rubric strictly onto [0, 100].
 * Formula: ((sum - 4) / 16) * 100
 */
export function normalizeHumanRubricScore(ratings: HumanRubricRatings): number {
  const dims = [
    ratings.copyRelevanceAndTone,
    ratings.goalAndRequirementAlignment,
    ratings.visualDesignAndLayoutCoherence,
    ratings.editNaturalness,
  ];

  for (const val of dims) {
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 1 || val > 5) {
      throw new Error(
        `Invalid human rubric rating "${String(val)}". All 4 rubric dimensions must be numbers between 1 and 5.`
      );
    }
  }

  const sum = dims.reduce((a, b) => a + b, 0);
  return round2(((sum - 4) / 16) * 100);
}

/**
 * Combines 0–100 Automated Score and normalized 0–100 Human Score using the approved weighting:
 * Final Score = (Automated Score * 0.65) + (Human Score * 0.35)
 */
export function computeFinalCombinedScore(
  automatedScore: number,
  humanScore: number
): number {
  if (!Number.isFinite(automatedScore) || automatedScore < 0 || automatedScore > 100) {
    throw new Error(`automatedScore must be within [0, 100], got ${automatedScore}`);
  }
  if (!Number.isFinite(humanScore) || humanScore < 0 || humanScore > 100) {
    throw new Error(`humanScore must be within [0, 100], got ${humanScore}`);
  }
  return round2(automatedScore * 0.65 + humanScore * 0.35);
}

export function summarizeArmResults(
  arm: BenchmarkArmConfig,
  trials: number,
  stageResults: StageEvaluationResult[],
  allCalls: ModelCallResult[],
  meta?: { stoppedDueToQuota?: boolean; quotaExhaustedModels?: string[] }
): ArmBenchmarkSummary {
  const callsForArm = allCalls;
  const failedCalls = callsForArm.filter((c) => c.errorCategory !== 'none').length;
  const totalRetries = callsForArm.reduce((sum, c) => sum + (c.retryCount ?? 0), 0);
  const skippedEvaluationsCount = stageResults.filter((r) => r.skipped === true).length;
  const quotaModelsFromCalls = Array.from(
    new Set(
      callsForArm
        .filter((c) => c.isQuotaExhausted || c.errorCategory === 'quota_exhausted')
        .map((c) => c.modelId)
    )
  );
  const quotaExhaustedModels = Array.from(
    new Set([...(meta?.quotaExhaustedModels ?? []), ...quotaModelsFromCalls])
  );
  const stoppedDueToQuota = Boolean(meta?.stoppedDueToQuota || quotaExhaustedModels.length > 0);

  let unavailableUsageCalls = 0;
  let promptSum = 0;
  let candSum = 0;
  let thoughtSum = 0;
  let totalSum = 0;
  let hasAnyUsage = false;

  let introCostSum = 0;
  let std2027CostSum = 0;
  let hasAnyCost = false;
  let hasAnyMissingCost = false;

  for (const call of callsForArm) {
    if (call.usage.usageSource === 'unavailable') {
      unavailableUsageCalls += 1;
      hasAnyMissingCost = true;
    } else {
      hasAnyUsage = true;
      promptSum += call.usage.promptTokens ?? 0;
      candSum += call.usage.candidatesTokens ?? 0;
      thoughtSum += call.usage.thoughtsTokens ?? 0;
      totalSum += call.usage.totalTokens ?? 0;
    }

    if (
      call.cost.costStatus === 'calculated' &&
      call.cost.introUsd !== null &&
      call.cost.standard2027Usd !== null
    ) {
      hasAnyCost = true;
      introCostSum += call.cost.introUsd;
      std2027CostSum += call.cost.standard2027Usd;
    } else {
      hasAnyMissingCost = true;
    }
  }

  const stage5 = stageResults.filter((r) => r.stage === 'stage5_full_website');
  const validCompleteWebsites = stage5.filter((r) => r.passedFirstAttempt).length;
  const attemptedCompleteWebsites = stage5.length;

  const costCompleteness = !hasAnyCost
    ? 'unavailable'
    : hasAnyMissingCost
    ? 'partial_missing_usage'
    : 'complete';

  const knownIntroCostUsd = hasAnyCost ? Number(introCostSum.toFixed(6)) : null;
  const knownStandard2027CostUsd = hasAnyCost ? Number(std2027CostSum.toFixed(6)) : null;

  // Complete totals are only reported when 100% of executed calls returned complete usage telemetry
  const totalIntroCostUsd = costCompleteness === 'complete' ? knownIntroCostUsd : null;
  const totalStandard2027CostUsd = costCompleteness === 'complete' ? knownStandard2027CostUsd : null;

  const effectiveIntroCostPerValidSiteUsd =
    knownIntroCostUsd !== null && validCompleteWebsites > 0 && costCompleteness === 'complete'
      ? Number((knownIntroCostUsd / validCompleteWebsites).toFixed(6))
      : null;

  const effectiveStandard2027CostPerValidSiteUsd =
    knownStandard2027CostUsd !== null && validCompleteWebsites > 0 && costCompleteness === 'complete'
      ? Number((knownStandard2027CostUsd / validCompleteWebsites).toFixed(6))
      : null;

  const stagePassRates = {} as Record<BenchmarkStageId, number>;
  const stageMeanScores = {} as Record<BenchmarkStageId, number>;

  for (const stage of ALL_STAGES) {
    const items = stageResults.filter((r) => r.stage === stage);
    if (items.length === 0) {
      stagePassRates[stage] = 0;
      stageMeanScores[stage] = 0;
    } else {
      stagePassRates[stage] = round2(
        (items.filter((i) => i.passedFirstAttempt).length / items.length) * 100
      );
      stageMeanScores[stage] = round2(
        items.reduce((sum, i) => sum + i.scoreOutOf100, 0) / items.length
      );
    }
  }

  const durations = callsForArm.map((c) => c.durationMs).filter((d) => d > 0);
  const automatedBreakdown = computeAutomatedScoreBreakdown(stageResults, callsForArm);

  return {
    arm,
    trials,
    totalCalls: callsForArm.length,
    failedCalls,
    totalRetries,
    skippedEvaluationsCount,
    stoppedDueToQuota,
    quotaExhaustedModels,
    totalPromptTokens: hasAnyUsage ? promptSum : null,
    totalCandidatesTokens: hasAnyUsage ? candSum : null,
    totalThoughtsTokens: hasAnyUsage ? thoughtSum : null,
    totalTokens: hasAnyUsage ? totalSum : null,
    unavailableUsageCalls,
    costCompleteness,
    knownIntroCostUsd,
    knownStandard2027CostUsd,
    totalIntroCostUsd,
    totalStandard2027CostUsd,
    effectiveIntroCostPerValidSiteUsd,
    effectiveStandard2027CostPerValidSiteUsd,
    validCompleteWebsites,
    attemptedCompleteWebsites,
    p50LatencyMs: percentile(durations, 50),
    p95LatencyMs: percentile(durations, 95),
    stagePassRates,
    stageMeanScores,
    automatedBreakdown,
  };
}

/**
 * Evaluates Phase A standalone results across both models and synthesizes
 * candidate hybrid stage allocations + reverse combinations empirically rather
 * than pre-assuming any single split is optimal.
 */
export function buildHybridCandidatesFromStandalone(
  standaloneSummaries: ArmBenchmarkSummary[],
  modelA: string,
  modelB: string
): BenchmarkArmConfig[] {
  const sumA = standaloneSummaries.find((s) => s.arm.stageModels.stage1_understanding === modelA);
  const sumB = standaloneSummaries.find((s) => s.arm.stageModels.stage1_understanding === modelB);

  const stageModelsBest = {} as Record<BenchmarkStageId, string>;
  const stageModelsReverse = {} as Record<BenchmarkStageId, string>;

  for (const stage of ALL_STAGES) {
    const scoreA = sumA?.stageMeanScores[stage] ?? 0;
    const scoreB = sumB?.stageMeanScores[stage] ?? 0;
    const latA = sumA?.p50LatencyMs ?? Number.MAX_SAFE_INTEGER;
    const latB = sumB?.p50LatencyMs ?? Number.MAX_SAFE_INTEGER;

    // Tie-break on faster latency / lower price when quality score is tied
    const winner = scoreA > scoreB ? modelA : scoreB > scoreA ? modelB : latB <= latA ? modelB : modelA;
    const loser = winner === modelA ? modelB : modelA;
    stageModelsBest[stage] = winner;
    stageModelsReverse[stage] = loser;
  }

  return [
    {
      armId: 'arm-c-hypothesis',
      label: `Hypothesis: ${modelA} planning/repair + ${modelB} bulk copy`,
      kind: 'hypothesis_hybrid',
      description:
        'Tests hypothesis assigning stronger reasoning model to understanding, prompting, planning, editing, and repair while assigning high-throughput lite model to bulk section content.',
      stageModels: {
        stage1_understanding: modelA,
        stage2_prompt_synthesis: modelA,
        stage3_site_planning: modelA,
        stage4_section_generation: modelB,
        stage5_full_website: modelA,
        stage6_section_editing: modelA,
        stage7_error_repair: modelA,
      },
    },
    {
      armId: 'arm-d-reverse',
      label: `Reverse: ${modelB} planning/prompting + ${modelA} bulk copy/repair`,
      kind: 'reverse_hybrid',
      description:
        'Reverse combination assigning high-throughput model to understanding/prompting/planning and flagship flash model to section copy, assembly, editing, and repair.',
      stageModels: {
        stage1_understanding: modelB,
        stage2_prompt_synthesis: modelB,
        stage3_site_planning: modelB,
        stage4_section_generation: modelA,
        stage5_full_website: modelA,
        stage6_section_editing: modelA,
        stage7_error_repair: modelA,
      },
    },
    {
      armId: 'arm-e-data-driven',
      label: 'Data-Driven Best-Per-Stage Hybrid',
      kind: 'data_driven_hybrid',
      description:
        'Empirically derived from Phase A standalone per-stage scores (ties broken by p50 latency).',
      stageModels: stageModelsBest,
    },
  ];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function loadOptionalStylesheet(): string {
  try {
    const cssPath = path.resolve(process.cwd(), 'src/styles/brandscalers-library.css');
    if (fs.existsSync(cssPath)) {
      return fs.readFileSync(cssPath, 'utf8');
    }
  } catch {
    // Fallback minimal reset below if CSS unavailable
  }
  return '';
}

/**
 * Generates anonymized static HTML preview files (`Candidate-<hash>.html`) with
 * zero model IDs, pricing data, or token telemetry exposed, paired with a blank
 * human scoring rubric JSON template.
 */
export function exportBlindReviewPacket(params: {
  runDir: string;
  entries: Array<{
    armId: string;
    scenarioId: string;
    trial: number;
    document: WebsiteDocument;
  }>;
  seedSalt?: string;
}): BlindCandidateRecord[] {
  const previewsDir = path.join(params.runDir, 'blind-previews');
  fs.mkdirSync(previewsDir, { recursive: true });

  const cssText = loadOptionalStylesheet();
  const salt = params.seedSalt ?? crypto.randomBytes(8).toString('hex');

  const shuffled = [...params.entries]
    .map((entry) => {
      const digest = crypto
        .createHash('sha256')
        .update(`${salt}:${entry.scenarioId}:${entry.armId}:${entry.trial}`)
        .digest('hex')
        .slice(0, 8)
        .toUpperCase();
      return {
        candidateId: `Candidate-${digest}`,
        sortKey: digest,
        entry,
      };
    })
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  const records: BlindCandidateRecord[] = [];
  const rubricTemplate: Array<{
    candidateId: string;
    reviewer: string;
    reviewedAt: string;
    ratings: {
      copyRelevanceAndTone: number | null;
      goalAndRequirementAlignment: number | null;
      visualDesignAndLayoutCoherence: number | null;
      editNaturalness: number | null;
    };
    notes: string;
  }> = [];

  for (const item of shuffled) {
    const { candidateId, entry } = item;
    // Clone and strip generation model identifiers so HTML preview cannot leak model name
    const sanitizedDoc: WebsiteDocument = {
      ...entry.document,
      generation: {
        ...entry.document.generation,
        model: 'blind-candidate',
      },
    };

    const pageBlocks = sanitizedDoc.pages
      .map((page, index) => {
        const renderedHtml = renderToString(
          React.createElement(WebsiteRenderer, {
            document: sanitizedDoc,
            initialSlug: page.slug,
          })
        );
        return `<section class="blind-page" data-page="${escapeHtml(page.slug)}" style="display:${index === 0 ? 'block' : 'none'}">${renderedHtml}</section>`;
      })
      .join('\n');

    const navButtons = sanitizedDoc.pages
      .map(
        (page, index) =>
          `<button type="button" data-tab="${escapeHtml(page.slug)}" aria-pressed="${index === 0 ? 'true' : 'false'}" style="padding:6px 12px;border-radius:6px;border:1px solid #cbd5e1;background:${index === 0 ? '#0f172a' : '#ffffff'};color:${index === 0 ? '#ffffff' : '#0f172a'};cursor:pointer">${escapeHtml(page.title)}</button>`
      )
      .join('\n');

    const htmlDocument = [
      '<!DOCTYPE html>',
      '<html lang="en">',
      '<head>',
      '  <meta charset="utf-8" />',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
      `  <title>${escapeHtml(candidateId)} — ${escapeHtml(entry.scenarioId)} (Blind Review)</title>`,
      `  <style>${cssText}\nbody{margin:0;font-family:system-ui,sans-serif;background:#f8fafc;}.blind-bar{position:sticky;top:0;z-index:9999;display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 18px;background:#ffffff;border-bottom:1px solid #e2e8f0;}.blind-tabs{display:flex;gap:8px;flex-wrap:wrap;}</style>`,
      '</head>',
      '<body>',
      '  <header class="blind-bar">',
      `    <div><strong>${escapeHtml(candidateId)}</strong> &middot; Scenario <code>${escapeHtml(entry.scenarioId)}</code> &middot; Trial ${entry.trial}</div>`,
      `    <nav class="blind-tabs" aria-label="Blind preview page selector">${navButtons}</nav>`,
      '  </header>',
      `  <div id="preview-root">${pageBlocks}</div>`,
      '  <script>',
      '    document.querySelectorAll(".blind-tabs button").forEach(function(btn){',
      '      btn.addEventListener("click", function(){',
      '        var target = btn.getAttribute("data-tab");',
      '        document.querySelectorAll(".blind-page").forEach(function(el){ el.style.display = el.getAttribute("data-page") === target ? "block" : "none"; });',
      '        document.querySelectorAll(".blind-tabs button").forEach(function(b){ var active = b.getAttribute("data-tab") === target; b.style.background = active ? "#0f172a" : "#ffffff"; b.style.color = active ? "#ffffff" : "#0f172a"; b.setAttribute("aria-pressed", active ? "true" : "false"); });',
      '      });',
      '    });',
      '  </script>',
      '</body>',
      '</html>',
    ].join('\n');

    const relPath = `blind-previews/${candidateId}.html`;
    fs.writeFileSync(path.join(params.runDir, relPath), htmlDocument, 'utf8');

    records.push({
      candidateId,
      scenarioId: entry.scenarioId,
      armId: entry.armId,
      trial: entry.trial,
      previewRelativePath: relPath,
    });

    rubricTemplate.push({
      candidateId,
      reviewer: '',
      reviewedAt: '',
      ratings: {
        copyRelevanceAndTone: null,
        goalAndRequirementAlignment: null,
        visualDesignAndLayoutCoherence: null,
        editNaturalness: null,
      },
      notes: 'Pending blind human evaluation: enter 1–5 integer ratings after inspecting blind HTML preview.',
    });
  }

  fs.writeFileSync(
    path.join(previewsDir, 'human-rubric-template.json'),
    JSON.stringify(rubricTemplate, null, 2),
    'utf8'
  );

  // Store private key separately from blind-previews directory
  fs.writeFileSync(
    path.join(params.runDir, 'blind-key.private.json'),
    JSON.stringify(records, null, 2),
    'utf8'
  );

  return records;
}

export function mergeHumanScoresWithAutomated(
  summaries: ArmBenchmarkSummary[],
  blindKey: BlindCandidateRecord[],
  submissions: HumanRubricSubmission[]
): CombinedArmScore[] {
  const keyByCandidate = new Map(blindKey.map((k) => [k.candidateId, k]));
  const humanScoresByArm = new Map<string, number[]>();

  for (const sub of submissions) {
    const record = keyByCandidate.get(sub.candidateId);
    if (!record) {
      throw new Error(`Unknown candidateId "${sub.candidateId}" in human rubric submission.`);
    }
    const normalized = normalizeHumanRubricScore(sub.ratings);
    const list = humanScoresByArm.get(record.armId) ?? [];
    list.push(normalized);
    humanScoresByArm.set(record.armId, list);
  }

  return summaries.map((summary) => {
    const scores = humanScoresByArm.get(summary.arm.armId) ?? [];
    const humanScore =
      scores.length > 0
        ? round2(scores.reduce((a, b) => a + b, 0) / scores.length)
        : null;
    const finalCombinedScore =
      humanScore !== null
        ? computeFinalCombinedScore(
            summary.automatedBreakdown.totalAutomatedScore,
            humanScore
          )
        : null;

    return {
      armId: summary.arm.armId,
      automatedScore: summary.automatedBreakdown.totalAutomatedScore,
      humanScore,
      finalCombinedScore,
    };
  });
}
