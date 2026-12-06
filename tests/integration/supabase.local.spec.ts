import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import clinicWebsite from '../../src/fixtures/demo-website-clinic.json';
import clinicBusiness from '../../src/fixtures/demo-business-clinic.json';

const RUN_LIVE_LOCAL_SUPABASE = process.env.RUN_LOCAL_SUPABASE_TESTS === 'true';

const LOCAL_URL = process.env.LOCAL_SUPABASE_URL || 'http://127.0.0.1:54321';
const LOCAL_ANON_KEY = process.env.LOCAL_SUPABASE_ANON_KEY || '';
const LOCAL_SERVICE_KEY = process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY || '';

describe.skipIf(!RUN_LIVE_LOCAL_SUPABASE)(
  'Phase 2 Live Local Supabase PostgreSQL: RLS, Triggers, Immutability, Credit Atomicity & Rate Limits',
  () => {
    let adminClient: SupabaseClient;
    let anonClient: SupabaseClient;
    let userAClient: SupabaseClient;
    let userBClient: SupabaseClient;

    const runId = crypto.randomBytes(4).toString('hex');
    const emailA = `rls-user-a-${runId}@example.com`;
    const emailB = `rls-user-b-${runId}@example.com`;
    const password = `Pass-${runId}-Strong!9`;

    let userAId = '';
    let userBId = '';
    const rateLimitKeysToClean: string[] = [];

    beforeAll(async () => {
      if (!LOCAL_URL.startsWith('http://127.0.0.1:') && !LOCAL_URL.startsWith('http://localhost:')) {
        throw new Error('Safety stop: supabase.local.spec.ts may ONLY run against local Supabase.');
      }
      if (!LOCAL_ANON_KEY || !LOCAL_SERVICE_KEY) {
        throw new Error('LOCAL_SUPABASE_ANON_KEY and LOCAL_SUPABASE_SERVICE_ROLE_KEY are required.');
      }

      adminClient = createClient(LOCAL_URL, LOCAL_SERVICE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      anonClient = createClient(LOCAL_URL, LOCAL_ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const createdA = await adminClient.auth.admin.createUser({
        email: emailA,
        password,
        email_confirm: true,
      });
      expect(createdA.error).toBeNull();
      userAId = createdA.data.user!.id;

      const createdB = await adminClient.auth.admin.createUser({
        email: emailB,
        password,
        email_confirm: true,
      });
      expect(createdB.error).toBeNull();
      userBId = createdB.data.user!.id;

      userAClient = createClient(LOCAL_URL, LOCAL_ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const signInA = await userAClient.auth.signInWithPassword({ email: emailA, password });
      expect(signInA.error).toBeNull();

      userBClient = createClient(LOCAL_URL, LOCAL_ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const signInB = await userBClient.auth.signInWithPassword({ email: emailB, password });
      expect(signInB.error).toBeNull();
    });

    afterAll(async () => {
      if (adminClient) {
        if (rateLimitKeysToClean.length > 0) {
          await adminClient.from('rate_limit_buckets').delete().in('bucket_key', rateLimitKeysToClean);
        }
        if (userAId) await adminClient.auth.admin.deleteUser(userAId);
        if (userBId) await adminClient.auth.admin.deleteUser(userBId);
      }
    });

    it('provisioned exactly 1,000 initial_grant credits on signup and ignores duplicate trigger/RPC calls', async () => {
      const { data: acctA, error: errA } = await userAClient
        .from('credit_accounts')
        .select('*')
        .eq('user_id', userAId)
        .single();

      expect(errA).toBeNull();
      expect(acctA?.balance).toBe(1000);

      const { data: txA } = await userAClient
        .from('credit_transactions')
        .select('*')
        .eq('user_id', userAId);

      expect(txA).toHaveLength(1);
      expect(txA?.[0]).toMatchObject({
        operation_type: 'initial_grant',
        credits_delta: 1000,
        status: 'committed',
      });

      // Concurrent duplicate calls to provision_initial_credits via service_role stay strictly idempotent
      const dupCalls = await Promise.all([
        adminClient.rpc('provision_initial_credits', { p_user_id: userAId }),
        adminClient.rpc('provision_initial_credits', { p_user_id: userAId }),
        adminClient.rpc('provision_initial_credits', { p_user_id: userAId }),
      ]);
      for (const res of dupCalls) {
        expect(res.error).toBeNull();
        expect(res.data?.[0]?.granted).toBe(false);
        expect(res.data?.[0]?.balance).toBe(1000);
      }
    });

    it('blocks all anon access and privileged RPC execution from anon/authenticated roles', async () => {
      const anonProj = await anonClient.from('projects').select('*');
      expect(anonProj.error).not.toBeNull();

      const anonCredits = await anonClient.from('credit_accounts').select('*');
      expect(anonCredits.error).not.toBeNull();

      const anonRate = await anonClient.from('rate_limit_buckets').select('*');
      expect(anonRate.error).not.toBeNull();

      // Authenticated user MUST NOT be able to invoke privileged credit or rate-limit RPCs or mutate balances
      const rpcProvision = await userAClient.rpc('provision_initial_credits', { p_user_id: userAId });
      expect(rpcProvision.error).not.toBeNull();

      const rpcReserve = await userAClient.rpc('reserve_credits', {
        p_user_id: userAId,
        p_project_id: null,
        p_operation_type: 'ai_build',
        p_idempotency_key: 'client-hack-1',
      });
      expect(rpcReserve.error).not.toBeNull();

      const rpcRate = await userAClient.rpc('consume_rate_limit', {
        p_bucket_key: 'client-hack',
        p_limit: 5,
        p_window_seconds: 60,
      });
      expect(rpcRate.error).not.toBeNull();

      const directBalanceUpdate = await userAClient
        .from('credit_accounts')
        .update({ balance: 999999 })
        .eq('user_id', userAId);
      expect(directBalanceUpdate.error).not.toBeNull();

      const directTxInsert = await userAClient.from('credit_transactions').insert({
        user_id: userAId,
        idempotency_key: 'forged-grant',
        operation_type: 'initial_grant',
        credits_delta: 5000,
        status: 'committed',
      });
      expect(directTxInsert.error).not.toBeNull();
    });

    it('enforces strict two-user RLS isolation, immutable revisions, and ownership protection', async () => {
      // User A creates a project
      const { data: projA, error: createErr } = await userAClient
        .from('projects')
        .insert({
          user_id: userAId,
          name: 'User A Clinic',
          slug: `user-a-clinic-${runId}`,
          business_profile_json: clinicBusiness,
        })
        .select('*')
        .single();

      expect(createErr).toBeNull();
      expect(projA).toBeTruthy();

      // User A appends revision v1 and v2 atomically via RPC
      const doc1 = { ...clinicWebsite, projectId: projA.id };
      const { data: rev1, error: rev1Err } = await userAClient.rpc('create_website_revision', {
        p_project_id: projA.id,
        p_document_json: doc1,
        p_change_source: 'ai_build',
      });
      expect(rev1Err).toBeNull();
      expect(rev1.version_number).toBe(1);

      const doc2 = { ...doc1, pages: [{ ...doc1.pages[0], title: 'Draft v2' }, ...doc1.pages.slice(1)] };
      const { data: rev2, error: rev2Err } = await userAClient.rpc('create_website_revision', {
        p_project_id: projA.id,
        p_document_json: doc2,
        p_change_source: 'manual_edit',
        p_expected_active_revision_id: rev1.id,
      });
      expect(rev2Err).toBeNull();
      expect(rev2.version_number).toBe(2);

      // Concurrent stale save referencing rev1 fails with 40001 conflict
      const staleSave = await userAClient.rpc('create_website_revision', {
        p_project_id: projA.id,
        p_document_json: doc1,
        p_change_source: 'manual_edit',
        p_expected_active_revision_id: rev1.id,
      });
      expect(staleSave.error).not.toBeNull();
      expect(staleSave.error?.code).toBe('40001');

      // Direct UPDATE/INSERT on website_revisions is blocked for User A (and even service_role UPDATE fails trigger!)
      const userUpdateRev = await userAClient
        .from('website_revisions')
        .update({ change_source: 'restore' })
        .eq('id', rev1.id);
      expect(userUpdateRev.error).not.toBeNull();

      const adminUpdateRev = await adminClient
        .from('website_revisions')
        .update({ change_source: 'restore' })
        .eq('id', rev1.id);
      expect(adminUpdateRev.error).not.toBeNull();

      // User A cannot transfer ownership or overwrite published_revision_id via projects UPDATE
      const ownerTransfer = await userAClient
        .from('projects')
        .update({ user_id: userBId })
        .eq('id', projA.id);
      expect(ownerTransfer.error).not.toBeNull();

      const pubPointerTamper = await userAClient
        .from('projects')
        .update({ published_revision_id: rev2.id, status: 'published' })
        .eq('id', projA.id);
      expect(pubPointerTamper.error).not.toBeNull();

      // User B cross-tenant isolation checks
      const userBProjects = await userBClient.from('projects').select('*').eq('id', projA.id);
      expect(userBProjects.error).toBeNull();
      expect(userBProjects.data).toEqual([]);

      const userBRevisions = await userBClient
        .from('website_revisions')
        .select('*')
        .eq('project_id', projA.id);
      expect(userBRevisions.error).toBeNull();
      expect(userBRevisions.data).toEqual([]);

      const userBAddRevToA = await userBClient.rpc('create_website_revision', {
        p_project_id: projA.id,
        p_document_json: doc1,
        p_change_source: 'manual_edit',
      });
      expect(userBAddRevToA.error).not.toBeNull();

      const userBCredits = await userBClient.from('credit_accounts').select('*');
      expect(userBCredits.data).toHaveLength(1);
      expect(userBCredits.data?.[0]?.user_id).toBe(userBId);

      // User B cannot delete User A's project
      const userBDelete = await userBClient.from('projects').delete().eq('id', projA.id).select('*');
      expect(userBDelete.data).toEqual([]);

      // User A CAN delete own project even with active_draft_revision_id pointing to v2 (tests deferrable FK!)
      const userADelete = await userAClient.from('projects').delete().eq('id', projA.id).select('*');
      expect(userADelete.error).toBeNull();
      expect(userADelete.data).toHaveLength(1);
    });

    it('enforces atomic Postgres credit reservations, refunds, and rate-limit concurrency under parallel requests', async () => {
      // 6 parallel 250-credit reservations on User B's 1,000 balance -> strictly 4 succeed, 2 fail
      const reserveAttempts = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          adminClient.rpc('reserve_credits', {
            p_user_id: userBId,
            p_project_id: null,
            p_operation_type: 'ai_build',
            p_idempotency_key: `live-race-${runId}-${i}`,
          })
        )
      );

      const succeeded = reserveAttempts.filter((r) => !r.error);
      const failed = reserveAttempts.filter((r) => Boolean(r.error));
      expect(succeeded).toHaveLength(4);
      expect(failed).toHaveLength(2);

      const { data: balZero } = await adminClient
        .from('credit_accounts')
        .select('balance')
        .eq('user_id', userBId)
        .single();
      expect(balZero?.balance).toBe(0);

      // Idempotent replay
      const tx0 = succeeded[0].data![0].transaction_id as string;
      const replay = await adminClient.rpc('reserve_credits', {
        p_user_id: userBId,
        p_project_id: null,
        p_operation_type: 'ai_build',
        p_idempotency_key: `live-race-${runId}-0`,
      });
      expect(replay.error).toBeNull();
      expect(replay.data?.[0]?.replayed).toBe(true);
      expect(replay.data?.[0]?.transaction_id).toBe(tx0);

      // Refund tx0 -> restores +250, double-refund rejected
      const refundOk = await adminClient.rpc('refund_credit_reservation', {
        p_transaction_id: tx0,
        p_user_id: userBId,
        p_idempotency_key: `live-refund-${runId}-0`,
      });
      expect(refundOk.error).toBeNull();
      expect(refundOk.data?.[0]?.balance).toBe(250);

      const refundDup = await adminClient.rpc('refund_credit_reservation', {
        p_transaction_id: tx0,
        p_user_id: userBId,
        p_idempotency_key: `live-refund-${runId}-0-different-key`,
      });
      expect(refundDup.error).not.toBeNull();

      // Commit tx1, verify double commit idempotent & refunding committed tx rejected
      const tx1 = succeeded[1].data![0].transaction_id as string;
      const commitOk = await adminClient.rpc('commit_credit_reservation', {
        p_transaction_id: tx1,
        p_user_id: userBId,
      });
      expect(commitOk.error).toBeNull();
      expect(commitOk.data?.[0]?.status).toBe('committed');

      const commitReplay = await adminClient.rpc('commit_credit_reservation', {
        p_transaction_id: tx1,
        p_user_id: userBId,
      });
      expect(commitReplay.error).toBeNull();
      expect(commitReplay.data?.[0]?.replayed).toBe(true);

      const refundCommitted = await adminClient.rpc('refund_credit_reservation', {
        p_transaction_id: tx1,
        p_user_id: userBId,
        p_idempotency_key: `live-refund-committed-${runId}`,
      });
      expect(refundCommitted.error).not.toBeNull();

      // Atomic Postgres rate limiting under 10 concurrent calls with limit=5
      const rlKey = `ai_build:live-test:${runId}`;
      rateLimitKeysToClean.push(rlKey);

      const rlResults = await Promise.all(
        Array.from({ length: 10 }, () =>
          adminClient.rpc('consume_rate_limit', {
            p_bucket_key: rlKey,
            p_limit: 5,
            p_window_seconds: 3600,
          })
        )
      );
      const allowed = rlResults.filter((r) => !r.error && r.data?.[0]?.allowed === true);
      const denied = rlResults.filter((r) => !r.error && r.data?.[0]?.allowed === false);
      expect(allowed).toHaveLength(5);
      expect(denied).toHaveLength(5);
    });
  }
);
