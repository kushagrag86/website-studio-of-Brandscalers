import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import clinicWebsite from '../src/fixtures/demo-website-clinic.json';
import clinicBusiness from '../src/fixtures/demo-business-clinic.json';
import { WebsiteDocument } from '../src/engine/schemas/website-document';
import {
  getWorkspaceRepository,
  LocalMemoryWorkspaceStore,
} from '../src/lib/persistence';
import { LocalMemoryAuthStore } from '../src/lib/auth';

describe('Phase 2: Multi-Tenant Persistence, Revisions & Atomic Credits', () => {
  let store: LocalMemoryWorkspaceStore;
  const userA = '11111111-1111-4111-8111-111111111111';
  const userB = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    store = new LocalMemoryWorkspaceStore();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('Initial 1,000-credit provisioning & rollback safety', () => {
    it('grants exactly 1,000 initial credits once and remains idempotent under duplicate/concurrent calls', async () => {
      const first = await store.provisionInitialCredits(userA);
      expect(first.granted).toBe(true);
      expect(first.account.balance).toBe(1000);

      const second = await store.provisionInitialCredits(userA);
      expect(second.granted).toBe(false);
      expect(second.account.balance).toBe(1000);

      const concurrent = await Promise.all([
        store.provisionInitialCredits(userB),
        store.provisionInitialCredits(userB),
        store.provisionInitialCredits(userB),
        store.provisionInitialCredits(userB),
      ]);
      expect(concurrent.filter((r) => r.granted).length).toBe(1);

      const summaryB = await store.getCreditSummary(userB);
      expect(summaryB.account?.balance).toBe(1000);
      expect(summaryB.transactions).toHaveLength(1);
      expect(summaryB.transactions[0]).toMatchObject({
        operationType: 'initial_grant',
        creditsDelta: 1000,
        status: 'committed',
      });
    });

    it('does not leave orphaned user or auth state if initial provisioning fails', async () => {
      const auth = new LocalMemoryAuthStore();
      const { getSharedLocalMemoryWorkspaceStore } = await import('../src/lib/persistence');
      const sharedStore = getSharedLocalMemoryWorkspaceStore();
      sharedStore.clear();
      const spy = vi
        .spyOn(sharedStore, 'provisionInitialCredits')
        .mockRejectedValueOnce(new Error('Simulated DB constraint failure'));

      await expect(auth.signup('fail@example.com', 'Password123!')).rejects.toThrow(
        'Simulated DB constraint failure'
      );
      spy.mockRestore();

      // Login fails because user creation rolled back cleanly
      expect(() => auth.login('fail@example.com', 'Password123!')).toThrow();
    });
  });

  describe('Atomic credit reserve / commit / refund invariants', () => {
    it('enforces fixed 250/2/0 rules, rejects insufficient balance & overspending races, and blocks double commit/refund', async () => {
      await store.provisionInitialCredits(userA);

      // 6 concurrent AI build reservations (250 each) on 1,000 balance -> strictly 4 succeed, 2 rejected
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, (_, i) =>
          store.reserveCredits({
            userId: userA,
            operationType: 'ai_build',
            idempotencyKey: `build-race-${i}`,
          })
        )
      );

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(4);
      expect(rejected).toHaveLength(2);

      const summaryAfterRace = await store.getCreditSummary(userA);
      expect(summaryAfterRace.account?.balance).toBe(0);

      // Duplicate reservation with same idempotencyKey replays without double debit
      const firstTxId = (fulfilled[0] as PromiseFulfilledResult<any>).value.transaction.id;
      const replay = await store.reserveCredits({
        userId: userA,
        operationType: 'ai_build',
        idempotencyKey: 'build-race-0',
      });
      expect(replay.replayed).toBe(true);
      expect(replay.transaction.id).toBe(firstTxId);
      expect((await store.getCreditSummary(userA)).account?.balance).toBe(0);

      // Reusing same idempotency key for a different operation type throws 409
      await expect(
        store.reserveCredits({
          userId: userA,
          operationType: 'ai_edit',
          idempotencyKey: 'build-race-0',
        })
      ).rejects.toMatchObject({ status: 409 });

      // Refund reservation #1 -> restores 250 credits atomically
      const refund1 = await store.refundCreditReservation({
        userId: userA,
        transactionId: firstTxId,
        idempotencyKey: 'refund-build-0',
      });
      expect(refund1.replayed).toBe(false);
      expect(refund1.refundedCredits).toBe(250);
      expect(refund1.balance).toBe(250);

      // Retrying same refund idempotency key replays without adding more credits
      const refundReplay = await store.refundCreditReservation({
        userId: userA,
        transactionId: firstTxId,
        idempotencyKey: 'refund-build-0',
      });
      expect(refundReplay.replayed).toBe(true);
      expect(refundReplay.balance).toBe(250);

      // Refunding same tx with a new idempotency key fails (cannot double-refund)
      await expect(
        store.refundCreditReservation({
          userId: userA,
          transactionId: firstTxId,
          idempotencyKey: 'refund-build-0-duplicate',
        })
      ).rejects.toMatchObject({ status: 409 });

      // Committing tx #1 after it was rolled back fails
      await expect(
        store.commitCreditReservation({ userId: userA, transactionId: firstTxId })
      ).rejects.toMatchObject({ status: 409 });

      // Commit tx #2, then confirm repeat commit is idempotent & refund of committed tx is rejected
      const secondTxId = (fulfilled[1] as PromiseFulfilledResult<any>).value.transaction.id;
      const commit1 = await store.commitCreditReservation({ userId: userA, transactionId: secondTxId });
      expect(commit1.transaction.status).toBe('committed');
      expect(commit1.balance).toBe(250);

      const commitReplay = await store.commitCreditReservation({ userId: userA, transactionId: secondTxId });
      expect(commitReplay.replayed).toBe(true);
      expect(commitReplay.balance).toBe(250);

      await expect(
        store.refundCreditReservation({
          userId: userA,
          transactionId: secondTxId,
          idempotencyKey: 'refund-already-committed',
        })
      ).rejects.toMatchObject({ status: 409 });

      // Fixed 2-credit AI edit and 0-credit static fallback
      const editRes = await store.reserveCredits({
        userId: userA,
        operationType: 'ai_edit',
        idempotencyKey: 'edit-1',
      });
      expect(editRes.transaction.creditsDelta).toBe(-2);
      expect(editRes.balance).toBe(248);

      const fallbackRes = await store.reserveCredits({
        userId: userA,
        operationType: 'static_fallback',
        idempotencyKey: 'fallback-1',
      });
      expect(fallbackRes.transaction.creditsDelta).toBe(0);
      expect(fallbackRes.balance).toBe(248);
    });
  });

  describe('Multi-tenant isolation, immutable revisions & optimistic concurrency', () => {
    it('isolates User A projects, revisions & credits from User B and preserves revision history', async () => {
      await store.provisionInitialCredits(userA);
      await store.provisionInitialCredits(userB);

      const projA = await store.createProject({
        userId: userA,
        name: 'Brightline Dental',
        businessProfile: clinicBusiness as any,
      });

      const doc1 = structuredClone(clinicWebsite) as unknown as WebsiteDocument;
      doc1.projectId = projA.id;
      const rev1 = await store.createRevision({
        userId: userA,
        projectId: projA.id,
        document: doc1,
        changeSource: 'ai_build',
      });
      expect(rev1.versionNumber).toBe(1);

      const doc2 = structuredClone(doc1);
      doc2.pages[0].title = 'Updated Home Title';
      const rev2 = await store.createRevision({
        userId: userA,
        projectId: projA.id,
        document: doc2,
        changeSource: 'manual_edit',
        expectedActiveRevisionId: rev1.id,
      });
      expect(rev2.versionNumber).toBe(2);

      // Concurrent stale save referencing rev1 fails with 409 Conflict without overwriting rev2
      const staleDoc = structuredClone(doc1);
      staleDoc.pages[0].title = 'Stale Overwrite Attempt';
      await expect(
        store.createRevision({
          userId: userA,
          projectId: projA.id,
          document: staleDoc,
          changeSource: 'manual_edit',
          expectedActiveRevisionId: rev1.id,
        })
      ).rejects.toMatchObject({ status: 409, code: 'REVISION_CONFLICT' });

      // Invalid document (dangerous javascript: URL) is rejected
      const unsafeDoc = structuredClone(doc2);
      unsafeDoc.pages[0].sections[0].props.logoUrl = 'javascript:alert(1)';
      await expect(
        store.createRevision({
          userId: userA,
          projectId: projA.id,
          document: unsafeDoc,
          changeSource: 'manual_edit',
          expectedActiveRevisionId: rev2.id,
        })
      ).rejects.toThrow();

      // Reload & resume returns latest v2 and preserves v1 immutably & publishedRevisionId unchanged
      const detailA = await store.getProjectDetail(userA, projA.id);
      expect(detailA?.project.activeDraftRevisionId).toBe(rev2.id);
      expect(detailA?.project.publishedRevisionId).toBeNull();
      expect(detailA?.activeRevision?.document.pages[0].title).toBe('Updated Home Title');
      expect(detailA?.revisions).toHaveLength(2);
      expect(detailA?.revisions[1].document.pages[0].title).toBe(clinicWebsite.pages[0].title);

      // User B cannot list, load, or append revisions to User A's project or spend/view User A's credits
      expect(await store.listProjects(userB)).toEqual([]);
      expect(await store.getProjectDetail(userB, projA.id)).toBeNull();
      await expect(
        store.createRevision({
          userId: userB,
          projectId: projA.id,
          document: doc2,
          changeSource: 'manual_edit',
        })
      ).rejects.toMatchObject({ status: 404 });

      await expect(
        store.reserveCredits({
          userId: userB,
          projectId: projA.id,
          operationType: 'ai_build',
          idempotencyKey: 'cross-tenant-project',
        })
      ).rejects.toMatchObject({ status: 404 });
    });

    it('fails closed in NODE_ENV=production if Supabase is unavailable instead of falling back to memory', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      await expect(getWorkspaceRepository()).rejects.toMatchObject({
        status: 503,
        code: 'PERSISTENCE_UNAVAILABLE',
      });
    });
  });
});
