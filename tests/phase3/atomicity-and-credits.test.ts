import { beforeEach, describe, expect, it } from 'vitest';
import type { BusinessProfile } from '../../src/engine/schemas/business-profile';
import clinicBusiness from '../../src/fixtures/demo-business-clinic.json';
import { runPhase3AiEdit, runPhase3BuildGeneration } from '../../src/engine/generation/phase3-pipeline';
import { LocalMemoryWorkspaceStore } from '../../src/lib/persistence/local-memory-store';
import { LocalMemoryGenerationAccountingStore } from '../../src/lib/persistence/generation-store';
import { createDeterministicPhase3MockTransport } from './mock-transport';

describe('Phase 3: Atomicity, Credit Invariants & Idempotency (CRD-001, CRD-002, VAL-003)', () => {
  let workspaceRepo: LocalMemoryWorkspaceStore;
  let accountingRepo: LocalMemoryGenerationAccountingStore;
  const userId = '22222222-2222-4222-8222-222222222222';
  const profile = clinicBusiness as BusinessProfile;

  beforeEach(async () => {
    workspaceRepo = new LocalMemoryWorkspaceStore();
    accountingRepo = new LocalMemoryGenerationAccountingStore();
    await workspaceRepo.provisionInitialCredits(userId);
  });

  it('refunds full 250-credit reservation and leaves zero revisions when failure occurs at any stage', async () => {
    for (const failingStage of [
      'stage1_understanding',
      'stage2_prompt_synthesis',
      'stage3_site_planning',
      'stage4_section_generation',
    ] as const) {
      const localWorkspace = new LocalMemoryWorkspaceStore();
      const localAccounting = new LocalMemoryGenerationAccountingStore();
      await localWorkspace.provisionInitialCredits(userId);

      const transport = createDeterministicPhase3MockTransport({
        onExecute: async (req) => {
          if (req.stage === failingStage) {
            throw Object.assign(new Error(`Simulated quota outage at ${failingStage}`), {
              status: 429,
              message: 'Exceeded your current quota, limit: 0',
            });
          }
          return null;
        },
      });

      await expect(
        runPhase3BuildGeneration({
          userId,
          profile,
          idempotencyKey: `fail-${failingStage}`,
          transport,
          workspaceRepo: localWorkspace,
          accountingRepo: localAccounting,
        })
      ).rejects.toMatchObject({ status: 503 });

      const summary = await localWorkspace.getCreditSummary(userId);
      expect(summary.account?.balance).toBe(1000);
      expect(await localWorkspace.listProjects(userId)).toHaveLength(0);
    }
  });

  it('refunds 250 credits when revision persistence fails after AI stages succeed', async () => {
    const failingCreateRevisionRepo = Object.create(workspaceRepo) as LocalMemoryWorkspaceStore;
    failingCreateRevisionRepo.createRevision = async () => {
      throw new Error('Simulated DB persistence failure during createRevision');
    };

    await expect(
      runPhase3BuildGeneration({
        userId,
        profile,
        idempotencyKey: 'fail-on-persist-01',
        transport: createDeterministicPhase3MockTransport(),
        workspaceRepo: failingCreateRevisionRepo,
        accountingRepo,
      })
    ).rejects.toMatchObject({ status: 503 });

    const summary = await workspaceRepo.getCreditSummary(userId);
    expect(summary.account?.balance).toBe(1000);
  });

  it('rejects insufficient credit balances cleanly without calling Gemini', async () => {
    // 4 successful builds spend 4 * 250 = 1000 credits
    for (let i = 0; i < 4; i++) {
      const res = await runPhase3BuildGeneration({
        userId,
        profile,
        idempotencyKey: `drain-${i}`,
        transport: createDeterministicPhase3MockTransport(),
        workspaceRepo,
        accountingRepo,
      });
      expect(res.creditsCharged).toBe(250);
    }

    expect((await workspaceRepo.getCreditSummary(userId)).account?.balance).toBe(0);

    let aiCalled = false;
    await expect(
      runPhase3BuildGeneration({
        userId,
        profile,
        idempotencyKey: 'drain-over-budget',
        transport: createDeterministicPhase3MockTransport({
          onExecute: async () => {
            aiCalled = true;
            return null;
          },
        }),
        workspaceRepo,
        accountingRepo,
      })
    ).rejects.toMatchObject({ status: 402, code: 'INSUFFICIENT_CREDITS' });

    expect(aiCalled).toBe(false);
    expect((await workspaceRepo.getCreditSummary(userId)).account?.balance).toBe(0);
  });

  it('prevents negative balance under concurrent AI build reservations', async () => {
    const attempts = Array.from({ length: 6 }, (_, idx) =>
      runPhase3BuildGeneration({
        userId,
        profile,
        idempotencyKey: `concurrent-build-${idx}`,
        transport: createDeterministicPhase3MockTransport(),
        workspaceRepo,
        accountingRepo,
      })
    );

    const settled = await Promise.allSettled(attempts);
    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter((s) => s.status === 'rejected');

    expect(fulfilled).toHaveLength(4);
    expect(rejected).toHaveLength(2);
    expect((await workspaceRepo.getCreditSummary(userId)).account?.balance).toBe(0);
  });

  it('replays identical idempotency key without double charging and rejects payload mismatch with 409', async () => {
    let aiCallCount = 0;
    const countingTransport = createDeterministicPhase3MockTransport({
      onExecute: async () => {
        aiCallCount += 1;
        return null;
      },
    });

    const first = await runPhase3BuildGeneration({
      userId,
      profile,
      idempotencyKey: 'idem-key-stable-1',
      transport: countingTransport,
      workspaceRepo,
      accountingRepo,
    });

    const callsAfterFirst = aiCallCount;
    expect(first.balance).toBe(750);
    expect(first.replayed).toBe(false);

    const replay = await runPhase3BuildGeneration({
      userId,
      profile,
      idempotencyKey: 'idem-key-stable-1',
      transport: countingTransport,
      workspaceRepo,
      accountingRepo,
    });

    expect(replay.replayed).toBe(true);
    expect(replay.revision.id).toBe(first.revision.id);
    expect(aiCallCount).toBe(callsAfterFirst);
    expect((await workspaceRepo.getCreditSummary(userId)).account?.balance).toBe(750);

    // Same key with modified profile must fail with 409 IDEMPOTENCY_CONFLICT
    await expect(
      runPhase3BuildGeneration({
        userId,
        profile: { ...profile, businessName: 'Different Name' },
        idempotencyKey: 'idem-key-stable-1',
        transport: countingTransport,
        workspaceRepo,
        accountingRepo,
      })
    ).rejects.toMatchObject({ status: 409 });
  });

  it('charges exact 2 credits for valid AI edit, keeps other sections identical, and refunds on edit failure', async () => {
    const build = await runPhase3BuildGeneration({
      userId,
      profile,
      mode: 'static_fallback',
      idempotencyKey: 'edit-base-static',
      workspaceRepo,
      accountingRepo,
    });
    expect(build.balance).toBe(1000);

    const targetSection = build.document.pages[0].sections[1];
    const untouchedSection = build.document.pages[0].sections[2];

    const editRes = await runPhase3AiEdit({
      userId,
      projectId: build.project.id,
      pageSlug: 'home',
      sectionId: targetSection.id,
      instruction: 'Refine the hero title slightly.',
      expectedActiveRevisionId: build.revision.id,
      idempotencyKey: 'ai-edit-01',
      transport: createDeterministicPhase3MockTransport(),
      workspaceRepo,
      accountingRepo,
    });

    expect(editRes.creditsCharged).toBe(2);
    expect(editRes.balance).toBe(998);
    expect(editRes.revision.versionNumber).toBe(2);
    expect(editRes.document.pages[0].sections[2]).toEqual(untouchedSection);

    // Failed edit refunds the 2 reserved credits
    await expect(
      runPhase3AiEdit({
        userId,
        projectId: build.project.id,
        pageSlug: 'home',
        sectionId: targetSection.id,
        instruction: 'Break it',
        idempotencyKey: 'ai-edit-fail-02',
        transport: createDeterministicPhase3MockTransport({
          onExecute: async () => {
            throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
          },
        }),
        retryPolicy: { maxRetries: 0 },
        workspaceRepo,
        accountingRepo,
      })
    ).rejects.toMatchObject({ status: 503 });

    expect((await workspaceRepo.getCreditSummary(userId)).account?.balance).toBe(998);
  });
});
