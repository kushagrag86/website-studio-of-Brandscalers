import crypto from 'crypto';
import type {
  AiCostEventInput,
  AiCostEventRecord,
  AiUsageEventInput,
  AiUsageEventRecord,
  GenerationOperationType,
  GenerationRunRecord,
  GenerationRunState,
  GenerationStageEventRecord,
  ReconciliationFindingInput,
  ReconciliationFindingRecord,
} from '@/lib/accounting/types';
import { getServerEnv } from '@/lib/env';
import { HttpRequestError } from '@/lib/http';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import type { CookieAdapterTarget } from '@/lib/supabase/server';

export const ALLOWED_GENERATION_TRANSITIONS: Record<GenerationRunState, readonly GenerationRunState[]> = {
  CREATED: ['AUTHORIZED', 'FAILED', 'CANCELLED'],
  AUTHORIZED: ['CREDITS_RESERVED', 'PERSISTING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED'],
  CREDITS_RESERVED: [
    'UNDERSTANDING',
    'PROMPT_SYNTHESIS',
    'SITE_PLANNING',
    'SECTION_GENERATION',
    'VALIDATING',
    'STATIC_FALLBACK_SUCCEEDED',
    'FAILED',
    'CANCELLED',
    'REFUNDED',
  ],
  UNDERSTANDING: ['PROMPT_SYNTHESIS', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED'],
  PROMPT_SYNTHESIS: ['SITE_PLANNING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED'],
  SITE_PLANNING: ['SECTION_GENERATION', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED'],
  SECTION_GENERATION: ['ASSEMBLING', 'VALIDATING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED'],
  ASSEMBLING: ['VALIDATING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED'],
  VALIDATING: ['PERSISTING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED'],
  PERSISTING: ['SUCCEEDED', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED'],
  SUCCEEDED: [],
  STATIC_FALLBACK_SUCCEEDED: [],
  FAILED: ['REFUNDED'],
  CANCELLED: ['REFUNDED'],
  REFUNDED: [],
};

export function assertValidStateTransition(
  from: GenerationRunState,
  to: GenerationRunState
): void {
  const allowed = ALLOWED_GENERATION_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new HttpRequestError(
      409,
      'INVALID_GENERATION_STATE_TRANSITION',
      `Invalid generation state transition from ${from} to ${to}.`
    );
  }
}

export interface CreateGenerationRunInput {
  userId: string;
  projectId?: string | null;
  operationType: GenerationOperationType;
  idempotencyKey: string;
  requestPayloadHash: string;
  modelConfigVersion: string;
}

export interface CreateGenerationRunResult {
  run: GenerationRunRecord;
  replayed: boolean;
}

export interface GenerationAccountingRepository {
  createOrReplayRun(input: CreateGenerationRunInput): Promise<CreateGenerationRunResult>;
  getRunById(runId: string): Promise<GenerationRunRecord | null>;
  transitionRunState(params: {
    runId: string;
    expectedFromState?: GenerationRunState;
    toState: GenerationRunState;
    stage: string;
    status: 'entered' | 'succeeded' | 'failed' | 'skipped';
    projectId?: string | null;
    revisionId?: string | null;
    creditTransactionId?: string | null;
    errorCode?: string | null;
    safeErrorMessage?: string | null;
    diagnosticsJson?: Record<string, unknown> | null;
  }): Promise<GenerationRunRecord>;
  recordUsageEvent(input: AiUsageEventInput): Promise<AiUsageEventRecord>;
  recordCostEvent(input: AiCostEventInput): Promise<AiCostEventRecord>;
  recordReconciliationFindings(findings: ReconciliationFindingInput[]): Promise<ReconciliationFindingRecord[]>;
  listRunUsageEvents(runId: string): Promise<AiUsageEventRecord[]>;
  listRunCostEvents(runId: string): Promise<AiCostEventRecord[]>;
  listRunStageEvents(runId: string): Promise<GenerationStageEventRecord[]>;
}

function mapRunRow(row: Record<string, unknown>): GenerationRunRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: row.project_id ? String(row.project_id) : null,
    revisionId: row.revision_id ? String(row.revision_id) : null,
    creditTransactionId: row.credit_transaction_id ? String(row.credit_transaction_id) : null,
    operationType: String(row.operation_type) as GenerationOperationType,
    idempotencyKey: String(row.idempotency_key),
    requestPayloadHash: String(row.request_payload_hash),
    state: String(row.state) as GenerationRunState,
    modelConfigVersion: String(row.model_config_version),
    errorCode: row.error_code ? String(row.error_code) : null,
    safeErrorMessage: row.safe_error_message ? String(row.safe_error_message) : null,
    startedAt: String(row.started_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapUsageRow(row: Record<string, unknown>): AiUsageEventRecord {
  return {
    id: String(row.id),
    generationRunId: row.generation_run_id ? String(row.generation_run_id) : null,
    logicalRequestId: String(row.logical_request_id),
    parentRequestId: row.parent_request_id ? String(row.parent_request_id) : null,
    attemptNumber: Number(row.attempt_number),
    stage: String(row.stage),
    provider: 'google-gemini',
    modelId: String(row.model_id),
    modelConfigVersion: String(row.model_config_version),
    providerRequestId: row.provider_request_id ? String(row.provider_request_id) : null,
    startedAt: String(row.started_at),
    completedAt: String(row.completed_at),
    durationMs: Number(row.duration_ms),
    outcome: String(row.outcome) as AiUsageEventRecord['outcome'],
    errorClassification: row.error_classification ? String(row.error_classification) : null,
    promptTokens: row.prompt_tokens === null ? null : Number(row.prompt_tokens),
    candidatesTokens: row.candidates_tokens === null ? null : Number(row.candidates_tokens),
    thoughtsTokens: row.thoughts_tokens === null ? null : Number(row.thoughts_tokens),
    totalTokens: row.total_tokens === null ? null : Number(row.total_tokens),
    usageSource: String(row.usage_source) as AiUsageEventRecord['usageSource'],
    usageAvailabilityStatus: String(row.usage_availability_status) as AiUsageEventRecord['usageAvailabilityStatus'],
    pricingVersion: row.pricing_version ? String(row.pricing_version) : null,
    createdAt: String(row.created_at),
  };
}

function mapCostRow(row: Record<string, unknown>): AiCostEventRecord {
  return {
    id: String(row.id),
    generationRunId: row.generation_run_id ? String(row.generation_run_id) : null,
    usageEventId: String(row.usage_event_id),
    provider: 'google-gemini',
    modelId: String(row.model_id),
    pricingVersion: String(row.pricing_version),
    pricingEffectiveDate: String(row.pricing_effective_date),
    currency: 'USD',
    inputTokensQty: row.input_tokens_qty === null ? null : Number(row.input_tokens_qty),
    outputTokensQty: row.output_tokens_qty === null ? null : Number(row.output_tokens_qty),
    thinkingTokensQty: row.thinking_tokens_qty === null ? null : Number(row.thinking_tokens_qty),
    inputUnitPricePer1M: row.input_unit_price_per_1m === null ? null : Number(row.input_unit_price_per_1m),
    outputUnitPricePer1M: row.output_unit_price_per_1m === null ? null : Number(row.output_unit_price_per_1m),
    inputCostUsd: row.input_cost_usd === null ? null : Number(row.input_cost_usd),
    outputCostUsd: row.output_cost_usd === null ? null : Number(row.output_cost_usd),
    otherCostUsd: row.other_cost_usd === null ? null : Number(row.other_cost_usd),
    totalKnownCostUsd: row.total_known_cost_usd === null ? null : Number(row.total_known_cost_usd),
    costCompleteness: String(row.cost_completeness) as AiCostEventRecord['costCompleteness'],
    incompletenessReason: row.incompleteness_reason ? String(row.incompleteness_reason) : null,
    calculatedAt: String(row.calculated_at),
    createdAt: String(row.created_at),
  };
}

export class LocalMemoryGenerationAccountingStore implements GenerationAccountingRepository {
  private readonly runs = new Map<string, GenerationRunRecord>();
  private readonly stageEvents: GenerationStageEventRecord[] = [];
  private readonly usageEvents = new Map<string, AiUsageEventRecord>();
  private readonly costEvents = new Map<string, AiCostEventRecord>();
  private readonly reconciliationFindings: ReconciliationFindingRecord[] = [];

  clear(): void {
    this.runs.clear();
    this.stageEvents.length = 0;
    this.usageEvents.clear();
    this.costEvents.clear();
    this.reconciliationFindings.length = 0;
  }

  getAllUsageEventsSnapshot(): AiUsageEventRecord[] {
    return Array.from(this.usageEvents.values()).map((u) => structuredClone(u));
  }

  getAllCostEventsSnapshot(): AiCostEventRecord[] {
    return Array.from(this.costEvents.values()).map((c) => structuredClone(c));
  }

  getAllReconciliationFindingsSnapshot(): ReconciliationFindingRecord[] {
    return this.reconciliationFindings.map((f) => structuredClone(f));
  }

  async createOrReplayRun(input: CreateGenerationRunInput): Promise<CreateGenerationRunResult> {
    const trimmedKey = input.idempotencyKey.trim();
    if (!trimmedKey || trimmedKey.length > 160) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'A valid idempotency key is required.');
    }

    for (const existing of this.runs.values()) {
      if (
        existing.userId === input.userId &&
        existing.operationType === input.operationType &&
        existing.idempotencyKey === trimmedKey
      ) {
        if (existing.requestPayloadHash !== input.requestPayloadHash) {
          throw new HttpRequestError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'Idempotency key was already used for a different request payload.'
          );
        }
        return { run: structuredClone(existing), replayed: true };
      }
    }

    const now = new Date().toISOString();
    const record: GenerationRunRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      projectId: input.projectId ?? null,
      revisionId: null,
      creditTransactionId: null,
      operationType: input.operationType,
      idempotencyKey: trimmedKey,
      requestPayloadHash: input.requestPayloadHash,
      state: 'CREATED',
      modelConfigVersion: input.modelConfigVersion,
      errorCode: null,
      safeErrorMessage: null,
      startedAt: now,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.runs.set(record.id, structuredClone(record));
    return { run: structuredClone(record), replayed: false };
  }

  async getRunById(runId: string): Promise<GenerationRunRecord | null> {
    const found = this.runs.get(runId);
    return found ? structuredClone(found) : null;
  }

  async transitionRunState(params: {
    runId: string;
    expectedFromState?: GenerationRunState;
    toState: GenerationRunState;
    stage: string;
    status: 'entered' | 'succeeded' | 'failed' | 'skipped';
    projectId?: string | null;
    revisionId?: string | null;
    creditTransactionId?: string | null;
    errorCode?: string | null;
    safeErrorMessage?: string | null;
    diagnosticsJson?: Record<string, unknown> | null;
  }): Promise<GenerationRunRecord> {
    const run = this.runs.get(params.runId);
    if (!run) {
      throw new HttpRequestError(404, 'GENERATION_RUN_NOT_FOUND', 'Generation run not found.');
    }

    if (params.expectedFromState && run.state !== params.expectedFromState) {
      throw new HttpRequestError(
        409,
        'CONCURRENT_GENERATION_STATE_CONFLICT',
        `Generation run state expected ${params.expectedFromState} but found ${run.state}.`
      );
    }

    const fromState = run.state;
    if (params.toState !== fromState) {
      assertValidStateTransition(fromState, params.toState);
    }

    const now = new Date().toISOString();
    const isTerminal =
      params.toState === 'SUCCEEDED' ||
      params.toState === 'STATIC_FALLBACK_SUCCEEDED' ||
      params.toState === 'FAILED' ||
      params.toState === 'CANCELLED' ||
      params.toState === 'REFUNDED';

    const updated: GenerationRunRecord = {
      ...run,
      state: params.toState,
      projectId: params.projectId !== undefined ? params.projectId : run.projectId,
      revisionId: params.revisionId !== undefined ? params.revisionId : run.revisionId,
      creditTransactionId:
        params.creditTransactionId !== undefined ? params.creditTransactionId : run.creditTransactionId,
      errorCode: params.errorCode !== undefined ? params.errorCode : run.errorCode,
      safeErrorMessage:
        params.safeErrorMessage !== undefined ? params.safeErrorMessage : run.safeErrorMessage,
      completedAt: isTerminal ? now : run.completedAt,
      updatedAt: now,
    };
    this.runs.set(updated.id, structuredClone(updated));

    this.stageEvents.push({
      id: crypto.randomUUID(),
      generationRunId: updated.id,
      fromState,
      toState: params.toState,
      stage: params.stage,
      status: params.status,
      errorCode: params.errorCode ?? null,
      diagnosticsJson: params.diagnosticsJson ?? null,
      createdAt: now,
    });

    return structuredClone(updated);
  }

  async recordUsageEvent(input: AiUsageEventInput): Promise<AiUsageEventRecord> {
    for (const existing of this.usageEvents.values()) {
      if (
        existing.logicalRequestId === input.logicalRequestId &&
        existing.attemptNumber === input.attemptNumber
      ) {
        throw new HttpRequestError(
          409,
          'DUPLICATE_USAGE_EVENT',
          'Usage event for this logical request attempt already exists.'
        );
      }
    }
    const now = new Date().toISOString();
    const record: AiUsageEventRecord = {
      ...input,
      id: crypto.randomUUID(),
      parentRequestId: input.parentRequestId ?? null,
      providerRequestId: input.providerRequestId ?? null,
      createdAt: now,
    };
    this.usageEvents.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async recordCostEvent(input: AiCostEventInput): Promise<AiCostEventRecord> {
    for (const existing of this.costEvents.values()) {
      if (existing.usageEventId === input.usageEventId) {
        throw new HttpRequestError(
          409,
          'DUPLICATE_COST_EVENT',
          'Cost event for this usage event already exists.'
        );
      }
    }
    const now = new Date().toISOString();
    const record: AiCostEventRecord = {
      ...input,
      id: crypto.randomUUID(),
      createdAt: now,
    };
    this.costEvents.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async recordReconciliationFindings(
    findings: ReconciliationFindingInput[]
  ): Promise<ReconciliationFindingRecord[]> {
    const created: ReconciliationFindingRecord[] = [];
    const now = new Date().toISOString();
    for (const f of findings) {
      const rec: ReconciliationFindingRecord = {
        ...f,
        id: crypto.randomUUID(),
        generationRunId: f.generationRunId ?? null,
        creditTransactionId: f.creditTransactionId ?? null,
        usageEventId: f.usageEventId ?? null,
        costEventId: f.costEventId ?? null,
        resolutionStatus: f.resolutionStatus ?? 'open',
        createdAt: now,
      };
      this.reconciliationFindings.push(structuredClone(rec));
      created.push(structuredClone(rec));
    }
    return created;
  }

  async listRunUsageEvents(runId: string): Promise<AiUsageEventRecord[]> {
    return Array.from(this.usageEvents.values())
      .filter((u) => u.generationRunId === runId)
      .map((u) => structuredClone(u));
  }

  async listRunCostEvents(runId: string): Promise<AiCostEventRecord[]> {
    return Array.from(this.costEvents.values())
      .filter((c) => c.generationRunId === runId)
      .map((c) => structuredClone(c));
  }

  async listRunStageEvents(runId: string): Promise<GenerationStageEventRecord[]> {
    return this.stageEvents
      .filter((s) => s.generationRunId === runId)
      .map((s) => structuredClone(s));
  }
}

export class SupabaseGenerationAccountingStore implements GenerationAccountingRepository {
  async createOrReplayRun(input: CreateGenerationRunInput): Promise<CreateGenerationRunResult> {
    const admin = createSupabaseAdminClient();
    const trimmedKey = input.idempotencyKey.trim();

    const { data: existingRow, error: lookupErr } = await admin
      .from('generation_runs')
      .select('*')
      .eq('user_id', input.userId)
      .eq('operation_type', input.operationType)
      .eq('idempotency_key', trimmedKey)
      .maybeSingle();

    if (lookupErr) {
      throw new HttpRequestError(503, 'ACCOUNTING_UNAVAILABLE', 'Unable to verify generation run idempotency.');
    }

    if (existingRow) {
      const mapped = mapRunRow(existingRow as Record<string, unknown>);
      if (mapped.requestPayloadHash !== input.requestPayloadHash) {
        throw new HttpRequestError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'Idempotency key was already used for a different request payload.'
        );
      }
      return { run: mapped, replayed: true };
    }

    const { data: insertedRow, error: insertErr } = await admin
      .from('generation_runs')
      .insert({
        user_id: input.userId,
        project_id: input.projectId ?? null,
        operation_type: input.operationType,
        idempotency_key: trimmedKey,
        request_payload_hash: input.requestPayloadHash,
        state: 'CREATED',
        model_config_version: input.modelConfigVersion,
      })
      .select('*')
      .single();

    if (insertErr) {
      if (insertErr.code === '23505') {
        const { data: raceRow } = await admin
          .from('generation_runs')
          .select('*')
          .eq('user_id', input.userId)
          .eq('operation_type', input.operationType)
          .eq('idempotency_key', trimmedKey)
          .single();
        if (raceRow) {
          const mappedRace = mapRunRow(raceRow as Record<string, unknown>);
          if (mappedRace.requestPayloadHash !== input.requestPayloadHash) {
            throw new HttpRequestError(
              409,
              'IDEMPOTENCY_CONFLICT',
              'Idempotency key was already used for a different request payload.'
            );
          }
          return { run: mappedRace, replayed: true };
        }
      }
      throw new HttpRequestError(503, 'ACCOUNTING_UNAVAILABLE', 'Unable to initialize generation run.');
    }

    return { run: mapRunRow(insertedRow as Record<string, unknown>), replayed: false };
  }

  async getRunById(runId: string): Promise<GenerationRunRecord | null> {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from('generation_runs')
      .select('*')
      .eq('id', runId)
      .maybeSingle();

    if (error) {
      throw new HttpRequestError(503, 'ACCOUNTING_UNAVAILABLE', 'Unable to read generation run.');
    }
    return data ? mapRunRow(data as Record<string, unknown>) : null;
  }

  async transitionRunState(params: {
    runId: string;
    expectedFromState?: GenerationRunState;
    toState: GenerationRunState;
    stage: string;
    status: 'entered' | 'succeeded' | 'failed' | 'skipped';
    projectId?: string | null;
    revisionId?: string | null;
    creditTransactionId?: string | null;
    errorCode?: string | null;
    safeErrorMessage?: string | null;
    diagnosticsJson?: Record<string, unknown> | null;
  }): Promise<GenerationRunRecord> {
    const admin = createSupabaseAdminClient();
    const current = await this.getRunById(params.runId);
    if (!current) {
      throw new HttpRequestError(404, 'GENERATION_RUN_NOT_FOUND', 'Generation run not found.');
    }
    if (params.expectedFromState && current.state !== params.expectedFromState) {
      throw new HttpRequestError(
        409,
        'CONCURRENT_GENERATION_STATE_CONFLICT',
        `Generation run state expected ${params.expectedFromState} but found ${current.state}.`
      );
    }
    if (params.toState !== current.state) {
      assertValidStateTransition(current.state, params.toState);
    }

    const now = new Date().toISOString();
    const isTerminal =
      params.toState === 'SUCCEEDED' ||
      params.toState === 'STATIC_FALLBACK_SUCCEEDED' ||
      params.toState === 'FAILED' ||
      params.toState === 'CANCELLED' ||
      params.toState === 'REFUNDED';

    let query = admin
      .from('generation_runs')
      .update({
        state: params.toState,
        ...(params.projectId !== undefined ? { project_id: params.projectId } : {}),
        ...(params.revisionId !== undefined ? { revision_id: params.revisionId } : {}),
        ...(params.creditTransactionId !== undefined
          ? { credit_transaction_id: params.creditTransactionId }
          : {}),
        ...(params.errorCode !== undefined ? { error_code: params.errorCode } : {}),
        ...(params.safeErrorMessage !== undefined ? { safe_error_message: params.safeErrorMessage } : {}),
        ...(isTerminal ? { completed_at: now } : {}),
      })
      .eq('id', params.runId)
      .eq('state', current.state);

    const { data: updatedRow, error: updateErr } = await query.select('*').maybeSingle();
    if (updateErr || !updatedRow) {
      throw new HttpRequestError(
        409,
        'CONCURRENT_GENERATION_STATE_CONFLICT',
        'Failed to transition generation run state cleanly.'
      );
    }

    await admin.from('generation_stage_events').insert({
      generation_run_id: params.runId,
      from_state: current.state,
      to_state: params.toState,
      stage: params.stage,
      status: params.status,
      error_code: params.errorCode ?? null,
      diagnostics_json: params.diagnosticsJson ?? null,
    });

    return mapRunRow(updatedRow as Record<string, unknown>);
  }

  async recordUsageEvent(input: AiUsageEventInput): Promise<AiUsageEventRecord> {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from('ai_usage_events')
      .insert({
        generation_run_id: input.generationRunId,
        logical_request_id: input.logicalRequestId,
        parent_request_id: input.parentRequestId ?? null,
        attempt_number: input.attemptNumber,
        stage: input.stage,
        provider: input.provider,
        model_id: input.modelId,
        model_config_version: input.modelConfigVersion,
        provider_request_id: input.providerRequestId ?? null,
        started_at: input.startedAt,
        completed_at: input.completedAt,
        duration_ms: input.durationMs,
        outcome: input.outcome,
        error_classification: input.errorClassification,
        prompt_tokens: input.promptTokens,
        candidates_tokens: input.candidatesTokens,
        thoughts_tokens: input.thoughtsTokens,
        total_tokens: input.totalTokens,
        usage_source: input.usageSource,
        usage_availability_status: input.usageAvailabilityStatus,
        pricing_version: input.pricingVersion,
      })
      .select('*')
      .single();

    if (error || !data) {
      if (error?.code === '23505') {
        throw new HttpRequestError(409, 'DUPLICATE_USAGE_EVENT', 'Duplicate AI usage event.');
      }
      throw new HttpRequestError(503, 'ACCOUNTING_UNAVAILABLE', 'Unable to record AI usage event.');
    }

    return mapUsageRow(data as Record<string, unknown>);
  }

  async recordCostEvent(input: AiCostEventInput): Promise<AiCostEventRecord> {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from('ai_cost_events')
      .insert({
        generation_run_id: input.generationRunId,
        usage_event_id: input.usageEventId,
        provider: input.provider,
        model_id: input.modelId,
        pricing_version: input.pricingVersion,
        pricing_effective_date: input.pricingEffectiveDate,
        currency: input.currency,
        input_tokens_qty: input.inputTokensQty,
        output_tokens_qty: input.outputTokensQty,
        thinking_tokens_qty: input.thinkingTokensQty,
        input_unit_price_per_1m: input.inputUnitPricePer1M,
        output_unit_price_per_1m: input.outputUnitPricePer1M,
        input_cost_usd: input.inputCostUsd,
        output_cost_usd: input.outputCostUsd,
        other_cost_usd: input.otherCostUsd,
        total_known_cost_usd: input.totalKnownCostUsd,
        cost_completeness: input.costCompleteness,
        incompleteness_reason: input.incompletenessReason,
        calculated_at: input.calculatedAt,
      })
      .select('*')
      .single();

    if (error || !data) {
      if (error?.code === '23505') {
        throw new HttpRequestError(409, 'DUPLICATE_COST_EVENT', 'Duplicate AI cost event.');
      }
      throw new HttpRequestError(503, 'ACCOUNTING_UNAVAILABLE', 'Unable to record AI cost event.');
    }

    return mapCostRow(data as Record<string, unknown>);
  }

  async recordReconciliationFindings(
    findings: ReconciliationFindingInput[]
  ): Promise<ReconciliationFindingRecord[]> {
    if (findings.length === 0) return [];
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from('generation_reconciliation_findings')
      .insert(
        findings.map((f) => ({
          generation_run_id: f.generationRunId ?? null,
          credit_transaction_id: f.creditTransactionId ?? null,
          usage_event_id: f.usageEventId ?? null,
          cost_event_id: f.costEventId ?? null,
          finding_code: f.findingCode,
          severity: f.severity,
          expected_state: f.expectedState,
          actual_state: f.actualState,
          resolution_status: f.resolutionStatus ?? 'open',
        }))
      )
      .select('*');

    if (error) {
      throw new HttpRequestError(503, 'ACCOUNTING_UNAVAILABLE', 'Unable to store reconciliation findings.');
    }

    return (data ?? []).map((row) => ({
      id: String(row.id),
      generationRunId: row.generation_run_id ? String(row.generation_run_id) : null,
      creditTransactionId: row.credit_transaction_id ? String(row.credit_transaction_id) : null,
      usageEventId: row.usage_event_id ? String(row.usage_event_id) : null,
      costEventId: row.cost_event_id ? String(row.cost_event_id) : null,
      findingCode: String(row.finding_code),
      severity: String(row.severity) as ReconciliationFindingRecord['severity'],
      expectedState: String(row.expected_state),
      actualState: String(row.actual_state),
      resolutionStatus: String(row.resolution_status) as ReconciliationFindingRecord['resolutionStatus'],
      createdAt: String(row.created_at),
    }));
  }

  async listRunUsageEvents(runId: string): Promise<AiUsageEventRecord[]> {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from('ai_usage_events')
      .select('*')
      .eq('generation_run_id', runId)
      .order('created_at', { ascending: true });
    if (error) {
      throw new HttpRequestError(503, 'ACCOUNTING_UNAVAILABLE', 'Unable to read usage events.');
    }
    return (data ?? []).map((row) => mapUsageRow(row as Record<string, unknown>));
  }

  async listRunCostEvents(runId: string): Promise<AiCostEventRecord[]> {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from('ai_cost_events')
      .select('*')
      .eq('generation_run_id', runId)
      .order('created_at', { ascending: true });
    if (error) {
      throw new HttpRequestError(503, 'ACCOUNTING_UNAVAILABLE', 'Unable to read cost events.');
    }
    return (data ?? []).map((row) => mapCostRow(row as Record<string, unknown>));
  }

  async listRunStageEvents(runId: string): Promise<GenerationStageEventRecord[]> {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from('generation_stage_events')
      .select('*')
      .eq('generation_run_id', runId)
      .order('created_at', { ascending: true });
    if (error) {
      throw new HttpRequestError(503, 'ACCOUNTING_UNAVAILABLE', 'Unable to read stage events.');
    }
    return (data ?? []).map((row) => ({
      id: String(row.id),
      generationRunId: String(row.generation_run_id),
      fromState: row.from_state ? (String(row.from_state) as GenerationRunState) : null,
      toState: String(row.to_state) as GenerationRunState,
      stage: String(row.stage),
      status: String(row.status) as GenerationStageEventRecord['status'],
      errorCode: row.error_code ? String(row.error_code) : null,
      diagnosticsJson: (row.diagnostics_json as Record<string, unknown> | null) ?? null,
      createdAt: String(row.created_at),
    }));
  }
}

const sharedLocalGenerationAccountingStore = new LocalMemoryGenerationAccountingStore();
let testGenerationAccountingOverride: GenerationAccountingRepository | null = null;

export function getSharedLocalMemoryGenerationAccountingStore(): LocalMemoryGenerationAccountingStore {
  return sharedLocalGenerationAccountingStore;
}

export function setTestGenerationAccountingRepository(
  repo: GenerationAccountingRepository | null
): void {
  testGenerationAccountingOverride = repo;
}

export async function getGenerationAccountingRepository(
  _target?: CookieAdapterTarget
): Promise<GenerationAccountingRepository> {
  if (testGenerationAccountingOverride) {
    return testGenerationAccountingOverride;
  }

  if (isSupabaseAdminConfigured()) {
    return new SupabaseGenerationAccountingStore();
  }

  const env = getServerEnv();
  if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
    return sharedLocalGenerationAccountingStore;
  }

  throw new HttpRequestError(
    503,
    'ACCOUNTING_SERVICE_UNAVAILABLE',
    'Server generation accounting persistence is not configured.'
  );
}
