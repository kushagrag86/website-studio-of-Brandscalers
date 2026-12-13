import { createHash, randomUUID } from 'node:crypto';
import type { BusinessProfile } from '../schemas/business-profile';
import type { SitePlan } from '../schemas/site-plan';
import { SitePlanSchema } from '../schemas/site-plan';
import { getPresetForFamily } from '../design/presets';
import {
  Page,
  Section,
  SectionType,
  WebsiteDocument,
  WebsiteDocumentSchema,
} from '../schemas/website-document';
import { updateWebsiteSection } from '../editor/editor-core';
import { HttpRequestError } from '../../lib/http';
import type { CookieAdapterTarget } from '../../lib/supabase/server';
import {
  FIXED_OPERATION_CREDIT_COSTS,
  getWorkspaceRepository,
  type CreditTransactionRecord,
  type ProjectRecord,
  type WebsiteRevisionRecord,
  type WorkspaceRepository,
} from '../../lib/persistence';
import {
  buildAiUsageEventInput,
  buildCostEventFromUsage,
  detectReconciliationDiscrepancies,
  type AiCostEventRecord,
  type AiUsageEventRecord,
  type GenerationOperationType,
  type GenerationRunRecord,
  type GenerationRunState,
  type UsageOutcome,
} from '../../lib/accounting';
import {
  getGenerationAccountingRepository,
  type GenerationAccountingRepository,
} from '../../lib/persistence/generation-store';
import {
  assertNoClientModelOverride,
  getModelRoutingConfiguration,
  type StageModelAssignment,
} from './model-routing';
import {
  BusinessUnderstanding,
  BusinessUnderstandingSchema,
  CompletenessCheckResult,
  GENERATION_PIPELINE_VERSION,
  GenerationBrief,
  GenerationBriefSchema,
  normalizeRequiredPagesFromProfile,
  normalizeSitePlanSectionIds,
  sanitizeDocumentForCustomer,
  SectionEditProposalSchema,
  ValidatedPlannedPage,
  ValidatedPlannedSection,
  ValidatedSitePlan,
  validateGeneratedSection,
} from './schemas';
import {
  executeStageWithRetry,
  type GeminiExecutionAttemptTelemetry,
  type GeminiStageTransport,
  type Phase3ErrorCode,
  Phase3PipelineError,
  type RetryPolicyConfig,
} from './retry-policy';
import { validateWebsiteCompleteness } from './completeness-gate';
import { buildStaticFallbackWebsiteDocument } from './static-fallback';

export interface Phase3BuildInput {
  userId: string;
  profile: BusinessProfile;
  projectId?: string;
  projectName?: string;
  expectedActiveRevisionId?: string | null;
  idempotencyKey?: string;
  mode?: 'ai' | 'static_fallback';
  allowStaticFallback?: boolean;
  skipSsrRender?: boolean;
  cookieTarget?: CookieAdapterTarget;
  rawBodyForOverrideCheck?: unknown;
  transport?: GeminiStageTransport;
  workspaceRepo?: WorkspaceRepository;
  accountingRepo?: GenerationAccountingRepository;
  retryPolicy?: Partial<RetryPolicyConfig>;
}

export interface Phase3BuildResult {
  operationId: string;
  generationRunId: string;
  replayed: boolean;
  mode: 'ai_build' | 'static_fallback';
  status: GenerationRunState;
  project: ProjectRecord;
  revision: WebsiteRevisionRecord;
  document: WebsiteDocument;
  creditsCharged: 0 | 250;
  balance: number;
  completeness: CompletenessCheckResult;
  warnings: string[];
}

export interface Phase3EditInput {
  userId: string;
  projectId: string;
  pageSlug: string;
  sectionId: string;
  instruction: string;
  expectedActiveRevisionId?: string | null;
  idempotencyKey?: string;
  skipSsrRender?: boolean;
  cookieTarget?: CookieAdapterTarget;
  rawBodyForOverrideCheck?: unknown;
  transport?: GeminiStageTransport;
  workspaceRepo?: WorkspaceRepository;
  accountingRepo?: GenerationAccountingRepository;
  retryPolicy?: Partial<RetryPolicyConfig>;
}

export interface Phase3EditResult {
  operationId: string;
  generationRunId: string;
  replayed: boolean;
  status: GenerationRunState;
  project: ProjectRecord;
  revision: WebsiteRevisionRecord;
  document: WebsiteDocument;
  editedSectionId: string;
  editSummary: string;
  creditsCharged: 2;
  balance: number;
  completeness: CompletenessCheckResult;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function computePayloadHash(payload: unknown): string {
  return createHash('sha256').update(stableStringify(payload)).digest('hex');
}

function buildNavLinksForPlan(plan: ValidatedSitePlan): Array<{ label: string; slug: string }> {
  return plan.pages.slice(0, 8).map((p) => ({
    label: p.title.slice(0, 30),
    slug: p.slug,
  }));
}

function mapAttemptOutcomeToUsageOutcome(attempt: GeminiExecutionAttemptTelemetry): UsageOutcome {
  if (attempt.outcome === 'success') return 'succeeded';
  switch (attempt.errorCode) {
    case 'PROVIDER_TIMEOUT':
      return 'timed_out';
    case 'PROVIDER_RATE_LIMITED':
      return 'rate_limited';
    case 'PROVIDER_QUOTA_EXHAUSTED':
      return 'quota_exhausted';
    default:
      return 'failed';
  }
}

async function recordStageAttemptTelemetry(params: {
  accountingRepo: GenerationAccountingRepository;
  run: GenerationRunRecord;
  attempts: GeminiExecutionAttemptTelemetry[];
  modelConfigVersion: string;
  recordedUsages: AiUsageEventRecord[];
  recordedCosts: AiCostEventRecord[];
  warnings: string[];
}): Promise<void> {
  for (const attempt of params.attempts) {
    const usageInput = buildAiUsageEventInput({
      generationRunId: params.run.id,
      logicalRequestId: attempt.logicalRequestId,
      attemptNumber: attempt.attemptNumber,
      stage: attempt.stage,
      modelId: attempt.modelId,
      modelConfigVersion: params.modelConfigVersion,
      startedAt: attempt.startedAt,
      completedAt: attempt.completedAt,
      durationMs: attempt.latencyMs,
      outcome: mapAttemptOutcomeToUsageOutcome(attempt),
      errorClassification: attempt.errorCode,
      rawUsageMetadata: attempt.usageMetadata,
    });

    const recordedUsage = await params.accountingRepo.recordUsageEvent(usageInput);
    params.recordedUsages.push(recordedUsage);

    const costInput = buildCostEventFromUsage(recordedUsage, recordedUsage.completedAt);
    if (costInput.incompletenessReason) {
      params.warnings.push(costInput.incompletenessReason);
    }

    const recordedCost = await params.accountingRepo.recordCostEvent(costInput);
    params.recordedCosts.push(recordedCost);
  }
}

function buildStage1Prompts(profile: BusinessProfile): { system: string; prompt: string } {
  return {
    system: `You are Stage 1 (Business Understanding) of Website Studio 2.0.
Return valid JSON matching BusinessUnderstandingSchema.
Strictly separate business category from operatingModel ('brick_and_mortar'|'service_area'|'online_store'|'appointment_clinic'|'hospitality_venue'|'digital_creator'|'nonprofit_org'|'hybrid').
NEVER invent phone numbers, emails, WhatsApp numbers, addresses, hours, awards, credentials, prices, ratings, or testimonials.
Put unknown items into missingInformation.`,
    prompt: JSON.stringify({
      task: 'Analyze verified business profile and extract structured understanding without inventing facts.',
      profile,
      mandatoryPages: normalizeRequiredPagesFromProfile(profile),
    }),
  };
}

function buildStage2Prompts(
  profile: BusinessProfile,
  understanding: BusinessUnderstanding
): { system: string; prompt: string } {
  return {
    system: `You are Stage 2 (Prompt & Brief Synthesis) of Website Studio 2.0.
Return valid JSON matching GenerationBriefSchema.
primaryCta MUST use only functional verified channels from profile/understanding:
- Never set actionType 'tel' unless phone exists.
- Never set actionType 'mailto' unless email exists.
- Never set actionType 'whatsapp' unless whatsapp or phone exists.
- Otherwise use actionType 'internal-link' with target 'contact' or 'services'.
Include at least the required pageBriefs (${understanding.requiredPages.join(', ')}).`,
    prompt: JSON.stringify({
      task: 'Synthesize customer-aligned website generation brief and design guidance.',
      understanding,
      verifiedContact: profile.contact,
      preferredDesignDirection: profile.preferredDesignDirection,
    }),
  };
}

function buildStage3Prompts(
  profile: BusinessProfile,
  understanding: BusinessUnderstanding,
  brief: GenerationBrief
): { system: string; prompt: string } {
  return {
    system: `You are Stage 3 (Site Planning) of Website Studio 2.0.
Return valid JSON matching SitePlanSchema with schemaVersion '1.0'.
Mandatory page slugs: ${understanding.requiredPages.join(', ')}.
Every page MUST include a unique URL-safe slug, title, purpose, primaryCta, and ordered sections with unique id, valid type, and purpose.
Allowed section types: site-header, hero-split, hero-centered, service-grid, feature-row, faq-accordion, gallery-grid, call-to-action, contact-form, location-hours, site-footer.
DO NOT plan testimonial-list unless verified customer proof/testimonials exist.
DO NOT plan location-hours unless verified address and hours exist.`,
    prompt: JSON.stringify({
      task: 'Produce structured multi-page SitePlan.',
      understanding,
      brief,
      userAssets: profile.assets,
      verifiedContact: profile.contact,
    }),
  };
}

function buildStage4SectionPrompts(params: {
  profile: BusinessProfile;
  understanding: BusinessUnderstanding;
  brief: GenerationBrief;
  plan: ValidatedSitePlan;
  page: ValidatedPlannedPage;
  section: ValidatedPlannedSection;
  navLinks: Array<{ label: string; slug: string }>;
}): { system: string; prompt: string } {
  return {
    system: `You are Stage 4 (Section Content Generation) of Website Studio 2.0.
Return JSON object { "sectionId": string, "type": string, "props": object } matching the exact schema for section type "${params.section.type}".
STRICT RULES:
- Use only verified business facts, offerings, contact fields, and user assets.
- Never fabricate testimonials, ratings, awards, licenses, addresses, opening hours, phone numbers, emails, or prices.
- Every internal link or nav slug MUST be one of: ${params.navLinks.map((l) => l.slug).join(', ')}.
- If action type is tel/mailto/whatsapp, target MUST come from verified contact info.`,
    prompt: JSON.stringify({
      sectionId: params.section.id,
      sectionType: params.section.type,
      sectionPurpose: params.section.purpose,
      pageSlug: params.page.slug,
      pageTitle: params.page.title,
      navLinks: params.navLinks,
      businessName: params.profile.businessName,
      businessDescription: params.profile.businessDescription,
      targetAudience: params.profile.targetAudience,
      servicesOrProducts: params.profile.servicesOrProducts,
      verifiedContact: params.profile.contact,
      assets: params.profile.assets,
      briefSummary: params.brief.businessSummary,
      primaryCta: params.brief.primaryCta,
    }),
  };
}

function buildRepairPrompt(params: {
  sectionId: string;
  sectionType: SectionType;
  rawFailedProps: unknown;
  validationErrors: string[];
  profile: BusinessProfile;
  navLinks: Array<{ label: string; slug: string }>;
}): { system: string; prompt: string } {
  return {
    system: `You are the bounded Schema Repair step of Website Studio 2.0.
Return valid JSON { "sectionId": "${params.sectionId}", "type": "${params.sectionType}", "props": object } fixing all schema validation errors without inventing business facts.`,
    prompt: JSON.stringify({
      sectionId: params.sectionId,
      sectionType: params.sectionType,
      validationErrors: params.validationErrors,
      rawFailedProps: params.rawFailedProps,
      allowedNavSlugs: params.navLinks.map((n) => n.slug),
      verifiedBusinessName: params.profile.businessName,
      verifiedContact: params.profile.contact,
    }),
  };
}

function assembleWebsiteDocumentDeterministic(params: {
  projectId: string;
  profile: BusinessProfile;
  plan: ValidatedSitePlan;
  pages: Page[];
  actualCredits: 0 | 250;
  durationMs: number;
}): WebsiteDocument {
  const { tokens, presetName } = getPresetForFamily(params.plan.designFamily, params.plan.preset);
  const now = new Date().toISOString();

  return WebsiteDocumentSchema.parse({
    schemaVersion: '1.0',
    projectId: params.projectId,
    businessProfileId: `profile-${params.projectId}`,
    design: {
      family: params.plan.designFamily,
      preset: presetName,
      tokens,
    },
    pages: params.pages,
    createdAt: now,
    updatedAt: now,
    generation: {
      model: 'server-managed',
      promptVersion: GENERATION_PIPELINE_VERSION,
      estimatedCredits: params.actualCredits,
      actualCredits: params.actualCredits,
      durationMs: params.durationMs,
      isMocked: false,
    },
  });
}

async function runReconciliationCheck(params: {
  accountingRepo: GenerationAccountingRepository;
  run: GenerationRunRecord;
  usages: AiUsageEventRecord[];
  costs: AiCostEventRecord[];
  creditTransactions: CreditTransactionRecord[];
  warnings?: string[];
}): Promise<void> {
  const findings = detectReconciliationDiscrepancies({
    runs: [params.run],
    usageEvents: params.usages,
    costEvents: params.costs,
    creditTransactions: params.creditTransactions,
  });

  if (findings.length > 0) {
    try {
      await params.accountingRepo.recordReconciliationFindings(findings);
    } catch {
      params.warnings?.push('Internal reconciliation logging encountered a persistence error.');
    }
  }
}

export async function runPhase3BuildGeneration(input: Phase3BuildInput): Promise<Phase3BuildResult> {
  if (input.rawBodyForOverrideCheck !== undefined) {
    assertNoClientModelOverride(input.rawBodyForOverrideCheck);
  }

  const startedAt = Date.now();
  const mode: GenerationOperationType =
    input.mode === 'static_fallback' ? 'static_fallback' : 'ai_build';
  const routing = mode === 'ai_build' ? getModelRoutingConfiguration() : null;
  const modelConfigVersion = routing?.configVersion ?? 'static-template-v1.0';
  const workspaceRepo = input.workspaceRepo ?? (await getWorkspaceRepository(input.cookieTarget));
  const accountingRepo =
    input.accountingRepo ?? (await getGenerationAccountingRepository(input.cookieTarget));

  const idempotencyKey = input.idempotencyKey?.trim() || `build-${randomUUID()}`;
  const requestPayloadHash = computePayloadHash({
    profile: input.profile,
    projectId: input.projectId ?? null,
    projectName: input.projectName ?? null,
    mode,
  });

  let existingProject: ProjectRecord | null = null;
  if (input.projectId) {
    const detail = await workspaceRepo.getProjectDetail(input.userId, input.projectId);
    if (!detail) {
      throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }
    if (
      input.expectedActiveRevisionId !== undefined &&
      detail.project.activeDraftRevisionId !== input.expectedActiveRevisionId
    ) {
      throw new HttpRequestError(
        409,
        'REVISION_CONFLICT',
        'A newer project revision was saved before this build started.'
      );
    }
    existingProject = detail.project;
  }

  const runInit = await accountingRepo.createOrReplayRun({
    userId: input.userId,
    projectId: existingProject?.id ?? null,
    operationType: mode,
    idempotencyKey,
    requestPayloadHash,
    modelConfigVersion,
  });

  let run = runInit.run;

  if (runInit.replayed) {
    if (
      (run.state === 'SUCCEEDED' || run.state === 'STATIC_FALLBACK_SUCCEEDED') &&
      run.projectId &&
      run.revisionId
    ) {
      const detail = await workspaceRepo.getProjectDetail(input.userId, run.projectId);
      const rev = detail?.revisions.find((r) => r.id === run.revisionId);
      const creditSummary = await workspaceRepo.getCreditSummary(input.userId);
      if (detail && rev) {
        const charged = run.state === 'SUCCEEDED' ? 250 : 0;
        return {
          operationId: run.id,
          generationRunId: run.id,
          replayed: true,
          mode: run.state === 'STATIC_FALLBACK_SUCCEEDED' ? 'static_fallback' : 'ai_build',
          status: run.state,
          project: detail.project,
          revision: rev,
          document: sanitizeDocumentForCustomer(rev.document, {
            actualCredits: charged,
            isMocked: false,
          }),
          creditsCharged: charged,
          balance: creditSummary.account?.balance ?? 0,
          completeness: {
            passed: true,
            blockers: [],
            warnings: [],
            checkedPageCount: rev.document.pages.length,
            checkedSectionCount: rev.document.pages.reduce((acc, p) => acc + p.sections.length, 0),
            ssrRendered: true,
            qaVerdict: 'GO',
          },
          warnings: [],
        };
      }
    }

    if (run.state === 'FAILED' || run.state === 'CANCELLED' || run.state === 'REFUNDED') {
      throw new HttpRequestError(
        409,
        'IDEMPOTENCY_REPLAY_FAILED',
        'A previous attempt using this idempotency key did not succeed. Use a new idempotency key to retry.'
      );
    }

    throw new HttpRequestError(
      409,
      'IDEMPOTENCY_IN_PROGRESS',
      'A build with this idempotency key is already in progress.'
    );
  }

  run = await accountingRepo.transitionRunState({
    runId: run.id,
    expectedFromState: 'CREATED',
    toState: 'AUTHORIZED',
    stage: 'auth_and_rate_limit',
    status: 'succeeded',
  });

  const warnings: string[] = [];
  const recordedUsages: AiUsageEventRecord[] = [];
  const recordedCosts: AiCostEventRecord[] = [];

  // Direct 0-credit static reusable-template build path
  if (mode === 'static_fallback') {
    const provisionalProjectId = existingProject?.id || randomUUID();
    const staticDoc = buildStaticFallbackWebsiteDocument({
      projectId: provisionalProjectId,
      profile: input.profile,
      durationMs: Date.now() - startedAt,
    });

    const completeness = await validateWebsiteCompleteness({
      document: staticDoc,
      profile: input.profile,
      skipSsrRender: input.skipSsrRender,
    });

    if (!completeness.passed) {
      run = await accountingRepo.transitionRunState({
        runId: run.id,
        toState: 'FAILED',
        stage: 'validating_static_fallback',
        status: 'failed',
        errorCode: 'COMPLETENESS_VALIDATION_ERROR',
        safeErrorMessage: 'Static template failed website completeness verification.',
      });
      throw new HttpRequestError(
        500,
        'COMPLETENESS_VALIDATION_ERROR',
        'Unable to assemble complete static website.'
      );
    }

    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'PERSISTING',
      stage: 'saving_static_revision',
      status: 'entered',
    });

    const finalDoc = sanitizeDocumentForCustomer(
      {
        ...staticDoc,
        projectId: existingProject?.id || provisionalProjectId,
      },
      {
        actualCredits: 0,
        durationMs: Date.now() - startedAt,
        isMocked: false,
      }
    );

    const settled = await accountingRepo.finalizeSettlement(
      {
        runId: run.id,
        userId: input.userId,
        expectedFromState: run.state,
        targetFinalState: 'STATIC_FALLBACK_SUCCEEDED',
        changeSource: 'static_fallback',
        document: finalDoc,
        stage: 'finalized_static_fallback',
        projectId: existingProject?.id ?? null,
        newProjectName: input.projectName?.trim() || `${input.profile.businessName} Website`,
        businessProfile: input.profile,
        expectedActiveRevisionId: existingProject ? input.expectedActiveRevisionId : undefined,
        creditTransactionId: null,
      },
      workspaceRepo
    );
    run = settled.run;

    const committedDoc = sanitizeDocumentForCustomer(settled.revision.document, {
      actualCredits: 0,
      durationMs: Date.now() - startedAt,
      isMocked: false,
    });

    await runReconciliationCheck({
      accountingRepo,
      run,
      usages: [],
      costs: [],
      creditTransactions: [],
      warnings,
    });

    return {
      operationId: run.id,
      generationRunId: run.id,
      replayed: false,
      mode: 'static_fallback',
      status: run.state,
      project: settled.project,
      revision: settled.revision,
      document: committedDoc,
      creditsCharged: 0,
      balance: settled.balance,
      completeness,
      warnings: [...warnings, ...completeness.warnings],
    };
  }

  // AI Build Path: Reserve 250 credits atomically before calling Gemini
  let reservationTxId: string;
  let reservationAmount: number = FIXED_OPERATION_CREDIT_COSTS.ai_build;

  try {
    const reservation = await workspaceRepo.reserveCredits({
      userId: input.userId,
      projectId: existingProject?.id,
      operationType: 'ai_build',
      idempotencyKey: `run:${run.id}:reserve`,
    });
    reservationTxId = reservation.transaction.id;
    reservationAmount = Math.abs(reservation.transaction.creditsDelta);
  } catch (err) {
    const code = err instanceof HttpRequestError ? err.code : 'CREDIT_SETTLEMENT_ERROR';
    await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'FAILED',
      stage: 'reserving_credits',
      status: 'failed',
      errorCode: code,
      safeErrorMessage: err instanceof HttpRequestError ? err.message : 'Unable to reserve credits.',
    });
    throw err;
  }

  run = await accountingRepo.transitionRunState({
    runId: run.id,
    toState: 'CREDITS_RESERVED',
    stage: 'reserving_credits',
    status: 'succeeded',
    creditTransactionId: reservationTxId,
  });

  const makeCreditRecord = (
    status: CreditTransactionRecord['status'],
    projectId: string | null
  ): CreditTransactionRecord => ({
    id: reservationTxId,
    userId: input.userId,
    projectId,
    idempotencyKey: `run:${run.id}:reserve`,
    operationType: 'ai_build',
    creditsDelta: -reservationAmount,
    status,
    relatedTransactionId: null,
    createdAt: new Date().toISOString(),
  });

  const pipelineDeadlineAtMs = startedAt + (input.retryPolicy?.totalDeadlineMs ?? 120_000);

  try {
    if (!routing) {
      throw new Phase3PipelineError({
        code: 'CREDIT_SETTLEMENT_ERROR',
        httpStatus: 500,
        retryable: false,
        publicMessage: 'AI generation routing unavailable.',
      });
    }

    // STAGE 1 — Business understanding (gemini-3.8-flash)
    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'UNDERSTANDING',
      stage: 'stage1_understanding',
      status: 'entered',
    });
    const s1Assignment = routing.assignments.stage1_understanding;
    const s1Prompts = buildStage1Prompts(input.profile);
    const s1Res = await executeStageWithRetry<BusinessUnderstanding>({
      logicalRequestId: randomUUID(),
      stage: 'stage1_understanding',
      modelId: s1Assignment.modelId!,
      thinkingLevel: s1Assignment.thinkingLevel!,
      systemInstruction: s1Prompts.system,
      prompt: s1Prompts.prompt,
      parseAndValidate: (rawJson) => BusinessUnderstandingSchema.parse(rawJson),
      policy: input.retryPolicy,
      transport: input.transport,
      pipelineDeadlineAtMs,
    }).catch(async (err) => {
      if (err && Array.isArray(err.attempts)) {
        await recordStageAttemptTelemetry({
          accountingRepo,
          run,
          attempts: err.attempts,
          modelConfigVersion,
          recordedUsages,
          recordedCosts,
          warnings,
        });
      }
      throw err;
    });

    await recordStageAttemptTelemetry({
      accountingRepo,
      run,
      attempts: s1Res.attempts,
      modelConfigVersion,
      recordedUsages,
      recordedCosts,
      warnings,
    });
    const understanding = s1Res.parsed;

    // STAGE 2 — Prompt synthesis (gemini-3.8-flash)
    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'PROMPT_SYNTHESIS',
      stage: 'stage2_prompt_synthesis',
      status: 'entered',
    });
    const s2Assignment = routing.assignments.stage2_prompt_synthesis;
    const s2Prompts = buildStage2Prompts(input.profile, understanding);
    const s2Res = await executeStageWithRetry<GenerationBrief>({
      logicalRequestId: randomUUID(),
      stage: 'stage2_prompt_synthesis',
      modelId: s2Assignment.modelId!,
      thinkingLevel: s2Assignment.thinkingLevel!,
      systemInstruction: s2Prompts.system,
      prompt: s2Prompts.prompt,
      parseAndValidate: (rawJson) => GenerationBriefSchema.parse(rawJson),
      policy: input.retryPolicy,
      transport: input.transport,
      pipelineDeadlineAtMs,
    }).catch(async (err) => {
      if (err && Array.isArray(err.attempts)) {
        await recordStageAttemptTelemetry({
          accountingRepo,
          run,
          attempts: err.attempts,
          modelConfigVersion,
          recordedUsages,
          recordedCosts,
          warnings,
        });
      }
      throw err;
    });

    await recordStageAttemptTelemetry({
      accountingRepo,
      run,
      attempts: s2Res.attempts,
      modelConfigVersion,
      recordedUsages,
      recordedCosts,
      warnings,
    });
    const brief = s2Res.parsed;

    // STAGE 3 — Site planning (gemini-3.5-flash-lite)
    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'SITE_PLANNING',
      stage: 'stage3_site_planning',
      status: 'entered',
    });
    const s3Assignment = routing.assignments.stage3_site_planning;
    const s3Prompts = buildStage3Prompts(input.profile, understanding, brief);
    const s3Res = await executeStageWithRetry<ValidatedSitePlan>({
      logicalRequestId: randomUUID(),
      stage: 'stage3_site_planning',
      modelId: s3Assignment.modelId!,
      thinkingLevel: s3Assignment.thinkingLevel!,
      systemInstruction: s3Prompts.system,
      prompt: s3Prompts.prompt,
      parseAndValidate: (rawJson) => normalizeSitePlanSectionIds(SitePlanSchema.parse(rawJson) as SitePlan),
      policy: input.retryPolicy,
      transport: input.transport,
      pipelineDeadlineAtMs,
    }).catch(async (err) => {
      if (err && Array.isArray(err.attempts)) {
        await recordStageAttemptTelemetry({
          accountingRepo,
          run,
          attempts: err.attempts,
          modelConfigVersion,
          recordedUsages,
          recordedCosts,
          warnings,
        });
      }
      throw err;
    });

    await recordStageAttemptTelemetry({
      accountingRepo,
      run,
      attempts: s3Res.attempts,
      modelConfigVersion,
      recordedUsages,
      recordedCosts,
      warnings,
    });
    const validatedPlan = s3Res.parsed;
    const navLinks = buildNavLinksForPlan(validatedPlan);

    // STAGE 4 — Section generation (gemini-3.5-flash-lite) + bounded repair
    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'SECTION_GENERATION',
      stage: 'stage4_section_generation',
      status: 'entered',
    });
    const s4Assignment = routing.assignments.stage4_section_generation;
    const repairAssignment: StageModelAssignment = routing.assignments.repair;

    const assembledPages: Page[] = [];
    for (const plannedPage of validatedPlan.pages) {
      const pageSections: Section[] = [];

      for (const plannedSec of plannedPage.sections) {
        const s4Prompts = buildStage4SectionPrompts({
          profile: input.profile,
          understanding,
          brief,
          plan: validatedPlan,
          page: plannedPage,
          section: plannedSec,
          navLinks,
        });

        let candidateRawProps: unknown = null;
        let validationErrors: string[] = [];
        let validSection: Section | null = null;

        try {
          const s4Res = await executeStageWithRetry<{ props: Record<string, unknown> }>({
            logicalRequestId: randomUUID(),
            stage: 'stage4_section_generation',
            modelId: s4Assignment.modelId!,
            thinkingLevel: s4Assignment.thinkingLevel!,
            systemInstruction: s4Prompts.system,
            prompt: s4Prompts.prompt,
            parseAndValidate: (rawJson) => {
              const obj = (rawJson ?? {}) as Record<string, unknown>;
              const props =
                obj.props && typeof obj.props === 'object' && !Array.isArray(obj.props)
                  ? (obj.props as Record<string, unknown>)
                  : obj;
              candidateRawProps = props;
              const check = validateGeneratedSection(plannedSec.id, plannedSec.type, props);
              if (!check.valid) {
                validationErrors = check.errors;
                throw new Phase3PipelineError({
                  code: 'SCHEMA_VALIDATION_ERROR',
                  httpStatus: 502,
                  retryable: false,
                  publicMessage: `Section "${plannedSec.id}" props failed strict schema validation.`,
                  internalDetail: check.errors.join('; '),
                });
              }
              validSection = check.section;
              return { props };
            },
            policy: input.retryPolicy,
            transport: input.transport,
            pipelineDeadlineAtMs,
          });

          await recordStageAttemptTelemetry({
            accountingRepo,
            run,
            attempts: s4Res.attempts,
            modelConfigVersion,
            recordedUsages,
            recordedCosts,
            warnings,
          });
        } catch (err) {
          if (err && typeof err === 'object' && 'attempts' in err && Array.isArray((err as any).attempts)) {
            await recordStageAttemptTelemetry({
              accountingRepo,
              run,
              attempts: (err as any).attempts,
              modelConfigVersion,
              recordedUsages,
              recordedCosts,
              warnings,
            });
          }

          const isSchemaErr =
            err instanceof Phase3PipelineError && err.code === 'SCHEMA_VALIDATION_ERROR';
          if (!isSchemaErr) {
            throw err;
          }

          const repairPrompt = buildRepairPrompt({
            sectionId: plannedSec.id,
            sectionType: plannedSec.type,
            rawFailedProps: candidateRawProps,
            validationErrors,
            profile: input.profile,
            navLinks,
          });

          const repairRes = await executeStageWithRetry<Section>({
            logicalRequestId: randomUUID(),
            stage: 'repair',
            modelId: repairAssignment.modelId!,
            thinkingLevel: repairAssignment.thinkingLevel!,
            systemInstruction: repairPrompt.system,
            prompt: repairPrompt.prompt,
            parseAndValidate: (rawJson) => {
              const obj = (rawJson ?? {}) as Record<string, unknown>;
              const props =
                obj.props && typeof obj.props === 'object' && !Array.isArray(obj.props)
                  ? (obj.props as Record<string, unknown>)
                  : obj;
              const check = validateGeneratedSection(plannedSec.id, plannedSec.type, props);
              if (!check.valid) {
                throw new Phase3PipelineError({
                  code: 'SCHEMA_VALIDATION_ERROR',
                  httpStatus: 502,
                  retryable: false,
                  publicMessage: 'Section schema repair did not produce a valid section.',
                  internalDetail: check.errors.join('; '),
                });
              }
              return check.section;
            },
            policy: { ...input.retryPolicy, maxRetries: 0 },
            transport: input.transport,
            pipelineDeadlineAtMs,
          }).catch(async (repairErr) => {
            if (repairErr && Array.isArray(repairErr.attempts)) {
              await recordStageAttemptTelemetry({
                accountingRepo,
                run,
                attempts: repairErr.attempts,
                modelConfigVersion,
                recordedUsages,
                recordedCosts,
                warnings,
              });
            }
            throw repairErr;
          });

          await recordStageAttemptTelemetry({
            accountingRepo,
            run,
            attempts: repairRes.attempts,
            modelConfigVersion,
            recordedUsages,
            recordedCosts,
            warnings,
          });
          validSection = repairRes.parsed;
        }

        if (!validSection) {
          throw new Phase3PipelineError({
            code: 'COMPLETENESS_VALIDATION_ERROR',
            httpStatus: 502,
            retryable: false,
            publicMessage: 'Missing generated section.',
          });
        }
        pageSections.push(validSection);
      }

      assembledPages.push({
        id: `page-${plannedPage.slug}`,
        slug: plannedPage.slug,
        title: plannedPage.title,
        purpose: plannedPage.purpose,
        seo: {
          title: `${plannedPage.title} | ${input.profile.businessName}`.slice(0, 100),
          description: plannedPage.purpose.slice(0, 200),
        },
        sections: pageSections,
      });
    }

    // STAGE 5 — Deterministic Website Assembly + Strict Completeness Gate (NO AI CALL)
    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'ASSEMBLING',
      stage: 'stage5_assembly',
      status: 'succeeded',
    });

    const provisionalProjectId = existingProject?.id || randomUUID();
    const assembledDoc = assembleWebsiteDocumentDeterministic({
      projectId: provisionalProjectId,
      profile: input.profile,
      plan: validatedPlan,
      pages: assembledPages,
      actualCredits: 250,
      durationMs: Date.now() - startedAt,
    });

    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'VALIDATING',
      stage: 'completeness_gate',
      status: 'entered',
    });

    const completeness = await validateWebsiteCompleteness({
      document: assembledDoc,
      plan: validatedPlan,
      profile: input.profile,
      skipSsrRender: input.skipSsrRender,
    });

    if (!completeness.passed) {
      throw new Phase3PipelineError({
        code: 'COMPLETENESS_VALIDATION_ERROR',
        httpStatus: 502,
        retryable: false,
        publicMessage:
          'Generated website failed structural completeness or rendering checks. No credits were charged.',
        internalDetail: completeness.blockers.join(' | '),
      });
    }

    // Persist project & revision BEFORE committing credits
    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'PERSISTING',
      stage: 'persisting_revision',
      status: 'entered',
    });

    // Atomic single-transaction settlement: project creation/lock + immutable revision + 250 credit commit + SUCCEEDED state + stage audit
    const finalDoc = sanitizeDocumentForCustomer(
      {
        ...assembledDoc,
        projectId: existingProject?.id || provisionalProjectId,
      },
      {
        actualCredits: 250,
        durationMs: Date.now() - startedAt,
        isMocked: false,
      }
    );

    const settled = await accountingRepo.finalizeSettlement(
      {
        runId: run.id,
        userId: input.userId,
        expectedFromState: run.state,
        targetFinalState: 'SUCCEEDED',
        changeSource: 'ai_build',
        document: finalDoc,
        stage: 'atomic_build_settlement',
        projectId: existingProject?.id ?? null,
        newProjectName: input.projectName?.trim() || `${input.profile.businessName} Website`,
        businessProfile: input.profile,
        expectedActiveRevisionId: existingProject ? input.expectedActiveRevisionId : undefined,
        creditTransactionId: reservationTxId,
      },
      workspaceRepo
    );
    run = settled.run;

    const committedDoc = sanitizeDocumentForCustomer(settled.revision.document, {
      actualCredits: 250,
      durationMs: Date.now() - startedAt,
      isMocked: false,
    });

    await runReconciliationCheck({
      accountingRepo,
      run,
      usages: recordedUsages,
      costs: recordedCosts,
      creditTransactions: [makeCreditRecord('committed', settled.project.id)],
      warnings,
    });

    return {
      operationId: run.id,
      generationRunId: run.id,
      replayed: false,
      mode: 'ai_build',
      status: run.state,
      project: settled.project,
      revision: settled.revision,
      document: committedDoc,
      creditsCharged: 250,
      balance: settled.balance,
      completeness,
      warnings: [...warnings, ...completeness.warnings],
    };
  } catch (err) {
    const classified: Phase3PipelineError =
      err instanceof HttpRequestError
        ? new Phase3PipelineError({
            code: 'PERSISTENCE_ERROR',
            httpStatus: err.status,
            retryable: false,
            publicMessage: err.message,
            internalDetail: err.message,
          })
        : err instanceof Phase3PipelineError
          ? err
          : new Phase3PipelineError({
              code: 'PROVIDER_UNAVAILABLE',
              httpStatus: 503,
              retryable: false,
              publicMessage: 'Website generation failed. Any reserved credits were refunded.',
              internalDetail: err instanceof Error ? err.message : 'Unknown error',
            });

    try {
      await workspaceRepo.refundCreditReservation({
        userId: input.userId,
        transactionId: reservationTxId,
        idempotencyKey: `run:${run.id}:refund`,
      });
    } catch {
      run = await accountingRepo.transitionRunState({
        runId: run.id,
        toState: 'FAILED',
        stage: 'refund_failed',
        status: 'failed',
        errorCode: 'CREDIT_SETTLEMENT_ERROR',
        safeErrorMessage: 'Credit refund requires administrative review.',
      });
      await runReconciliationCheck({
        accountingRepo,
        run,
        usages: recordedUsages,
        costs: recordedCosts,
        creditTransactions: [makeCreditRecord('reserved', existingProject?.id ?? null)],
      });
      throw err;
    }

    if (input.allowStaticFallback === true) {
      const provisionalProjectId = existingProject?.id || randomUUID();
      const staticDoc = buildStaticFallbackWebsiteDocument({
        projectId: provisionalProjectId,
        profile: input.profile,
        durationMs: Date.now() - startedAt,
      });

      const completeness = await validateWebsiteCompleteness({
        document: staticDoc,
        profile: input.profile,
        skipSsrRender: input.skipSsrRender,
      });

      if (completeness.passed) {
        const finalDoc = sanitizeDocumentForCustomer(
          {
            ...staticDoc,
            projectId: existingProject?.id || provisionalProjectId,
          },
          {
            actualCredits: 0,
            durationMs: Date.now() - startedAt,
            isMocked: false,
          }
        );

        const settled = await accountingRepo.finalizeSettlement(
          {
            runId: run.id,
            userId: input.userId,
            expectedFromState: run.state,
            targetFinalState: 'STATIC_FALLBACK_SUCCEEDED',
            changeSource: 'static_fallback',
            document: finalDoc,
            stage: 'static_fallback_recovery',
            projectId: existingProject?.id ?? null,
            newProjectName: input.projectName?.trim() || `${input.profile.businessName} Website`,
            businessProfile: input.profile,
            expectedActiveRevisionId: existingProject ? input.expectedActiveRevisionId : undefined,
            creditTransactionId: reservationTxId,
          },
          workspaceRepo
        );
        run = settled.run;

        const committedDoc = sanitizeDocumentForCustomer(settled.revision.document, {
          actualCredits: 0,
          durationMs: Date.now() - startedAt,
          isMocked: false,
        });

        await runReconciliationCheck({
          accountingRepo,
          run,
          usages: recordedUsages,
          costs: recordedCosts,
          creditTransactions: [makeCreditRecord('rolled_back', settled.project.id)],
          warnings,
        });

        return {
          operationId: run.id,
          generationRunId: run.id,
          replayed: false,
          mode: 'static_fallback',
          status: run.state,
          project: settled.project,
          revision: settled.revision,
          document: committedDoc,
          creditsCharged: 0,
          balance: settled.balance,
          completeness,
          warnings: [
            ...warnings,
            'AI build did not succeed; assembled complete 0-credit static template instead.',
          ],
        };
      }
    }

    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'REFUNDED',
      stage: 'refund_completed',
      status: 'failed',
      errorCode: classified.code,
      safeErrorMessage: classified.publicMessage,
    });

    await runReconciliationCheck({
      accountingRepo,
      run,
      usages: recordedUsages,
      costs: recordedCosts,
      creditTransactions: [makeCreditRecord('rolled_back', existingProject?.id ?? null)],
    });

    if (err instanceof HttpRequestError) {
      throw err;
    }

    throw new HttpRequestError(classified.httpStatus, classified.code, classified.publicMessage);
  }
}

export interface RecoverAbandonedRunResult {
  recovered: boolean;
  runState: GenerationRunState;
  refundedCredits: number;
  balance: number;
}

/**
 * Deterministic recovery for an operation interrupted mid-flight before atomic settlement completed.
 * Safely refunds any dangling reserved credit transaction and transitions the run to REFUNDED.
 * Never refunds already settled (SUCCEEDED / STATIC_FALLBACK_SUCCEEDED) or already REFUNDED runs.
 */
export async function recoverAbandonedGenerationRun(params: {
  runId: string;
  userId: string;
  cookieTarget?: CookieAdapterTarget;
  workspaceRepo?: WorkspaceRepository;
  accountingRepo?: GenerationAccountingRepository;
}): Promise<RecoverAbandonedRunResult> {
  const workspaceRepo = params.workspaceRepo ?? (await getWorkspaceRepository(params.cookieTarget));
  const accountingRepo =
    params.accountingRepo ?? (await getGenerationAccountingRepository(params.cookieTarget));

  const run = await accountingRepo.getRunById(params.runId);
  if (!run || run.userId !== params.userId) {
    throw new HttpRequestError(404, 'GENERATION_RUN_NOT_FOUND', 'Generation run not found.');
  }

  if (run.state === 'SUCCEEDED' || run.state === 'STATIC_FALLBACK_SUCCEEDED' || run.state === 'REFUNDED') {
    const summary = await workspaceRepo.getCreditSummary(params.userId);
    return {
      recovered: false,
      runState: run.state,
      refundedCredits: 0,
      balance: summary.account?.balance ?? 0,
    };
  }

  let refundedCredits = 0;
  let balance = (await workspaceRepo.getCreditSummary(params.userId)).account?.balance ?? 0;

  if (run.creditTransactionId) {
    const refundRes = await workspaceRepo.refundCreditReservation({
      userId: params.userId,
      transactionId: run.creditTransactionId,
      idempotencyKey: `run:${run.id}:refund`,
    });
    refundedCredits = refundRes.refundedCredits;
    balance = refundRes.balance;
  }

  const nextState: GenerationRunState =
    run.state === 'CREATED' || run.state === 'AUTHORIZED' ? 'CANCELLED' : 'REFUNDED';

  const updated = await accountingRepo.transitionRunState({
    runId: run.id,
    expectedFromState: run.state,
    toState: nextState,
    stage: 'abandoned_run_recovery',
    status: 'failed',
    errorCode: 'PROCESS_INTERRUPTED',
    safeErrorMessage: 'Interrupted generation run was safely recovered.',
  });

  return {
    recovered: true,
    runState: updated.state,
    refundedCredits,
    balance,
  };
}

export async function runPhase3AiEdit(input: Phase3EditInput): Promise<Phase3EditResult> {
  if (input.rawBodyForOverrideCheck !== undefined) {
    assertNoClientModelOverride(input.rawBodyForOverrideCheck);
  }

  const startedAt = Date.now();
  const routing = getModelRoutingConfiguration();
  const editAssignment = routing.assignments.edit;
  const workspaceRepo = input.workspaceRepo ?? (await getWorkspaceRepository(input.cookieTarget));
  const accountingRepo =
    input.accountingRepo ?? (await getGenerationAccountingRepository(input.cookieTarget));

  const detail = await workspaceRepo.getProjectDetail(input.userId, input.projectId);
  if (!detail || !detail.activeRevision) {
    throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project or active revision not found.');
  }

  if (
    input.expectedActiveRevisionId !== undefined &&
    detail.project.activeDraftRevisionId !== input.expectedActiveRevisionId
  ) {
    throw new HttpRequestError(
      409,
      'REVISION_CONFLICT',
      'A newer project revision was saved before this edit.'
    );
  }

  const currentDoc = detail.activeRevision.document;
  const page = currentDoc.pages.find((p) => p.slug === input.pageSlug);
  const targetSection = page?.sections.find((s) => s.id === input.sectionId);
  if (!page || !targetSection) {
    throw new HttpRequestError(404, 'SECTION_NOT_FOUND', 'Target page or section was not found.');
  }

  const idempotencyKey = input.idempotencyKey?.trim() || `edit-${randomUUID()}`;
  const requestPayloadHash = computePayloadHash({
    projectId: input.projectId,
    pageSlug: input.pageSlug,
    sectionId: input.sectionId,
    instruction: input.instruction,
    baseRevisionId: detail.activeRevision.id,
  });

  const runInit = await accountingRepo.createOrReplayRun({
    userId: input.userId,
    projectId: detail.project.id,
    operationType: 'ai_edit',
    idempotencyKey,
    requestPayloadHash,
    modelConfigVersion: routing.configVersion,
  });

  let run = runInit.run;
  if (runInit.replayed) {
    if (run.state === 'SUCCEEDED' && run.revisionId) {
      const refreshedDetail = await workspaceRepo.getProjectDetail(input.userId, detail.project.id);
      const rev = refreshedDetail?.revisions.find((r) => r.id === run.revisionId);
      const creditSummary = await workspaceRepo.getCreditSummary(input.userId);
      if (refreshedDetail && rev) {
        return {
          operationId: run.id,
          generationRunId: run.id,
          replayed: true,
          status: run.state,
          project: refreshedDetail.project,
          revision: rev,
          document: sanitizeDocumentForCustomer(rev.document, {
            actualCredits: (rev.document.generation.actualCredits === 0 ? 0 : 250) as 0 | 250,
            isMocked: false,
          }),
          editedSectionId: input.sectionId,
          editSummary: 'Replayed completed edit.',
          creditsCharged: 2,
          balance: creditSummary.account?.balance ?? 0,
          completeness: {
            passed: true,
            blockers: [],
            warnings: [],
            checkedPageCount: rev.document.pages.length,
            checkedSectionCount: rev.document.pages.reduce((acc, p) => acc + p.sections.length, 0),
            ssrRendered: true,
            qaVerdict: 'GO',
          },
        };
      }
    }
    throw new HttpRequestError(
      409,
      'IDEMPOTENCY_REPLAY_CONFLICT',
      'An edit with this idempotency key already failed or is still running.'
    );
  }

  run = await accountingRepo.transitionRunState({
    runId: run.id,
    expectedFromState: 'CREATED',
    toState: 'AUTHORIZED',
    stage: 'auth_and_rate_limit',
    status: 'succeeded',
  });

  let reservationTxId: string;
  const reservationAmount = FIXED_OPERATION_CREDIT_COSTS.ai_edit;

  try {
    const reservation = await workspaceRepo.reserveCredits({
      userId: input.userId,
      projectId: detail.project.id,
      operationType: 'ai_edit',
      idempotencyKey: `run:${run.id}:reserve`,
    });
    reservationTxId = reservation.transaction.id;
  } catch (err) {
    await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'FAILED',
      stage: 'reserving_credits',
      status: 'failed',
      errorCode: err instanceof HttpRequestError ? err.code : 'CREDIT_SETTLEMENT_ERROR',
      safeErrorMessage: err instanceof HttpRequestError ? err.message : 'Credit reservation failed.',
    });
    throw err;
  }

  run = await accountingRepo.transitionRunState({
    runId: run.id,
    toState: 'CREDITS_RESERVED',
    stage: 'reserving_credits',
    status: 'succeeded',
    creditTransactionId: reservationTxId,
  });

  const makeCreditRecord = (status: CreditTransactionRecord['status']): CreditTransactionRecord => ({
    id: reservationTxId,
    userId: input.userId,
    projectId: detail.project.id,
    idempotencyKey: `run:${run.id}:reserve`,
    operationType: 'ai_edit',
    creditsDelta: -reservationAmount,
    status,
    relatedTransactionId: null,
    createdAt: new Date().toISOString(),
  });

  const recordedUsages: AiUsageEventRecord[] = [];
  const recordedCosts: AiCostEventRecord[] = [];
  const warnings: string[] = [];

  try {
    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'SECTION_GENERATION',
      stage: 'edit',
      status: 'entered',
    });

    const editRes = await executeStageWithRetry({
      logicalRequestId: randomUUID(),
      stage: 'edit',
      modelId: editAssignment.modelId!,
      thinkingLevel: editAssignment.thinkingLevel!,
      systemInstruction: `You are editing ONE specific website section (${targetSection.type}) on page "${input.pageSlug}".
Return JSON matching { "visible"?: boolean, "styleOverrides"?: {...}, "props"?: {...}, "summary": string }.
Keep all unrelated fields intact and NEVER invent fake contact details, credentials, prices, or testimonials.`,
      prompt: JSON.stringify({
        instruction: input.instruction,
        currentSection: targetSection,
        allowedPageSlugs: currentDoc.pages.map((p) => p.slug),
        businessProfile: detail.project.businessProfile,
      }),
      parseAndValidate: (rawJson) => SectionEditProposalSchema.parse(rawJson),
      policy: input.retryPolicy,
      transport: input.transport,
    }).catch(async (err) => {
      if (err && Array.isArray(err.attempts)) {
        await recordStageAttemptTelemetry({
          accountingRepo,
          run,
          attempts: err.attempts,
          modelConfigVersion: routing.configVersion,
          recordedUsages,
          recordedCosts,
          warnings,
        });
      }
      throw err;
    });

    await recordStageAttemptTelemetry({
      accountingRepo,
      run,
      attempts: editRes.attempts,
      modelConfigVersion: routing.configVersion,
      recordedUsages,
      recordedCosts,
      warnings,
    });

    const proposal = editRes.parsed;
    const edited = updateWebsiteSection(currentDoc, input.pageSlug, input.sectionId, {
      visible: proposal.visible,
      styleOverrides: proposal.styleOverrides,
      propsPatch: proposal.props,
    });

    if (!edited.success) {
      throw new Phase3PipelineError({
        code: 'SCHEMA_VALIDATION_ERROR',
        httpStatus: 422,
        retryable: false,
        publicMessage: 'The requested edit could not be applied cleanly to that section.',
        internalDetail: edited.error,
      });
    }

    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'VALIDATING',
      stage: 'completeness_gate',
      status: 'entered',
    });

    const completeness = await validateWebsiteCompleteness({
      document: edited.updatedDoc,
      profile: detail.project.businessProfile ?? undefined,
      skipSsrRender: input.skipSsrRender,
    });

    if (!completeness.passed) {
      throw new Phase3PipelineError({
        code: 'COMPLETENESS_VALIDATION_ERROR',
        httpStatus: 422,
        retryable: false,
        publicMessage: 'The edited website failed completeness validation. No credits were charged.',
        internalDetail: completeness.blockers.join(' | '),
      });
    }

    const sanitizedDoc: WebsiteDocument = WebsiteDocumentSchema.parse({
      ...edited.updatedDoc,
      generation: {
        ...edited.updatedDoc.generation,
        model: 'server-managed',
      },
    });

    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'PERSISTING',
      stage: 'persisting_edit_revision',
      status: 'entered',
    });

    // Atomic single-transaction edit settlement: immutable revision + 2 credit commit + SUCCEEDED state + stage audit
    const settled = await accountingRepo.finalizeSettlement(
      {
        runId: run.id,
        userId: input.userId,
        expectedFromState: run.state,
        targetFinalState: 'SUCCEEDED',
        changeSource: 'ai_edit',
        document: sanitizedDoc,
        stage: 'atomic_edit_settlement',
        projectId: detail.project.id,
        expectedActiveRevisionId: detail.activeRevision.id,
        creditTransactionId: reservationTxId,
      },
      workspaceRepo
    );
    run = settled.run;

    await runReconciliationCheck({
      accountingRepo,
      run,
      usages: recordedUsages,
      costs: recordedCosts,
      creditTransactions: [makeCreditRecord('committed')],
      warnings,
    });

    return {
      operationId: run.id,
      generationRunId: run.id,
      replayed: false,
      status: run.state,
      project: settled.project,
      revision: settled.revision,
      document: settled.revision.document,
      editedSectionId: input.sectionId,
      editSummary: proposal.summary || 'Section updated.',
      creditsCharged: 2,
      balance: settled.balance,
      completeness,
    };
  } catch (err) {
    const classified =
      err instanceof Phase3PipelineError
        ? err
        : err instanceof HttpRequestError
          ? new Phase3PipelineError({
              code: 'PERSISTENCE_ERROR',
              httpStatus: err.status,
              retryable: false,
              publicMessage: err.message,
            })
          : new Phase3PipelineError({
              code: 'PROVIDER_UNAVAILABLE',
              httpStatus: 503,
              retryable: false,
              publicMessage: 'AI edit failed. Your reserved credits were refunded.',
            });

    try {
      await workspaceRepo.refundCreditReservation({
        userId: input.userId,
        transactionId: reservationTxId,
        idempotencyKey: `run:${run.id}:refund`,
      });
    } catch {
      run = await accountingRepo.transitionRunState({
        runId: run.id,
        toState: 'FAILED',
        stage: 'edit_refund_failed',
        status: 'failed',
        errorCode: 'CREDIT_SETTLEMENT_ERROR',
        safeErrorMessage: 'Edit credit refund requires administrative review.',
      });
      await runReconciliationCheck({
        accountingRepo,
        run,
        usages: recordedUsages,
        costs: recordedCosts,
        creditTransactions: [makeCreditRecord('reserved')],
        warnings,
      });
      throw err;
    }

    run = await accountingRepo.transitionRunState({
      runId: run.id,
      toState: 'REFUNDED',
      stage: 'edit_refund_completed',
      status: 'failed',
      errorCode: classified.code,
      safeErrorMessage: classified.publicMessage,
    });

    await runReconciliationCheck({
      accountingRepo,
      run,
      usages: recordedUsages,
      costs: recordedCosts,
      creditTransactions: [makeCreditRecord('rolled_back')],
      warnings,
    });

    if (err instanceof HttpRequestError) {
      throw err;
    }

    throw new HttpRequestError(classified.httpStatus, classified.code, classified.publicMessage);
  }
}
