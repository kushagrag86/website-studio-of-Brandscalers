import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertNoClientModelOverride,
  ClientModelOverrideError,
  getModelRoutingConfiguration,
  ModelConfigurationError,
  validateGenerationModelConfiguration,
} from '../../src/engine/generation/model-routing';
import {
  classifyGeminiProviderError,
  executeStageWithRetry,
  Phase3PipelineError,
  setTestRetryTimingHooks,
} from '../../src/engine/generation/retry-policy';
import type { ServerEnv } from '../../src/lib/env';

describe('Phase 3: Model Routing, Client Override Protection & Bounded Retries (GEN-001, GEN-002)', () => {
  afterEach(() => {
    setTestRetryTimingHooks(null);
    vi.restoreAllMocks();
  });

  it('assigns exact benchmark-approved models per stage and marks edit/repair as unbenchmarked configurable defaults', () => {
    const routing = getModelRoutingConfiguration();

    expect(routing.provider).toBe('google-gemini');
    expect(routing.assignments.stage1_understanding.modelId).toBe('gemini-3.8-flash');
    expect(routing.assignments.stage1_understanding.thinkingLevel).toBe('low');
    expect(routing.assignments.stage1_understanding.benchmarkStatus).toBe('benchmarked_approved');

    expect(routing.assignments.stage2_prompt_synthesis.modelId).toBe('gemini-3.8-flash');
    expect(routing.assignments.stage2_prompt_synthesis.thinkingLevel).toBe('low');

    expect(routing.assignments.stage3_site_planning.modelId).toBe('gemini-3.5-flash-lite');
    expect(routing.assignments.stage3_site_planning.thinkingLevel).toBe('minimal');

    expect(routing.assignments.stage4_section_generation.modelId).toBe('gemini-3.5-flash-lite');
    expect(routing.assignments.stage4_section_generation.thinkingLevel).toBe('minimal');

    expect(routing.assignments.stage5_assembly.executionMode).toBe('deterministic_workflow');
    expect(routing.assignments.stage5_assembly.modelId).toBeNull();

    expect(routing.assignments.edit.modelId).toBe('gemini-3.5-flash-lite');
    expect(routing.assignments.edit.benchmarkStatus).toBe('unbenchmarked_configurable_default');
    expect(routing.assignments.repair.modelId).toBe('gemini-3.5-flash-lite');
    expect(routing.assignments.repair.benchmarkStatus).toBe('unbenchmarked_configurable_default');
  });

  it('marks benchmarkStatus as unbenchmarked_override when env overrides stage models away from benchmark-approved defaults', () => {
    const overridden = getModelRoutingConfiguration({
      NODE_ENV: 'test',
      GEMINI_STAGE1_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_STAGE3_MODEL: 'gemini-3.8-flash',
    } as ServerEnv);

    expect(overridden.assignments.stage1_understanding.modelId).toBe('gemini-3.5-flash-lite');
    expect(overridden.assignments.stage1_understanding.benchmarkStatus).toBe('unbenchmarked_override');
    expect(overridden.assignments.stage2_prompt_synthesis.modelId).toBe('gemini-3.8-flash');
    expect(overridden.assignments.stage2_prompt_synthesis.benchmarkStatus).toBe('benchmarked_approved');
    expect(overridden.assignments.stage3_site_planning.modelId).toBe('gemini-3.8-flash');
    expect(overridden.assignments.stage3_site_planning.benchmarkStatus).toBe('unbenchmarked_override');
    expect(overridden.assignments.stage4_section_generation.modelId).toBe('gemini-3.5-flash-lite');
    expect(overridden.assignments.stage4_section_generation.benchmarkStatus).toBe('benchmarked_approved');
    expect(overridden.assignments.stage5_assembly.benchmarkStatus).toBe('deterministic');
    expect(overridden.assignments.stage5_assembly.modelId).toBeNull();
  });

  it('rejects unrecognized or non-Gemini model overrides cleanly without exposing secrets', () => {
    const fakeEnv = {
      NODE_ENV: 'test',
      GEMINI_API_KEY: 'AIzaSecretShouldNeverAppear',
      GEMINI_STAGE1_MODEL: 'claude-sonnet-5.5',
    } as ServerEnv;

    expect(() => getModelRoutingConfiguration(fakeEnv)).toThrowError(ModelConfigurationError);

    const validation = validateGenerationModelConfiguration({
      requireApiKey: true,
      env: fakeEnv,
    });
    expect(validation.valid).toBe(false);
    expect(validation.hasApiKey).toBe(true);
    expect(validation.issues.join(' ')).toContain('claude-sonnet-5.5');
    expect(JSON.stringify(validation)).not.toContain('AIzaSecretShouldNeverAppear');
  });

  it('blocks any client attempt to override models or AI providers', () => {
    expect(() => assertNoClientModelOverride({ model: 'gemini-3.8-flash' })).toThrowError(
      ClientModelOverrideError
    );
    expect(() => assertNoClientModelOverride({ provider: 'anthropic' })).toThrowError(
      ClientModelOverrideError
    );
    expect(() => assertNoClientModelOverride({ stageModels: { stage3: 'other' } })).toThrowError(
      ClientModelOverrideError
    );
    expect(() => assertNoClientModelOverride({ profile: { businessName: 'Test' } })).not.toThrow();
  });

  it('retries transient 503/504/429 errors on the exact same model without cross-model fallback', async () => {
    setTestRetryTimingHooks({
      sleep: async () => {},
      jitter: (max) => Math.floor(max / 2),
    });

    const observedModels: string[] = [];
    let callCount = 0;

    const res = await executeStageWithRetry<{ ok: boolean }>({
      logicalRequestId: 'req-transient-1',
      stage: 'stage1_understanding',
      modelId: 'gemini-3.8-flash',
      thinkingLevel: 'low',
      systemInstruction: 'Return JSON',
      prompt: '{}',
      parseAndValidate: (raw) => raw as { ok: boolean },
      policy: { maxRetries: 2, baseDelayMs: 100, maxDelayMs: 500, totalDeadlineMs: 10_000 },
      transport: {
        async execute(req) {
          observedModels.push(req.modelId);
          callCount += 1;
          if (callCount === 1) {
            throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
          }
          if (callCount === 2) {
            throw Object.assign(new Error('504 DEADLINE_EXCEEDED'), { status: 504 });
          }
          return {
            rawText: JSON.stringify({ ok: true }),
            httpStatus: 200,
            usageSource: 'provider_reported',
            usageMetadata: {
              promptTokenCount: 100,
              candidatesTokenCount: 25,
              thoughtsTokenCount: 10,
              totalTokenCount: 135,
            },
          };
        },
      },
    });

    expect(res.parsed.ok).toBe(true);
    expect(res.attempts).toHaveLength(3);
    expect(observedModels).toEqual(['gemini-3.8-flash', 'gemini-3.8-flash', 'gemini-3.8-flash']);
    expect(res.attempts[0].outcome).toBe('retryable_failure');
    expect(res.attempts[0].errorCode).toBe('PROVIDER_UNAVAILABLE');
    expect(res.attempts[1].outcome).toBe('retryable_failure');
    expect(res.attempts[1].errorCode).toBe('PROVIDER_TIMEOUT');
    expect(res.attempts[2].outcome).toBe('success');
  });

  it('fails fast on quota exhaustion, auth, permission, and 404 model-not-found without wasted retries', async () => {
    setTestRetryTimingHooks({ sleep: async () => {} });

    const nonRetryableErrors = [
      { err: Object.assign(new Error('API key not valid'), { status: 401 }), expectedCode: 'PROVIDER_AUTH_ERROR' },
      { err: Object.assign(new Error('PERMISSION_DENIED'), { status: 403 }), expectedCode: 'PROVIDER_PERMISSION_ERROR' },
      { err: Object.assign(new Error('Model not found for API version'), { status: 404 }), expectedCode: 'PROVIDER_MODEL_NOT_FOUND' },
      {
        err: Object.assign(new Error('429 RESOURCE_EXHAUSTED: You exceeded your current quota, limit: 0'), { status: 429 }),
        expectedCode: 'PROVIDER_QUOTA_EXHAUSTED',
      },
    ];

    for (const item of nonRetryableErrors) {
      let attemptsMade = 0;
      await expect(
        executeStageWithRetry({
          logicalRequestId: `failfast-${item.expectedCode}`,
          stage: 'stage3_site_planning',
          modelId: 'gemini-3.5-flash-lite',
          thinkingLevel: 'minimal',
          systemInstruction: 'Return JSON',
          prompt: '{}',
          parseAndValidate: (v) => v,
          policy: { maxRetries: 2, totalDeadlineMs: 10_000 },
          transport: {
            async execute() {
              attemptsMade += 1;
              throw item.err;
            },
          },
        })
      ).rejects.toMatchObject({ code: item.expectedCode });

      expect(attemptsMade).toBe(1);
    }

    const tempRateLimit = classifyGeminiProviderError(
      Object.assign(new Error('Too many requests per minute'), {
        status: 429,
        headers: { 'retry-after': '2' },
      })
    );
    expect(tempRateLimit).toBeInstanceOf(Phase3PipelineError);
    expect(tempRateLimit.code).toBe('PROVIDER_RATE_LIMITED');
    expect(tempRateLimit.retryable).toBe(true);
    expect(tempRateLimit.retryAfterMs).toBe(2000);

    const googleRpmQuotaMsg = classifyGeminiProviderError(
      Object.assign(
        new Error(
          '429 RESOURCE_EXHAUSTED: You exceeded your current quota, GenerateRequestsPerMinutePerProjectPerModel limit exceeded. Please retry in 24.5s.'
        ),
        { status: 429 }
      )
    );
    expect(googleRpmQuotaMsg.code).toBe('PROVIDER_RATE_LIMITED');
    expect(googleRpmQuotaMsg.retryable).toBe(true);
    expect(googleRpmQuotaMsg.retryAfterMs).toBe(24500);

    const googleDailyQuotaMsg = classifyGeminiProviderError(
      Object.assign(
        new Error(
          '429 RESOURCE_EXHAUSTED: You exceeded your current quota, GenerateRequestsPerDayPerProjectPerModel daily limit exceeded.'
        ),
        { status: 429 }
      )
    );
    expect(googleDailyQuotaMsg.code).toBe('PROVIDER_QUOTA_EXHAUSTED');
    expect(googleDailyQuotaMsg.retryable).toBe(false);
  });
});
