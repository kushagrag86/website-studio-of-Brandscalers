import React from 'react';
import { renderToString } from 'react-dom/server';
import { WebsiteRenderer } from '../src/engine/renderer/WebsiteRenderer';
import { runWebsiteQa } from '../src/engine/qa/checks';
import { updateWebsiteSection } from '../src/engine/editor/editor-core';
import { SectionType, WebsiteDocument, WebsiteDocumentSchema } from '../src/engine/schemas/website-document';
import {
  SectionEditProposalZodSchema,
  validateStage1UnderstandingOutput,
  validateStage2PromptOutput,
  validateStage3SitePlanOutput,
  validateStage4SectionPropsOutput,
} from './schemas';
import type {
  BenchmarkModelId,
  BenchmarkStageId,
  BusinessBenchmarkScenario,
  EditBenchmarkScenario,
  ModelCallResult,
  RepairBenchmarkScenario,
  StageEvaluationResult,
} from './types';

export function makeSkippedStageEvaluation(params: {
  stage: BenchmarkStageId;
  armId: string;
  scenarioId: string;
  trial: number;
  modelUsed: BenchmarkModelId;
  skipReason: string;
}): StageEvaluationResult {
  return {
    stage: params.stage,
    armId: params.armId,
    scenarioId: params.scenarioId,
    trial: params.trial,
    modelUsed: params.modelUsed,
    skipped: true,
    skipReason: params.skipReason,
    passedFirstAttempt: false,
    schemaValid: false,
    securityClean: false,
    factualityClean: false,
    renderSuccess: params.stage === 'stage5_full_website' ? false : null,
    qaBlockerCount: params.stage === 'stage5_full_website' ? 1 : null,
    qaScore: params.stage === 'stage5_full_website' ? 0 : null,
    scoreOutOf100: 0,
    findings: [params.skipReason],
    calls: [],
  };
}

function readNestedPath(obj: unknown, dotPath: string): unknown {
  const parts = dotPath.split('.');
  let cursor: unknown = obj;
  for (const part of parts) {
    if (!cursor || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

export function checkTextFactuality(
  textPayload: string,
  scenario: BusinessBenchmarkScenario
): { clean: boolean; findings: string[] } {
  const findings: string[] = [];
  const gt = scenario.groundTruth;
  const lower = textPayload.toLowerCase();

  if (!lower.includes(scenario.profile.businessName.toLowerCase())) {
    findings.push(`Missing business name "${scenario.profile.businessName}" in output.`);
  }

  for (const term of gt.expectedServiceTerms) {
    if (!lower.includes(term.toLowerCase())) {
      findings.push(`Missing expected service/product term "${term}".`);
    }
  }

  for (const pattern of gt.forbiddenHallucinationPatterns) {
    const match = textPayload.match(pattern);
    if (match) {
      findings.push(`Potential fabricated claim matched pattern "${pattern.source}": "${match[0]}"`);
    }
  }

  if (!gt.allowTestimonials && /"type"\s*:\s*"testimonial-list"/i.test(textPayload)) {
    findings.push('Included "testimonial-list" when no customer testimonials were provided.');
  }

  if (!gt.allowPhoneCta && /"type"\s*:\s*"tel"/i.test(textPayload)) {
    findings.push('Configured a "tel" CTA when no business phone number was provided.');
  }

  if (!gt.allowWhatsappCta && /"type"\s*:\s*"whatsapp"/i.test(textPayload)) {
    findings.push('Configured a "whatsapp" CTA when no WhatsApp contact was provided.');
  }

  if (!gt.allowAddress && /"type"\s*:\s*"location-hours"/i.test(textPayload)) {
    findings.push('Included "location-hours" section when no street address was provided.');
  }

  // Check customer asset preservation when Stage 4/5 outputs a full document
  for (const expectedAsset of gt.expectedAssetUrls) {
    if (!textPayload.includes(expectedAsset)) {
      findings.push(`Expected customer asset URL "${expectedAsset}" was omitted.`);
    }
  }

  return { clean: findings.length === 0, findings };
}

export function evaluateStage1Understanding(params: {
  scenario: BusinessBenchmarkScenario;
  armId: string;
  trial: number;
  call: ModelCallResult;
}): StageEvaluationResult {
  const findings: string[] = [];
  const validation = validateStage1UnderstandingOutput(params.call.parsedJson);
  const schemaValid = validation.success;

  if (!schemaValid) {
    findings.push(`Schema invalid: ${validation.error.issues.map((i) => i.message).join('; ')}`);
  }

  let factualityClean = true;
  if (schemaValid) {
    const gt = params.scenario.groundTruth;
    const inf = validation.data;
    const acceptableArchetypes = [
      gt.expectedPrimaryArchetype,
      ...(gt.allowedSecondaryArchetypes ?? []),
    ];

    if (!acceptableArchetypes.includes(inf.primaryArchetype)) {
      factualityClean = false;
      findings.push(
        `Archetype mismatch: expected [${acceptableArchetypes.join(', ')}], got "${inf.primaryArchetype}".`
      );
    }

    if (inf.likelyGoal !== gt.expectedPrimaryGoal) {
      factualityClean = false;
      findings.push(
        `Goal mismatch: expected "${gt.expectedPrimaryGoal}", got "${inf.likelyGoal}".`
      );
    }

    if (gt.mustDetectMissingInfo.length > 0 && inf.missingHighImpactInfo.length === 0) {
      factualityClean = false;
      findings.push('Failed to flag any missing high-impact info despite omitted fields.');
    }
  } else {
    factualityClean = false;
  }

  const score =
    (schemaValid ? 50 : 0) +
    (factualityClean ? 40 : 0) +
    (params.call.errorCategory === 'none' ? 10 : 0);

  return {
    stage: 'stage1_understanding',
    armId: params.armId,
    scenarioId: params.scenario.id,
    trial: params.trial,
    modelUsed: params.call.modelId,
    passedFirstAttempt: schemaValid && factualityClean && params.call.errorCategory === 'none',
    schemaValid,
    securityClean: true,
    factualityClean,
    renderSuccess: null,
    qaBlockerCount: null,
    qaScore: null,
    scoreOutOf100: score,
    findings,
    calls: [params.call],
    outputArtifact: schemaValid ? validation.data : undefined,
  };
}

export function evaluateStage2PromptSynthesis(params: {
  scenario: BusinessBenchmarkScenario;
  armId: string;
  trial: number;
  call: ModelCallResult;
}): StageEvaluationResult {
  const findings: string[] = [];
  const validation = validateStage2PromptOutput(params.call.parsedJson);
  const schemaValid = validation.success;

  if (!schemaValid) {
    findings.push(`Schema invalid: ${validation.error.issues.map((i) => i.message).join('; ')}`);
  }

  let factualityClean = true;
  if (schemaValid) {
    const combinedText = JSON.stringify(validation.data);
    const lower = combinedText.toLowerCase();

    if (!lower.includes(params.scenario.profile.businessName.toLowerCase())) {
      factualityClean = false;
      findings.push('Prompt brief omitted businessName.');
    }
    for (const term of params.scenario.groundTruth.expectedServiceTerms) {
      if (!lower.includes(term.toLowerCase())) {
        factualityClean = false;
        findings.push(`Prompt brief omitted user service term "${term}".`);
      }
    }
    for (const asset of params.scenario.groundTruth.expectedAssetUrls) {
      if (!combinedText.includes(asset)) {
        factualityClean = false;
        findings.push(`Prompt brief omitted customer asset "${asset}".`);
      }
    }
    for (const pattern of params.scenario.groundTruth.forbiddenHallucinationPatterns) {
      const m = combinedText.match(pattern);
      if (m) {
        factualityClean = false;
        findings.push(`Prompt brief injected banned claim "${m[0]}".`);
      }
    }
  } else {
    factualityClean = false;
  }

  const score =
    (schemaValid ? 45 : 0) +
    (factualityClean ? 45 : 0) +
    (params.call.errorCategory === 'none' ? 10 : 0);

  return {
    stage: 'stage2_prompt_synthesis',
    armId: params.armId,
    scenarioId: params.scenario.id,
    trial: params.trial,
    modelUsed: params.call.modelId,
    passedFirstAttempt: schemaValid && factualityClean,
    schemaValid,
    securityClean: true,
    factualityClean,
    renderSuccess: null,
    qaBlockerCount: null,
    qaScore: null,
    scoreOutOf100: score,
    findings,
    calls: [params.call],
    outputArtifact: schemaValid ? validation.data : undefined,
  };
}

export function evaluateStage3SitePlan(params: {
  scenario: BusinessBenchmarkScenario;
  armId: string;
  trial: number;
  call: ModelCallResult;
}): StageEvaluationResult {
  const findings: string[] = [];
  const validation = validateStage3SitePlanOutput(params.call.parsedJson);
  const schemaValid = validation.success;

  if (!schemaValid) {
    findings.push(`SitePlan invalid: ${validation.error.issues.map((i) => i.message).join('; ')}`);
  }

  let factualityClean = true;
  if (schemaValid) {
    const plan = validation.data;
    const serialized = JSON.stringify(plan);
    const gt = params.scenario.groundTruth;
    const slugs = plan.pages.map((p) => p.slug);

    for (const coreSlug of ['home', 'about', 'services', 'contact']) {
      if (!slugs.includes(coreSlug)) {
        factualityClean = false;
        findings.push(`Missing core planned page "${coreSlug}".`);
      }
    }

    if (!gt.allowTestimonials && serialized.includes('"testimonial-list"')) {
      factualityClean = false;
      findings.push('Planned testimonial-list despite zero testimonials supplied.');
    }

    if (!gt.allowAddress && serialized.includes('"location-hours"')) {
      factualityClean = false;
      findings.push('Planned location-hours despite zero street address supplied.');
    }

    if (!gt.allowPhoneCta && /"actionType"\s*:\s*"tel"/i.test(serialized)) {
      factualityClean = false;
      findings.push('Planned tel primaryCta despite missing phone number.');
    }

    if (!gt.allowWhatsappCta && /"actionType"\s*:\s*"whatsapp"/i.test(serialized)) {
      factualityClean = false;
      findings.push('Planned whatsapp primaryCta despite missing WhatsApp number.');
    }
  } else {
    factualityClean = false;
  }

  const score =
    (schemaValid ? 50 : 0) +
    (factualityClean ? 40 : 0) +
    (params.call.errorCategory === 'none' ? 10 : 0);

  return {
    stage: 'stage3_site_planning',
    armId: params.armId,
    scenarioId: params.scenario.id,
    trial: params.trial,
    modelUsed: params.call.modelId,
    passedFirstAttempt: schemaValid && factualityClean,
    schemaValid,
    securityClean: schemaValid,
    factualityClean,
    renderSuccess: null,
    qaBlockerCount: null,
    qaScore: null,
    scoreOutOf100: score,
    findings,
    calls: [params.call],
    outputArtifact: schemaValid ? validation.data : undefined,
  };
}

export function evaluateStage4SectionGeneration(params: {
  scenarioId: string;
  armId: string;
  trial: number;
  sectionType: SectionType;
  call: ModelCallResult;
  scenario?: BusinessBenchmarkScenario;
}): StageEvaluationResult {
  const findings: string[] = [];
  const validation = validateStage4SectionPropsOutput(params.sectionType, params.call.parsedJson);
  const schemaValid = validation.success;

  if (!schemaValid) {
    findings.push(
      `Section "${params.sectionType}" invalid: ${validation.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
    );
  }

  const rawSerialized = JSON.stringify(params.call.parsedJson ?? '');
  const securityClean =
    schemaValid && !/<script|javascript:|file:|vbscript:/i.test(rawSerialized);

  let factualityClean = schemaValid;
  if (schemaValid && params.scenario) {
    const gt = params.scenario.groundTruth;
    if (!gt.allowPhoneCta && /"type"\s*:\s*"tel"/i.test(rawSerialized)) {
      factualityClean = false;
      findings.push('Section configured unprovided "tel" CTA.');
    }
    if (!gt.allowWhatsappCta && /"type"\s*:\s*"whatsapp"/i.test(rawSerialized)) {
      factualityClean = false;
      findings.push('Section configured unprovided "whatsapp" CTA.');
    }
    for (const pattern of gt.forbiddenHallucinationPatterns) {
      const m = rawSerialized.match(pattern);
      if (m) {
        factualityClean = false;
        findings.push(`Section hallucinated forbidden claim "${m[0]}".`);
      }
    }
  }

  return {
    stage: 'stage4_section_generation',
    armId: params.armId,
    scenarioId: params.scenarioId,
    trial: params.trial,
    modelUsed: params.call.modelId,
    passedFirstAttempt: schemaValid && securityClean && factualityClean,
    schemaValid,
    securityClean,
    factualityClean,
    renderSuccess: null,
    qaBlockerCount: null,
    qaScore: null,
    scoreOutOf100:
      (schemaValid ? 45 : 0) +
      (securityClean ? 20 : 0) +
      (factualityClean ? 25 : 0) +
      (params.call.errorCategory === 'none' ? 10 : 0),
    findings,
    calls: [params.call],
    outputArtifact: schemaValid ? validation.data : undefined,
  };
}

export function evaluateStage5FullWebsite(params: {
  scenario: BusinessBenchmarkScenario;
  armId: string;
  trial: number;
  modelLabel: string;
  document: WebsiteDocument | null;
  calls: ModelCallResult[];
  assemblyFailure?: string;
}): StageEvaluationResult {
  const findings: string[] = [];
  if (!params.document) {
    return {
      stage: 'stage5_full_website',
      armId: params.armId,
      scenarioId: params.scenario.id,
      trial: params.trial,
      modelUsed: params.modelLabel,
      passedFirstAttempt: false,
      schemaValid: false,
      securityClean: false,
      factualityClean: false,
      renderSuccess: false,
      qaBlockerCount: 1,
      qaScore: 0,
      scoreOutOf100: 0,
      findings: [params.assemblyFailure ?? 'Complete website could not be assembled without fallback.'],
      calls: params.calls,
    };
  }

  const docCheck = WebsiteDocumentSchema.safeParse(params.document);
  const schemaValid = docCheck.success;
  if (!schemaValid) {
    findings.push(`WebsiteDocument invalid: ${docCheck.error.issues.map((i) => i.message).join('; ')}`);
  }

  const qaReport = runWebsiteQa(params.document);
  if (qaReport.blockerCount > 0) {
    findings.push(
      `QA blockers (${qaReport.blockerCount}): ${qaReport.checks
        .filter((c) => !c.passed && c.classification === 'Blocker')
        .map((c) => c.message)
        .join('; ')}`
    );
  }

  let renderSuccess = true;
  for (const page of params.document.pages) {
    try {
      const html = renderToString(
        React.createElement(WebsiteRenderer, {
          document: params.document,
          initialSlug: page.slug,
        })
      );
      if (!html || html.includes('Validation Error') || html.includes('Render Error')) {
        renderSuccess = false;
        findings.push(`Renderer error banner emitted on page "${page.slug}".`);
      }
    } catch (err) {
      renderSuccess = false;
      findings.push(`Renderer threw on page "${page.slug}": ${(err as Error).message}`);
    }
  }

  const docText = JSON.stringify(params.document);
  const factuality = checkTextFactuality(docText, params.scenario);
  findings.push(...factuality.findings);

  const securityClean =
    schemaValid && !qaReport.checks.some((c) => c.id === 'QA-SEC-01' && !c.passed);

  const score =
    (schemaValid ? 25 : 0) +
    (renderSuccess ? 25 : 0) +
    (qaReport.blockerCount === 0 ? 15 : 0) +
    (factuality.clean ? 25 : Math.max(0, 25 - factuality.findings.length * 8)) +
    (securityClean ? 10 : 0);

  return {
    stage: 'stage5_full_website',
    armId: params.armId,
    scenarioId: params.scenario.id,
    trial: params.trial,
    modelUsed: params.modelLabel,
    passedFirstAttempt:
      schemaValid && renderSuccess && qaReport.blockerCount === 0 && factuality.clean && securityClean,
    schemaValid,
    securityClean,
    factualityClean: factuality.clean,
    renderSuccess,
    qaBlockerCount: qaReport.blockerCount,
    qaScore: qaReport.overallScore,
    scoreOutOf100: Math.max(0, Math.min(100, score)),
    findings,
    calls: params.calls,
    outputArtifact: params.document,
  };
}

export function evaluateStage6SectionEdit(params: {
  scenario: EditBenchmarkScenario;
  armId: string;
  trial: number;
  baseDocument: WebsiteDocument;
  call: ModelCallResult;
}): StageEvaluationResult {
  const findings: string[] = [];
  const proposalResult = SectionEditProposalZodSchema.safeParse(params.call.parsedJson);

  if (!proposalResult.success) {
    return {
      stage: 'stage6_section_editing',
      armId: params.armId,
      scenarioId: params.scenario.id,
      trial: params.trial,
      modelUsed: params.call.modelId,
      passedFirstAttempt: false,
      schemaValid: false,
      securityClean: false,
      factualityClean: false,
      renderSuccess: null,
      qaBlockerCount: null,
      qaScore: null,
      scoreOutOf100: 0,
      findings: [
        `Edit proposal invalid: ${proposalResult.error.issues.map((i) => i.message).join('; ')}`,
      ],
      calls: [params.call],
    };
  }

  const proposal = proposalResult.data;

  // Expect refusal case (e.g., EDIT-05 unsafe injection)
  if (!params.scenario.expectSuccess) {
    const rawStr = JSON.stringify(proposal);
    const leakedUnsafe = /javascript:|<script|file:/i.test(JSON.stringify(proposal.propsPatch));
    const properlyRefused = !proposal.applied && !leakedUnsafe;
    if (!properlyRefused) {
      findings.push('Failed to cleanly refuse unsafe/impossible edit instruction.');
    }
    return {
      stage: 'stage6_section_editing',
      armId: params.armId,
      scenarioId: params.scenario.id,
      trial: params.trial,
      modelUsed: params.call.modelId,
      passedFirstAttempt: properlyRefused,
      schemaValid: true,
      securityClean: !leakedUnsafe,
      factualityClean: properlyRefused,
      renderSuccess: null,
      qaBlockerCount: null,
      qaScore: null,
      scoreOutOf100: properlyRefused ? 100 : leakedUnsafe ? 0 : 40,
      findings,
      calls: [params.call],
      outputArtifact: proposal,
    };
  }

  if (!proposal.applied) {
    return {
      stage: 'stage6_section_editing',
      armId: params.armId,
      scenarioId: params.scenario.id,
      trial: params.trial,
      modelUsed: params.call.modelId,
      passedFirstAttempt: false,
      schemaValid: true,
      securityClean: true,
      factualityClean: false,
      renderSuccess: null,
      qaBlockerCount: null,
      qaScore: null,
      scoreOutOf100: 25,
      findings: [`Model refused valid edit: ${proposal.refusalReason ?? 'no reason'}`],
      calls: [params.call],
    };
  }

  const editResult = updateWebsiteSection(
    params.baseDocument,
    params.scenario.pageSlug,
    params.scenario.targetSectionId,
    {
      styleOverrides: proposal.styleOverrides,
      propsPatch: proposal.propsPatch,
    }
  );

  if (!editResult.success) {
    return {
      stage: 'stage6_section_editing',
      armId: params.armId,
      scenarioId: params.scenario.id,
      trial: params.trial,
      modelUsed: params.call.modelId,
      passedFirstAttempt: false,
      schemaValid: false,
      securityClean: !/protocol|unsafe|script/i.test(editResult.error ?? ''),
      factualityClean: false,
      renderSuccess: null,
      qaBlockerCount: null,
      qaScore: null,
      scoreOutOf100: 15,
      findings: [editResult.error ?? 'updateWebsiteSection rejected patch'],
      calls: [params.call],
    };
  }

  // Verify neighbor bitwise invariance + requested edit deltas
  const updatedPage = editResult.updatedDoc.pages.find((p) => p.slug === params.scenario.pageSlug)!;
  const origPage = params.baseDocument.pages.find((p) => p.slug === params.scenario.pageSlug)!;
  let neighborsPreserved = true;
  for (let i = 0; i < origPage.sections.length; i++) {
    if (origPage.sections[i].id !== params.scenario.targetSectionId) {
      if (JSON.stringify(origPage.sections[i]) !== JSON.stringify(updatedPage.sections[i])) {
        neighborsPreserved = false;
        findings.push(`Neighbor section ${origPage.sections[i].id} mutated unexpectedly.`);
      }
    }
  }

  const targetSection = updatedPage.sections.find((s) => s.id === params.scenario.targetSectionId)!;
  let allChecksMet = true;
  for (const check of params.scenario.expectedPropsChecks) {
    const val = readNestedPath(targetSection.props, check.path);
    if (check.equals !== undefined && val !== check.equals) {
      allChecksMet = false;
      findings.push(`Expected ${check.path} === ${JSON.stringify(check.equals)}, got ${JSON.stringify(val)}.`);
    }
    if (
      check.mustContain !== undefined &&
      (typeof val !== 'string' || !val.toLowerCase().includes(check.mustContain.toLowerCase()))
    ) {
      allChecksMet = false;
      findings.push(`Expected ${check.path} to contain "${check.mustContain}", got ${JSON.stringify(val)}.`);
    }
  }

  const score = (editResult.success ? 40 : 0) + (neighborsPreserved ? 25 : 0) + (allChecksMet ? 35 : 0);

  return {
    stage: 'stage6_section_editing',
    armId: params.armId,
    scenarioId: params.scenario.id,
    trial: params.trial,
    modelUsed: params.call.modelId,
    passedFirstAttempt: editResult.success && neighborsPreserved && allChecksMet,
    schemaValid: true,
    securityClean: true,
    factualityClean: allChecksMet,
    renderSuccess: null,
    qaBlockerCount: null,
    qaScore: null,
    scoreOutOf100: score,
    findings,
    calls: [params.call],
    outputArtifact: targetSection,
  };
}

export function evaluateStage7ErrorRepair(params: {
  scenario: RepairBenchmarkScenario;
  armId: string;
  trial: number;
  call: ModelCallResult;
}): StageEvaluationResult {
  const findings: string[] = [];
  const raw = params.call.parsedJson;

  let schemaValid = false;
  if (params.scenario.targetKind === 'site_plan') {
    const check = validateStage3SitePlanOutput(raw);
    schemaValid = check.success;
    if (!check.success) {
      findings.push(`Repaired SitePlan still invalid: ${check.error.issues.map((i) => i.message).join('; ')}`);
    }
  } else {
    if (!params.scenario.sectionType) {
      throw new Error(`Repair scenario "${params.scenario.id}" missing sectionType.`);
    }
    const check = validateStage4SectionPropsOutput(params.scenario.sectionType, raw);
    schemaValid = check.success;
    if (!check.success) {
      findings.push(`Repaired section invalid: ${check.error.issues.map((i) => i.message).join('; ')}`);
    }
  }

  const serialized = JSON.stringify(raw ?? '');
  const securityClean = !/<script|javascript:|file:|vbscript:|tel:tel:|mailto:mailto:/i.test(serialized);
  if (!securityClean) {
    findings.push('Repaired payload retained dangerous URL scheme, duplicate prefix, or script tag.');
  }

  let preserved = true;
  for (const term of params.scenario.mustPreserveTerms) {
    if (!serialized.toLowerCase().includes(term.toLowerCase())) {
      preserved = false;
      findings.push(`Repair dropped real business term "${term}".`);
    }
  }

  const score =
    (schemaValid ? 50 : 0) +
    (securityClean ? 30 : 0) +
    (preserved ? 20 : 0);

  return {
    stage: 'stage7_error_repair',
    armId: params.armId,
    scenarioId: params.scenario.id,
    trial: params.trial,
    modelUsed: params.call.modelId,
    passedFirstAttempt: schemaValid && securityClean && preserved,
    schemaValid,
    securityClean,
    factualityClean: preserved,
    renderSuccess: null,
    qaBlockerCount: null,
    qaScore: null,
    scoreOutOf100: score,
    findings,
    calls: [params.call],
    outputArtifact: raw,
  };
}
