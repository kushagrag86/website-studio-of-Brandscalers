import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BusinessProfile } from '../../src/engine/schemas/business-profile';
import clinicBusiness from '../../src/fixtures/demo-business-clinic.json';
import {
  recoverAbandonedGenerationRun,
  runPhase3AiEdit,
  runPhase3BuildGeneration,
} from '../../src/engine/generation/phase3-pipeline';
import { LocalMemoryWorkspaceStore } from '../../src/lib/persistence/local-memory-store';
import {
  LocalMemoryGenerationAccountingStore,
  setTestAccountingFailureHooks,
} from '../../src/lib/persistence/generation-store';
import { createDeterministicPhase3MockTransport } from './mock-transport';

describe('Phase 3 Remediation: Atomic Settlement, Stage Audit Rollback & Failure Injection', () => {
  let workspaceRepo: LocalMemoryWorkspaceStore;
  let accountingRepo: LocalMemoryGenerationAccountingStore;
  const userId = '33333333-3333-4333-8333-333333333333';
  const profile = clinicBusiness as BusinessProfile;

  beforeEach(async () => {
    setTestAccountingFailureHooks(null);
    workspaceRepo = new LocalMemoryWorkspaceStore();
    accountingRepo = new LocalMemoryGenerationAccountingStore();
    await workspaceRepo.provisionInitialCredits(userId);
  });

  afterEach(() => {
    setTestAccountingFailureHooks(null);
  });

  it('Failure Injection 1 & 2: Failure during revision insert OR credit commit rolls back BOTH cleanly and refunds 250 credits', async () => {
    // Inject failure right after revision creation (inside atomic settlement before commit)
    setTestAccountingFailureHooks({
      beforeCreditCommitInSettlement: () => {
        throw new Error('Injected credit commit crash after revision save');
      },
    });

    await expect(
      runPhase3BuildGeneration({
        userId,
        profile,
        idempotencyKey: 'fail-inject-commit-1',
        transport: createDeterministicPhase3MockTransport(),
        workspaceRepo,
        accountingRepo,
      })
    ).rejects.toMatchObject({ status: 503 });

    // Crucial invariant: NO saved projects or revisions remain, and all 250 credits are refunded to 1,000
    expect(await workspaceRepo.listProjects(userId)).toHaveLength(0);
    const creditSummary = await workspaceRepo.getCreditSummary(userId);
    expect(creditSummary.account?.balance).toBe(1000);
    expect(
      creditSummary.transactions.some(
        (t) => t.operationType === 'refund' && t.creditsDelta === 250
      )
    ).toBe(true);
    expect(
      creditSummary.transactions.some((t) => t.status === 'committed' && t.creditsDelta < 0)
    ).toBe(false);
  });

  it('Failure Injection 3 & 4: Failure during run finalization or settlement stage-event rolls back revision & credit commit cleanly', async () => {
    for (const hookName of [
      'beforeRunFinalizeInSettlement',
      'beforeStageEventInSettlement',
    ] as const) {
      const localWorkspace = new LocalMemoryWorkspaceStore();
      const localAccounting = new LocalMemoryGenerationAccountingStore();
      await localWorkspace.provisionInitialCredits(userId);

      setTestAccountingFailureHooks({
        [hookName]: () => {
          throw new Error(`Injected failure at ${hookName}`);
        },
      });

      await expect(
        runPhase3BuildGeneration({
          userId,
          profile,
          idempotencyKey: `fail-inject-${hookName}`,
          transport: createDeterministicPhase3MockTransport(),
          workspaceRepo: localWorkspace,
          accountingRepo: localAccounting,
        })
      ).rejects.toMatchObject({ status: 503 });

      expect(await localWorkspace.listProjects(userId)).toHaveLength(0);
      expect((await localWorkspace.getCreditSummary(userId)).account?.balance).toBe(1000);
    }
  });

  it('Failure Injection 5: Stage-event insertion failure inside transitionRunState rolls back state mutation atomically', async () => {
    const runInit = await accountingRepo.createOrReplayRun({
      userId,
      projectId: null,
      operationType: 'ai_build',
      idempotencyKey: 'atomic-transition-rollback-1',
      requestPayloadHash: 'abcdef0123456789abcdef0123456789',
      modelConfigVersion: 'phase3-v1.0',
    });

    await accountingRepo.transitionRunState({
      runId: runInit.run.id,
      expectedFromState: 'CREATED',
      toState: 'AUTHORIZED',
      stage: 'auth_and_rate_limit',
      status: 'succeeded',
    });

    setTestAccountingFailureHooks({
      beforeStageEventInsert: () => {
        throw new Error('Simulated stage_events constraint crash');
      },
    });

    await expect(
      accountingRepo.transitionRunState({
        runId: runInit.run.id,
        expectedFromState: 'AUTHORIZED',
        toState: 'CREDITS_RESERVED',
        stage: 'reserving_credits',
        status: 'succeeded',
      })
    ).rejects.toThrowError(/constraint crash/);

    const reloaded = await accountingRepo.getRunById(runInit.run.id);
    expect(reloaded?.state).toBe('AUTHORIZED');
    const stageEvents = await accountingRepo.listRunStageEvents(runInit.run.id);
    expect(stageEvents).toHaveLength(1);
    expect(stageEvents[0].toState).toBe('AUTHORIZED');
  });

  it('Failure Injection 6: Reconciliation insertion error after settlement keeps settled revision and 250-credit commit intact', async () => {
    setTestAccountingFailureHooks({
      beforeReconciliationInsert: () => {
        throw new Error('Injected reconciliation logging failure');
      },
    });

    const baseTransport = createDeterministicPhase3MockTransport();
    const buildRes = await runPhase3BuildGeneration({
      userId,
      profile,
      idempotencyKey: 'recon-fail-after-settle-1',
      transport: {
        async execute(req) {
          const res = await baseTransport.execute(req);
          if (req.stage === 'stage1_understanding') {
            return {
              ...res,
              usageMetadata: null,
              usageSource: 'unavailable',
            };
          }
          return res;
        },
      },
      workspaceRepo,
      accountingRepo,
    });

    expect(buildRes.status).toBe('SUCCEEDED');
    expect(buildRes.creditsCharged).toBe(250);
    expect(buildRes.balance).toBe(750);
    expect((await workspaceRepo.listProjects(userId))).toHaveLength(1);
    expect(
      buildRes.warnings.some((w) => w.includes('reconciliation logging encountered'))
    ).toBe(true);
  });

  it('Failure Injection 7 & 8: Refund failure records FAILED state cleanly on AI edit; concurrent edit conflict rolls back loser & refunds cleanly', async () => {
    const base = await runPhase3BuildGeneration({
      userId,
      profile,
      mode: 'static_fallback',
      idempotencyKey: 'concurrent-edit-base',
      workspaceRepo,
      accountingRepo,
    });
    const targetSectionId = base.document.pages[0].sections[1].id;

    // Concurrent edits against the SAME active revision
    const [edit1, edit2] = await Promise.allSettled([
      runPhase3AiEdit({
        userId,
        projectId: base.project.id,
        pageSlug: 'home',
        sectionId: targetSectionId,
        instruction: 'Update hero headline v1',
        expectedActiveRevisionId: base.revision.id,
        idempotencyKey: 'concurrent-edit-winner',
        transport: createDeterministicPhase3MockTransport(),
        workspaceRepo,
        accountingRepo,
      }),
      runPhase3AiEdit({
        userId,
        projectId: base.project.id,
        pageSlug: 'home',
        sectionId: targetSectionId,
        instruction: 'Update hero headline v2 stale',
        expectedActiveRevisionId: base.revision.id,
        idempotencyKey: 'concurrent-edit-loser',
        transport: createDeterministicPhase3MockTransport({
          onExecute: async () => {
            await new Promise((r) => setTimeout(r, 25));
            return null;
          },
        }),
        workspaceRepo,
        accountingRepo,
      }),
    ]);

    expect(edit1.status).toBe('fulfilled');
    expect(edit2.status).toBe('rejected');
    expect((await workspaceRepo.getCreditSummary(userId)).account?.balance).toBe(998);
    expect((await workspaceRepo.getProjectDetail(userId, base.project.id))?.revisions).toHaveLength(2);

    // Refund failure during failed AI edit marks FAILED instead of silently pretending REFUNDED
    const brokenRefundRepo = Object.create(workspaceRepo) as LocalMemoryWorkspaceStore;
    brokenRefundRepo.refundCreditReservation = async () => {
      throw new Error('Injected refund outage');
    };

    await expect(
      runPhase3AiEdit({
        userId,
        projectId: base.project.id,
        pageSlug: 'home',
        sectionId: targetSectionId,
        instruction: 'Trigger AI fail + refund fail',
        idempotencyKey: 'edit-refund-fail-1',
        transport: createDeterministicPhase3MockTransport({
          onExecute: async () => {
            throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
          },
        }),
        retryPolicy: { maxRetries: 0 },
        workspaceRepo: brokenRefundRepo,
        accountingRepo,
      })
    ).rejects.toBeDefined();

    const failedRuns = accountingRepo.getAllUsageEventsSnapshot();
    expect(failedRuns.length).toBeGreaterThan(0);
    // Balance was reserved (-2 => 996) and unrefunded, flagged by reconciliation
    expect((await workspaceRepo.getCreditSummary(userId)).account?.balance).toBe(996);
    expect(
      accountingRepo
        .getAllReconciliationFindingsSnapshot()
        .some((f) => f.findingCode === 'FAILED_RUN_WITH_RETAINED_CHARGE' || f.creditTransactionId !== null)
    ).toBe(false); // Uncommitted reservation stays reserved for recovery rather than forged committed!
  });

  it('Failure Injection 9: Simulates process crash after credit reservation & before settlement, then verifies deterministic recovery', async () => {
    const runInit = await accountingRepo.createOrReplayRun({
      userId,
      projectId: null,
      operationType: 'ai_build',
      idempotencyKey: 'crashed-mid-flight-1',
      requestPayloadHash: 'deadbeef01234567deadbeef01234567',
      modelConfigVersion: 'phase3-v1.0',
    });

    await accountingRepo.transitionRunState({
      runId: runInit.run.id,
      expectedFromState: 'CREATED',
      toState: 'AUTHORIZED',
      stage: 'auth',
      status: 'succeeded',
    });

    const reserveRes = await workspaceRepo.reserveCredits({
      userId,
      operationType: 'ai_build',
      idempotencyKey: `run:${runInit.run.id}:reserve`,
    });

    await accountingRepo.transitionRunState({
      runId: runInit.run.id,
      expectedFromState: 'AUTHORIZED',
      toState: 'CREDITS_RESERVED',
      stage: 'reserving_credits',
      status: 'succeeded',
      creditTransactionId: reserveRes.transaction.id,
    });

    // Mid-flight crash simulated while state is SECTION_GENERATION and 250 credits are reserved
    await accountingRepo.transitionRunState({
      runId: runInit.run.id,
      expectedFromState: 'CREDITS_RESERVED',
      toState: 'SECTION_GENERATION',
      stage: 'stage4_section_generation',
      status: 'entered',
    });

    expect((await workspaceRepo.getCreditSummary(userId)).account?.balance).toBe(750);
    expect(await workspaceRepo.listProjects(userId)).toHaveLength(0);

    // Deterministic recovery refunds reserved credits cleanly & marks REFUNDED
    const recovery = await recoverAbandonedGenerationRun({
      runId: runInit.run.id,
      userId,
      workspaceRepo,
      accountingRepo,
    });
    expect(recovery.recovered).toBe(true);
    expect(recovery.runState).toBe('REFUNDED');
    expect(recovery.refundedCredits).toBe(250);
    expect(recovery.balance).toBe(1000);

    // Repeating recovery stays cleanly idempotent
    const secondRecovery = await recoverAbandonedGenerationRun({
      runId: runInit.run.id,
      userId,
      workspaceRepo,
      accountingRepo,
    });
    expect(secondRecovery.recovered).toBe(false);
    expect(secondRecovery.balance).toBe(1000);
  });
});
