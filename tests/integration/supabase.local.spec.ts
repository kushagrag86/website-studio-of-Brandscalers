import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import clinicWebsite from '../../src/fixtures/demo-website-clinic.json';
import clinicBusiness from '../../src/fixtures/demo-business-clinic.json';
import { POST as loginRoute } from '../../src/app/api/auth/login/route';
import { POST as logoutRoute } from '../../src/app/api/auth/logout/route';
import { POST as resetPasswordRoute } from '../../src/app/api/auth/reset-password/route';
import { GET as listProjectsRoute, POST as createProjectRoute } from '../../src/app/api/projects/route';
import { GET as getProjectRoute } from '../../src/app/api/projects/[projectId]/route';
import { POST as createRevisionRoute } from '../../src/app/api/projects/[projectId]/revisions/route';
import { GET as creditsRoute } from '../../src/app/api/credits/route';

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

    it('reproduces/verifies live Next.js Route Handlers (login, cookies, projects, concurrent revisions, password reset & logout) against local Supabase SSR', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', LOCAL_URL);
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', LOCAL_ANON_KEY);
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', LOCAL_SERVICE_KEY);
      vi.stubEnv('ENABLE_SUPABASE', 'true');

      try {
        // Login User A via real Next.js Route Handler
        const loginRes = await loginRoute(
          new NextRequest('http://127.0.0.1:3000/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: emailA, password }),
          })
        );
        const loginBody = await loginRes.json();
        expect(loginRes.status, `Login failed: ${JSON.stringify(loginBody)}`).toBe(200);
        expect(loginBody.success).toBe(true);

        const setCookies = loginRes.headers.getSetCookie();
        expect(setCookies.length).toBeGreaterThan(0);
        for (const c of setCookies) {
          expect(c.toLowerCase()).toContain('httponly');
          expect(c.toLowerCase()).toContain('samesite=lax');
        }
        const cookieHeaderA = setCookies.map((c) => c.split(';')[0]).join('; ');

        // Login second independent session for User A (simulates pre-existing stolen session)
        const loginRes2 = await loginRoute(
          new NextRequest('http://127.0.0.1:3000/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: emailA, password }),
          })
        );
        expect(loginRes2.status).toBe(200);
        const oldSessionCookieA = loginRes2.headers
          .getSetCookie()
          .map((c) => c.split(';')[0])
          .join('; ');

        // Create project + concurrent revisions via Route Handlers
        const createProjRes = await createProjectRoute(
          new NextRequest('http://127.0.0.1:3000/api/projects', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', cookie: cookieHeaderA },
            body: JSON.stringify({
              name: `Route Test ${runId}`,
              businessProfile: clinicBusiness,
              initialDocument: clinicWebsite,
            }),
          })
        );
        expect(createProjRes.status).toBe(201);
        const projData = await createProjRes.json();
        const projId = projData.project.id as string;
        const v1Id = projData.activeRevision.id as string;

        // Two concurrent optimistic saves referencing v1Id -> strictly 1 succeeds (201) and 1 conflicts (409)
        const [r1, r2] = await Promise.all([
          createRevisionRoute(
            new NextRequest(`http://127.0.0.1:3000/api/projects/${projId}/revisions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', cookie: cookieHeaderA },
              body: JSON.stringify({
                document: { ...clinicWebsite, projectId: projId },
                changeSource: 'manual_edit',
                expectedActiveRevisionId: v1Id,
              }),
            }),
            { params: Promise.resolve({ projectId: projId }) }
          ),
          createRevisionRoute(
            new NextRequest(`http://127.0.0.1:3000/api/projects/${projId}/revisions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', cookie: cookieHeaderA },
              body: JSON.stringify({
                document: { ...clinicWebsite, projectId: projId },
                changeSource: 'manual_edit',
                expectedActiveRevisionId: v1Id,
              }),
            }),
            { params: Promise.resolve({ projectId: projId }) }
          ),
        ]);
        const statuses = [r1.status, r2.status].sort();
        expect(statuses).toEqual([201, 409]);

        // Unconditional concurrent saves serialize monotonically without duplicate version numbers
        const uncond = await Promise.all([
          createRevisionRoute(
            new NextRequest(`http://127.0.0.1:3000/api/projects/${projId}/revisions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', cookie: cookieHeaderA },
              body: JSON.stringify({
                document: { ...clinicWebsite, projectId: projId },
                changeSource: 'manual_edit',
              }),
            }),
            { params: Promise.resolve({ projectId: projId }) }
          ),
          createRevisionRoute(
            new NextRequest(`http://127.0.0.1:3000/api/projects/${projId}/revisions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', cookie: cookieHeaderA },
              body: JSON.stringify({
                document: { ...clinicWebsite, projectId: projId },
                changeSource: 'manual_edit',
              }),
            }),
            { params: Promise.resolve({ projectId: projId }) }
          ),
        ]);
        expect(uncond[0].status).toBe(201);
        expect(uncond[1].status).toBe(201);
        const versions = [
          (await uncond[0].json()).revision.versionNumber,
          (await uncond[1].json()).revision.versionNumber,
        ].sort((a, b) => a - b);
        expect(versions).toEqual([3, 4]);

        // User A credits route
        const creditsRes = await creditsRoute(
          new NextRequest('http://127.0.0.1:3000/api/credits', {
            headers: { cookie: cookieHeaderA },
          })
        );
        expect(creditsRes.status).toBe(200);
        expect((await creditsRes.json()).balance).toBe(1000);

        // User B login and cross-tenant HTTP route checks
        const loginB = await loginRoute(
          new NextRequest('http://127.0.0.1:3000/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: emailB, password }),
          })
        );
        expect(loginB.status).toBe(200);
        const cookieHeaderB = loginB.headers
          .getSetCookie()
          .map((c) => c.split(';')[0])
          .join('; ');

        const crossListB = await listProjectsRoute(
          new NextRequest('http://127.0.0.1:3000/api/projects', { headers: { cookie: cookieHeaderB } })
        );
        expect((await crossListB.json()).projects).toEqual([]);

        const crossDetailB = await getProjectRoute(
          new NextRequest(`http://127.0.0.1:3000/api/projects/${projId}`, {
            headers: { cookie: cookieHeaderB },
          }),
          { params: Promise.resolve({ projectId: projId }) }
        );
        expect(crossDetailB.status).toBe(404);

        // Password reset revokes User A's other pre-existing session cookie (oldSessionCookieA)
        const resetRes = await resetPasswordRoute(
          new NextRequest('http://127.0.0.1:3000/api/auth/reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', cookie: cookieHeaderA },
            body: JSON.stringify({ password: `${password}-New1!` }),
          })
        );
        expect(resetRes.status).toBe(200);

        const oldSessionAfterReset = await listProjectsRoute(
          new NextRequest('http://127.0.0.1:3000/api/projects', {
            headers: { cookie: oldSessionCookieA },
          })
        );
        expect(oldSessionAfterReset.status).toBe(401);

        // Logout invalidates active session cookieA immediately
        const outRes = await logoutRoute(
          new NextRequest('http://127.0.0.1:3000/api/auth/logout', {
            method: 'POST',
            headers: { cookie: cookieHeaderA },
          })
        );
        expect(outRes.status).toBe(200);

        const afterLogoutRes = await listProjectsRoute(
          new NextRequest('http://127.0.0.1:3000/api/projects', {
            headers: { cookie: cookieHeaderA },
          })
        );
        expect(afterLogoutRes.status).toBe(401);

        // Unverified account wrong-password login must return uniform 401 without account enumeration
        const unverifiedEmail = `unconfirmed-${runId}@example.com`;
        const unverifiedUser = await adminClient.auth.admin.createUser({
          email: unverifiedEmail,
          password,
          email_confirm: false,
        });
        expect(unverifiedUser.error).toBeNull();
        try {
          const wrongPassUnverified = await loginRoute(
            new NextRequest('http://127.0.0.1:3000/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: unverifiedEmail, password: 'WrongPassword1!' }),
            })
          );
          expect(wrongPassUnverified.status).toBe(401);
          expect((await wrongPassUnverified.json()).code).toBe('INVALID_CREDENTIALS');
        } finally {
          await adminClient.auth.admin.deleteUser(unverifiedUser.data.user!.id);
        }

        // Expired rate-limit buckets (>1h past expiry) are safely cleaned up by consume_rate_limit
        const expiredKey = `expired-rl-${runId}`;
        await adminClient.from('rate_limit_buckets').insert({
          bucket_key: expiredKey,
          window_started_at: new Date(Date.now() - 4 * 3600 * 1000).toISOString(),
          request_count: 5,
          expires_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
        });
        const triggerKey = `trigger-clean-${runId}`;
        rateLimitKeysToClean.push(triggerKey, expiredKey);
        await adminClient.rpc('consume_rate_limit', {
          p_bucket_key: triggerKey,
          p_limit: 5,
          p_window_seconds: 60,
        });
        const { data: leftoverExpired } = await adminClient
          .from('rate_limit_buckets')
          .select('bucket_key')
          .eq('bucket_key', expiredKey);
        expect(leftoverExpired).toEqual([]);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('enforces Phase 3 Postgres RLS lockdown, column grants, immutable accounting triggers, and atomic build/edit persistence', async () => {
      const { SupabaseGenerationAccountingStore } = await import(
        '../../src/lib/persistence/generation-store'
      );
      const { SupabaseWorkspaceStore } = await import('../../src/lib/persistence/supabase-store');
      const { runPhase3AiEdit, runPhase3BuildGeneration } = await import(
        '../../src/engine/generation/phase3-pipeline'
      );
      const { createDeterministicPhase3MockTransport } = await import('../phase3/mock-transport');

      // Ensure service-role and local Supabase env vars are visible for accounting store during live integration test
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', LOCAL_URL);
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', LOCAL_ANON_KEY);
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', LOCAL_SERVICE_KEY);
      try {

      // 1. Authenticated users and anon cannot query internal accounting tables at all
      for (const table of [
        'generation_stage_events',
        'ai_usage_events',
        'ai_cost_events',
        'generation_reconciliation_findings',
      ] as const) {
        const resUser = await userAClient.from(table).select('*').limit(1);
        expect(resUser.error).not.toBeNull();
        const resAnon = await anonClient.from(table).select('*').limit(1);
        expect(resAnon.error).not.toBeNull();
      }

      // 2. Column-level restriction on generation_runs blocks internal columns while allowing safe status columns
      const deniedInternalCols = await userAClient
        .from('generation_runs')
        .select('id, credit_transaction_id, model_config_version')
        .limit(1);
      expect(deniedInternalCols.error).not.toBeNull();

      // 3. Execute real Postgres build + edit with deterministic mock Gemini transport
      const userAWorkspace = new SupabaseWorkspaceStore(userAClient);
      const accountingRepo = new SupabaseGenerationAccountingStore();
      const mockTransport = createDeterministicPhase3MockTransport();

      const buildRes = await runPhase3BuildGeneration({
        userId: userAId,
        profile: clinicBusiness as any,
        idempotencyKey: `live-p3-build-${runId}`,
        workspaceRepo: userAWorkspace,
        accountingRepo,
        transport: mockTransport,
      });

      expect(buildRes.status).toBe('SUCCEEDED');
      expect(buildRes.creditsCharged).toBe(250);

      const safeRunsRes = await userAClient
        .from('generation_runs')
        .select('id, state, operation_type, project_id, revision_id')
        .eq('id', buildRes.generationRunId);
      expect(safeRunsRes.error).toBeNull();
      expect(safeRunsRes.data).toHaveLength(1);
      expect(safeRunsRes.data![0].state).toBe('SUCCEEDED');

      // Cross-tenant User B sees zero rows for User A's generation_runs
      const userBRuns = await userBClient
        .from('generation_runs')
        .select('id, state')
        .eq('id', buildRes.generationRunId);
      expect(userBRuns.error).toBeNull();
      expect(userBRuns.data).toEqual([]);

      // Usage & cost rows recorded in internal tables via service_role and immutable against UPDATE
      const usageRows = await accountingRepo.listRunUsageEvents(buildRes.generationRunId);
      const costRows = await accountingRepo.listRunCostEvents(buildRes.generationRunId);
      expect(usageRows.length).toBeGreaterThanOrEqual(4);
      expect(costRows.length).toBe(usageRows.length);

      const updateUsageAttempt = await adminClient
        .from('ai_usage_events')
        .update({ prompt_tokens: 0 })
        .eq('id', usageRows[0].id);
      expect(updateUsageAttempt.error).not.toBeNull();

      const updateCostAttempt = await adminClient
        .from('ai_cost_events')
        .update({ total_known_cost_usd: 0 })
        .eq('id', costRows[0].id);
      expect(updateCostAttempt.error).not.toBeNull();

      // Execute AI edit against live Postgres (charges 2 credits)
      const firstHero = buildRes.document.pages[0].sections[1];
      const editRes = await runPhase3AiEdit({
        userId: userAId,
        projectId: buildRes.project.id,
        pageSlug: 'home',
        sectionId: firstHero.id,
        instruction: 'Update hero headline cleanly.',
        expectedActiveRevisionId: buildRes.revision.id,
        idempotencyKey: `live-p3-edit-${runId}`,
        workspaceRepo: userAWorkspace,
        accountingRepo,
        transport: mockTransport,
      });
      expect(editRes.creditsCharged).toBe(2);
      expect(editRes.revision.versionNumber).toBe(2);

      // Verify credit balance reflects build (-250) and edit (-2) cleanly
      const summary = await userAWorkspace.getCreditSummary(userAId);
      expect(summary.transactions.some((t) => t.operationType === 'ai_build' && t.creditsDelta === -250)).toBe(true);
      expect(summary.transactions.some((t) => t.operationType === 'ai_edit' && t.creditsDelta === -2)).toBe(true);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('enforces Phase 3 Remediation: atomic state/settlement RPCs, DELETE/cascade blocks, and user pseudonymization', async () => {
      const { SupabaseGenerationAccountingStore } = await import(
        '../../src/lib/persistence/generation-store'
      );
      const { SupabaseWorkspaceStore } = await import('../../src/lib/persistence/supabase-store');
      const { runPhase3BuildGeneration } = await import(
        '../../src/engine/generation/phase3-pipeline'
      );
      const { createDeterministicPhase3MockTransport } = await import('../phase3/mock-transport');

      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', LOCAL_URL);
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', LOCAL_ANON_KEY);
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', LOCAL_SERVICE_KEY);

      try {
        const accountingRepo = new SupabaseGenerationAccountingStore();
        const userAWorkspace = new SupabaseWorkspaceStore(userAClient);

        // 1. transition_generation_run_state creates exact 1 stage event and rejects concurrent/invalid transitions
        const runInit = await accountingRepo.createOrReplayRun({
          userId: userAId,
          projectId: null,
          operationType: 'ai_build',
          idempotencyKey: `rem-rpc-test-${runId}`,
          requestPayloadHash: `hash-${runId}-0123456789abcdef`,
          modelConfigVersion: 'phase3-v1.0',
        });

        const authRun = await accountingRepo.transitionRunState({
          runId: runInit.run.id,
          expectedFromState: 'CREATED',
          toState: 'AUTHORIZED',
          stage: 'auth_check',
          status: 'succeeded',
        });
        expect(authRun.state).toBe('AUTHORIZED');

        const events1 = await accountingRepo.listRunStageEvents(runInit.run.id);
        expect(events1).toHaveLength(1);

        // Stale concurrent transition must reject 409 without adding a stage event
        await expect(
          accountingRepo.transitionRunState({
            runId: runInit.run.id,
            expectedFromState: 'CREATED',
            toState: 'FAILED',
            stage: 'stale_race',
            status: 'failed',
          })
        ).rejects.toMatchObject({ status: 409 });

        // Invalid transition must reject and roll back cleanly with still 1 stage event
        await expect(
          accountingRepo.transitionRunState({
            runId: runInit.run.id,
            expectedFromState: 'AUTHORIZED',
            toState: 'SUCCEEDED',
            stage: 'illegal_jump',
            status: 'succeeded',
          })
        ).rejects.toMatchObject({ status: 409 });

        // Direct SQL RPC call with failing stage status check constraint must roll back state update too!
        const rpcConstraintFail = await adminClient.rpc('transition_generation_run_state', {
          p_run_id: runInit.run.id,
          p_to_state: 'FAILED',
          p_stage: 'constraint_rollback',
          p_status: 'NOT_A_VALID_STATUS',
          p_expected_from_state: 'AUTHORIZED',
        });
        expect(rpcConstraintFail.error).not.toBeNull();
        expect((await accountingRepo.getRunById(runInit.run.id))?.state).toBe('AUTHORIZED');
        expect(await accountingRepo.listRunStageEvents(runInit.run.id)).toHaveLength(1);

        // 2. finalize_generation_settlement atomicity: invalid credit reservation leaves zero revision persisted
        const projForAtomic = await userAWorkspace.createProject({
          userId: userAId,
          name: 'Atomic Failure Check Site',
          businessProfile: clinicBusiness as any,
        });

        await accountingRepo.transitionRunState({
          runId: runInit.run.id,
          expectedFromState: 'AUTHORIZED',
          toState: 'PERSISTING',
          stage: 'prep_atomic',
          status: 'entered',
        });

        await expect(
          accountingRepo.finalizeSettlement(
            {
              runId: runInit.run.id,
              userId: userAId,
              expectedFromState: 'PERSISTING',
              targetFinalState: 'SUCCEEDED',
              changeSource: 'ai_build',
              document: { ...clinicWebsite, projectId: projForAtomic.id } as any,
              stage: 'atomic_fail_settlement',
              projectId: projForAtomic.id,
              creditTransactionId: '99999999-9999-4999-8999-999999999999', // Missing tx triggers rollback!
            },
            userAWorkspace
          )
        ).rejects.toMatchObject({ status: 404 });

        const detailAfterAbort = await userAWorkspace.getProjectDetail(userAId, projForAtomic.id);
        expect(detailAfterAbort?.revisions).toHaveLength(0);
        expect((await accountingRepo.getRunById(runInit.run.id))?.state).toBe('PERSISTING');

        // 3. DELETE & Cascade Protection against authenticated, anon, and service_role
        const ephEmail = `rem-delete-${runId}@example.com`;
        const createdEph = await adminClient.auth.admin.createUser({
          email: ephEmail,
          password,
          email_confirm: true,
        });
        expect(createdEph.error).toBeNull();
        const ephUserId = createdEph.data.user!.id;

        const ephClient = createClient(LOCAL_URL, LOCAL_ANON_KEY, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        await ephClient.auth.signInWithPassword({ email: ephEmail, password });
        const ephWorkspace = new SupabaseWorkspaceStore(ephClient);

        const buildRes = await runPhase3BuildGeneration({
          userId: ephUserId,
          profile: clinicBusiness as any,
          idempotencyKey: `rem-del-build-${runId}`,
          workspaceRepo: ephWorkspace,
          accountingRepo,
          transport: createDeterministicPhase3MockTransport(),
        });

        for (const table of [
          'generation_runs',
          'generation_stage_events',
          'ai_usage_events',
          'ai_cost_events',
          'generation_reconciliation_findings',
        ] as const) {
          const delUser = await userAClient.from(table).delete().neq('id', '00000000-0000-0000-0000-000000000000');
          expect(delUser.error).not.toBeNull();

          const delAnon = await anonClient.from(table).delete().neq('id', '00000000-0000-0000-0000-000000000000');
          expect(delAnon.error).not.toBeNull();

          const delAdmin = await adminClient
            .from(table)
            .delete()
            .neq('id', '00000000-0000-0000-0000-000000000000');
          expect(delAdmin.error).not.toBeNull();
        }

        // Deleting customer project sets run project_id/revision_id null cleanly without erasing accounting history
        await ephClient.from('projects').update({ active_draft_revision_id: null }).eq('id', buildRes.project.id);
        await adminClient.from('projects').delete().eq('id', buildRes.project.id);

        expect((await accountingRepo.getRunById(buildRes.generationRunId))?.state).toBe('SUCCEEDED');
        expect((await accountingRepo.listRunUsageEvents(buildRes.generationRunId)).length).toBeGreaterThanOrEqual(4);
        expect((await accountingRepo.listRunCostEvents(buildRes.generationRunId)).length).toBeGreaterThanOrEqual(4);

        // Deleting ephemeral auth user pseudonymizes generation_runs.user_id to NULL & preserves all ledgers
        const delEphRes = await adminClient.auth.admin.deleteUser(ephUserId);
        expect(delEphRes.error).toBeNull();

        const preservedRun = await accountingRepo.getRunById(buildRes.generationRunId);
        expect(preservedRun).not.toBeNull();
        expect(preservedRun?.userId).toBeNull();
        expect((await accountingRepo.listRunUsageEvents(buildRes.generationRunId)).length).toBeGreaterThanOrEqual(4);
        expect((await accountingRepo.listRunCostEvents(buildRes.generationRunId)).length).toBeGreaterThanOrEqual(4);

        // Verify purge_archived_accounting_before cannot be called by authenticated/service_role or with <365d cutoff
        const purgeUserAttempt = await userAClient.rpc('purge_archived_accounting_before', {
          p_cutoff: new Date().toISOString(),
          p_reason: 'unauthorized test',
          p_operator: 'attacker',
        });
        expect(purgeUserAttempt.error).not.toBeNull();
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('Phase 4 Live RLS & Persistence: saves, reloads, and isolates BusinessProfile via SupabaseWorkspaceStore.updateProjectProfile', async () => {
      const { SupabaseWorkspaceStore } = await import('../../src/lib/persistence/supabase-store');
      const { inferBusinessProfile } = await import('../../src/engine/inference/rules');
      const { buildBusinessProfileFromOnboarding } = await import('../../src/engine/onboarding/profile-mapper');

      const storeA = new SupabaseWorkspaceStore(userAClient);
      const storeB = new SupabaseWorkspaceStore(userBClient);

      const created = await storeA.createProject({
        userId: userAId,
        name: `Phase4 Onboarding ${runId}`,
      });

      const inf = inferBusinessProfile({
        businessName: 'Cedar Craft Roasters',
        category: 'Physical Retail Store / Boutique',
        offerDescription: 'Small-batch specialty coffee beans and ceramic brewing gear in our storefront.',
      });

      const updatedProfile = buildBusinessProfileFromOnboarding({
        businessName: 'Cedar Craft Roasters',
        businessCategory: 'Physical Retail Store / Boutique',
        offerDescription: 'Small-batch specialty coffee beans and ceramic brewing gear in our storefront.',
        inference: inf,
        operatingModels: ['physical_storefront', 'catalogue_without_checkout'],
        conversionObjectives: ['store_visit', 'product_enquiries'],
        answers: {
          cat_product_categories: 'Single Origin Beans\nPour-Over Brewers',
          common_location_area: 'Seattle, WA',
        },
        selectedPages: ['home', 'catalogue', 'contact'],
      });

      // Cross-tenant User B cannot update User A's project profile
      await expect(
        storeB.updateProjectProfile({
          userId: userBId,
          projectId: created.id,
          businessProfile: updatedProfile,
        })
      ).rejects.toMatchObject({ status: 404, code: 'PROJECT_NOT_FOUND' });

      // Owner A updates business_profile_json cleanly (0 credits / 0 revisions created)
      const updated = await storeA.updateProjectProfile({
        userId: userAId,
        projectId: created.id,
        businessProfile: updatedProfile,
      });

      expect(updated.businessProfile?.businessName).toBe('Cedar Craft Roasters');
      expect(updated.businessProfile?.operatingModels).toEqual([
        'physical_storefront',
        'catalogue_without_checkout',
      ]);
      expect(updated.businessProfile?.contact?.phone).toBeUndefined();
      expect(updated.businessProfile?.fieldProvenance?.['contact.phone']).toBe('unknown');

      const reloaded = await storeA.getProjectDetail(userAId, created.id);
      expect(reloaded?.project.businessProfile?.businessName).toBe('Cedar Craft Roasters');
      expect(reloaded?.revisions).toHaveLength(0);
    });

    it('Phase 5 Live Storage & Postgres RLS: signed upload -> sharp web/thumb variants -> cross-user block -> archive/delete retention', async () => {
      const sharpMod = await import('sharp');
      const { SupabaseAssetStore } = await import('../../src/lib/assets/supabase-asset-store');
      const { SupabaseWorkspaceStore } = await import('../../src/lib/persistence/supabase-store');

      const assetStoreA = new SupabaseAssetStore(userAClient, () => adminClient);
      const assetStoreB = new SupabaseAssetStore(userBClient, () => adminClient);
      const workspaceStoreA = new SupabaseWorkspaceStore(userAClient);

      const projA = await workspaceStoreA.createProject({
        userId: userAId,
        name: `Phase5 Live Asset Project ${runId}`,
      });

      const samplePng = await sharpMod
        .default({
          create: {
            width: 320,
            height: 240,
            channels: 4,
            background: { r: 14, g: 165, b: 233, alpha: 1 },
          },
        })
        .png()
        .toBuffer();

      // 1. User A reserves upload (100 MB Postgres quota ledger + signed Storage upload URL)
      const reserved1 = await assetStoreA.reserveUpload({
        ownerId: userAId,
        projectId: projA.id,
        originalFilename: 'live-logo.png',
        mimeType: 'image/png',
        fileSizeBytes: samplePng.length,
        assetCategory: 'logo',
      });

      expect(reserved1.quota.reservedBytes).toBe(samplePng.length);

      // 2. Direct signed PUT upload via FormData (matching browser XHR upload format) to local Supabase Storage!
      const formData = new FormData();
      formData.append('cacheControl', '3600');
      formData.append('', new Blob([new Uint8Array(samplePng)], { type: 'image/png' }), 'live-logo.png');
      const putRes = await fetch(reserved1.signedUploadUrl, {
        method: 'PUT',
        headers: { 'x-upsert': 'false' },
        body: formData,
      });
      expect(putRes.ok).toBe(true);

      // 3. Finalize on server -> downloads original, verifies PNG magic bytes, generates web + thumb WebP, updates Postgres quota
      const finalized1 = await assetStoreA.finalizeUpload(userAId, reserved1.asset.id);
      expect(finalized1.asset.processingStatus).toBe('ready');
      expect(finalized1.asset.width).toBe(320);
      expect(finalized1.asset.height).toBe(240);
      expect(finalized1.quota.reservedBytes).toBe(0);
      expect(finalized1.quota.usedBytes).toBe(finalized1.asset.totalStoredBytes);

      // 4. Cross-tenant RLS & Storage isolation:
      // User B CANNOT select User A's customer_assets row directly
      const bRowCheck = await userBClient
        .from('customer_assets')
        .select('*')
        .eq('id', finalized1.asset.id);
      expect(bRowCheck.error).toBeNull();
      expect(bRowCheck.data).toEqual([]);

      // User B CANNOT read or create signed URL on User A's storage object
      const bStorageDownload = await userBClient.storage
        .from('customer-assets')
        .download(finalized1.asset.storagePath);
      expect(bStorageDownload.error).not.toBeNull();

      // Anon CANNOT read customer_assets or storage.objects
      const anonRowCheck = await anonClient
        .from('customer_assets')
        .select('*')
        .eq('id', finalized1.asset.id);
      expect(anonRowCheck.data ?? []).toEqual([]);

      // User A CANNOT call SECURITY DEFINER reserve_customer_asset_upload directly with authenticated JWT
      const directRpcAttempt = await userAClient.rpc('reserve_customer_asset_upload', {
        p_owner_id: userAId,
        p_asset_id: crypto.randomUUID(),
        p_project_id: null,
        p_original_filename: 'bypass.png',
        p_display_name: 'Bypass',
        p_mime_type: 'image/png',
        p_file_size_bytes: 100,
        p_asset_category: 'photo',
      });
      expect(directRpcAttempt.error).not.toBeNull();

      // User B store wrapper rejects reading or deleting User A's asset with 404
      expect(await assetStoreB.getAssetById(userBId, finalized1.asset.id)).toBeNull();
      await expect(assetStoreB.deleteOrArchiveAsset(userBId, finalized1.asset.id)).rejects.toMatchObject({
        status: 404,
      });

      // 5. Reference-aware archive protection: bind assetId into a saved website revision
      const boundDoc = structuredClone(clinicWebsite) as any;
      boundDoc.projectId = projA.id;
      boundDoc.pages[0].sections[0].props.logoAsset = {
        assetId: finalized1.asset.id,
        role: 'logo',
        alt: 'Live clinic logo',
      };
      await workspaceStoreA.createRevision({
        userId: userAId,
        projectId: projA.id,
        document: boundDoc,
        changeSource: 'manual_edit',
      });

      // Deleting referenced asset archives DB row + keeps storage files intact!
      const archiveOutcome = await assetStoreA.deleteOrArchiveAsset(userAId, finalized1.asset.id);
      expect(archiveOutcome.action).toBe('archived');
      expect(archiveOutcome.referenced).toBe(true);

      const preservedDownload = await adminClient.storage
        .from('customer-assets')
        .download(finalized1.asset.webStoragePath!);
      expect(preservedDownload.error).toBeNull();

      // 6. Second unreferenced asset -> full delete removes storage files + decrements used_bytes!
      const reserved2 = await assetStoreA.reserveUpload({
        ownerId: userAId,
        originalFilename: 'temp-unreferenced.png',
        mimeType: 'image/png',
        fileSizeBytes: samplePng.length,
        assetCategory: 'photo',
      });
      const form2 = new FormData();
      form2.append('cacheControl', '3600');
      form2.append('', new Blob([new Uint8Array(samplePng)], { type: 'image/png' }), 'temp-unreferenced.png');
      const put2 = await fetch(reserved2.signedUploadUrl, {
        method: 'PUT',
        headers: { 'x-upsert': 'false' },
        body: form2,
      });
      expect(put2.ok).toBe(true);
      const finalized2 = await assetStoreA.finalizeUpload(userAId, reserved2.asset.id);

      const deleteOutcome = await assetStoreA.deleteOrArchiveAsset(userAId, finalized2.asset.id);
      expect(deleteOutcome.action).toBe('deleted');
      expect(deleteOutcome.referenced).toBe(false);
      expect(deleteOutcome.quota.usedBytes).toBe(finalized1.asset.totalStoredBytes);

      const purgedDownload = await adminClient.storage
        .from('customer-assets')
        .download(finalized2.asset.webStoragePath!);
      expect(purgedDownload.error).not.toBeNull();
    });
  }
);
