import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import clinicBusiness from '../src/fixtures/demo-business-clinic.json';
import clinicWebsite from '../src/fixtures/demo-website-clinic.json';
import {
  getSharedLocalMemoryAuthStore,
  LOCAL_SESSION_COOKIE_NAME,
  setTestAuthVerifier,
} from '../src/lib/auth';
import { getSharedLocalMemoryWorkspaceStore, setTestWorkspaceRepository } from '../src/lib/persistence';
import * as supabaseServer from '../src/lib/supabase/server';
import { getSharedLocalRateLimitStore, setTestRateLimitStore } from '../src/lib/rate-limit';
import { POST as planRoute } from '../src/app/api/plan/route';
import { POST as generateRoute } from '../src/app/api/generate/route';
import { GET as listProjectsRoute, POST as createProjectRoute } from '../src/app/api/projects/route';
import { GET as getProjectRoute } from '../src/app/api/projects/[projectId]/route';
import { POST as createRevisionRoute } from '../src/app/api/projects/[projectId]/revisions/route';
import { GET as creditsRoute } from '../src/app/api/credits/route';
import { GeminiProvider } from '../src/engine/generation/gemini-provider';
import { setTestGeminiStageTransport } from '../src/engine/generation/retry-policy';
import {
  getSharedLocalMemoryGenerationAccountingStore,
  setTestGenerationAccountingRepository,
} from '../src/lib/persistence/generation-store';
import { createDeterministicPhase3MockTransport } from './phase3/mock-transport';

function jsonReq(url: string, body: unknown, cookie?: string) {
  return new NextRequest(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe('Phase 2: API Route Protection, Cross-Tenant Isolation & Persistence Integration', () => {
  let cookieA: string;
  let cookieB: string;

  beforeEach(async () => {
    const authStore = getSharedLocalMemoryAuthStore();
    const repo = getSharedLocalMemoryWorkspaceStore();
    const rlStore = getSharedLocalRateLimitStore();

    const genStore = getSharedLocalMemoryGenerationAccountingStore();

    authStore.clear();
    repo.clear();
    rlStore.clear();
    genStore.clear();
    setTestAuthVerifier(null);
    setTestWorkspaceRepository(null);
    setTestGenerationAccountingRepository(null);
    setTestRateLimitStore(null);
    setTestGeminiStageTransport(createDeterministicPhase3MockTransport());
    vi.restoreAllMocks();

    const a = await authStore.signup('usera@example.com', 'PasswordA123!', {
      autoConfirmForTest: true,
    });
    const b = await authStore.signup('userb@example.com', 'PasswordB123!', {
      autoConfirmForTest: true,
    });

    cookieA = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(a.userId))}`;
    cookieB = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(b.userId))}`;
  });

  afterEach(() => {
    setTestAuthVerifier(null);
    setTestWorkspaceRepository(null);
    setTestGenerationAccountingRepository(null);
    setTestRateLimitStore(null);
    setTestGeminiStageTransport(null);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('rejects all unauthenticated requests with 401 and never invokes Gemini generation', async () => {
    const planSpy = vi.spyOn(GeminiProvider.prototype, 'generatePlan');
    const buildSpy = vi.spyOn(GeminiProvider.prototype, 'generateSectionProps');

    const resPlan = await planRoute(jsonReq('http://localhost:3000/api/plan', { profile: clinicBusiness }));
    const resGen = await generateRoute(jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness }));
    const resListProj = await listProjectsRoute(new NextRequest('http://localhost:3000/api/projects'));
    const resCreateProj = await createProjectRoute(
      jsonReq('http://localhost:3000/api/projects', { name: 'My Site' })
    );
    const resGetProj = await getProjectRoute(
      new NextRequest('http://localhost:3000/api/projects/11111111-1111-4111-8111-111111111111'),
      { params: Promise.resolve({ projectId: '11111111-1111-4111-8111-111111111111' }) }
    );
    const resCreateRev = await createRevisionRoute(
      jsonReq('http://localhost:3000/api/projects/11111111-1111-4111-8111-111111111111/revisions', {
        document: clinicWebsite,
      }),
      { params: Promise.resolve({ projectId: '11111111-1111-4111-8111-111111111111' }) }
    );
    const resCredits = await creditsRoute(new NextRequest('http://localhost:3000/api/credits'));

    expect(resPlan.status).toBe(401);
    expect(resGen.status).toBe(401);
    expect(resListProj.status).toBe(401);
    expect(resCreateProj.status).toBe(401);
    expect(resGetProj.status).toBe(401);
    expect(resCreateRev.status).toBe(401);
    expect(resCredits.status).toBe(401);

    expect(planSpy).not.toHaveBeenCalled();
    expect(buildSpy).not.toHaveBeenCalled();
    planSpy.mockRestore();
    buildSpy.mockRestore();
  });

  it('persists /api/generate results, debits exact 250 credits atomically, and redacts internal ledger/model/cost metadata', async () => {
    const resGen = await generateRoute(
      jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness }, cookieA)
    );
    expect(resGen.status).toBe(200);
    const genBody = await resGen.json();

    expect(genBody.success).toBe(true);
    expect(genBody.project.id).toBeDefined();
    expect(genBody.revision.versionNumber).toBe(1);
    expect(genBody.creditsCharged).toBe(250);
    expect(genBody.balance).toBe(750);
    expect(genBody.document.generation.model).toBe('server-managed');
    expect(genBody.ledger).toBeUndefined();
    expect(genBody.usageMetadata).toBeUndefined();
    expect(genBody.costUsd).toBeUndefined();

    // Verify credits debited cleanly (1,000 - 250 = 750)
    const creditsRes = await creditsRoute(
      new NextRequest('http://localhost:3000/api/credits', { headers: { cookie: cookieA } })
    );
    const creditsBody = await creditsRes.json();
    expect(creditsRes.status).toBe(200);
    expect(creditsBody.balance).toBe(750);
    expect(creditsBody.transactions).toHaveLength(2);
    const aiBuildTx = creditsBody.transactions.find((tx: any) => tx.operationType === 'ai_build');
    expect(aiBuildTx).toBeDefined();
    expect(aiBuildTx.creditsDelta).toBe(-250);
    expect(aiBuildTx.status).toBe('committed');

    // Verify saved project & draft reload cleanly
    const detailRes = await getProjectRoute(
      new NextRequest(`http://localhost:3000/api/projects/${genBody.project.id}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ projectId: genBody.project.id }) }
    );
    expect(detailRes.status).toBe(200);
    const detailBody = await detailRes.json();
    expect(detailBody.activeRevision.id).toBe(genBody.revision.id);
    expect(detailBody.project.publishedRevisionId).toBeNull();
  });

  it('blocks cross-tenant project & revision access without leaking project existence and rejects spoofed fields', async () => {
    const createRes = await createProjectRoute(
      jsonReq(
        'http://localhost:3000/api/projects',
        { name: 'User A Studio', initialDocument: clinicWebsite },
        cookieA
      )
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    const projId = created.project.id;

    // User B cannot view User A's project in list, detail, revision creation, or generate against it
    const listB = await listProjectsRoute(
      new NextRequest('http://localhost:3000/api/projects', { headers: { cookie: cookieB } })
    );
    expect((await listB.json()).projects).toEqual([]);

    const detailB = await getProjectRoute(
      new NextRequest(`http://localhost:3000/api/projects/${projId}`, { headers: { cookie: cookieB } }),
      { params: Promise.resolve({ projectId: projId }) }
    );
    expect(detailB.status).toBe(404);

    // Same 404 status for genuinely non-existent UUID -> zero tenant-existence oracle
    const detailMissing = await getProjectRoute(
      new NextRequest('http://localhost:3000/api/projects/99999999-9999-4999-8999-999999999999', {
        headers: { cookie: cookieB },
      }),
      { params: Promise.resolve({ projectId: '99999999-9999-4999-8999-999999999999' }) }
    );
    expect(detailMissing.status).toBe(404);
    expect((await detailB.json()).error).toBe((await detailMissing.json()).error);

    const revB = await createRevisionRoute(
      jsonReq(
        `http://localhost:3000/api/projects/${projId}/revisions`,
        { document: clinicWebsite },
        cookieB
      ),
      { params: Promise.resolve({ projectId: projId }) }
    );
    expect(revB.status).toBe(404);

    const genCross = await generateRoute(
      jsonReq(
        'http://localhost:3000/api/generate',
        { profile: clinicBusiness, projectId: projId },
        cookieB
      )
    );
    expect(genCross.status).toBe(404);

    // Spoofed userId / balance / status in POST /api/projects rejected by strict Zod schema
    const spoofedCreate = await createProjectRoute(
      jsonReq(
        'http://localhost:3000/api/projects',
        { name: 'Spoof', userId: '22222222-2222-4222-8222-222222222222', status: 'published' },
        cookieA
      )
    );
    expect(spoofedCreate.status).toBe(400);

    // Oversized JSON (> 64KB) still rejected with HTTP 413
    const hugeBody = JSON.stringify({
      name: 'Huge',
      padding: 'x'.repeat(70 * 1024),
    });
    const oversizedRes = await createProjectRoute(
      new NextRequest('http://localhost:3000/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: cookieA },
        body: hugeBody,
      })
    );
    expect(oversizedRes.status).toBe(413);
  });

  it('enforces per-user rate limit on protected generation endpoints cleanly with 429', async () => {
    for (let i = 0; i < 5; i += 1) {
      const ok = await generateRoute(
        jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness, mode: 'static_fallback' }, cookieA)
      );
      expect(ok.status).toBe(200);
    }

    const throttled = await generateRoute(
      jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness, mode: 'static_fallback' }, cookieA)
    );
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('Retry-After')).toBeTruthy();

    // User B is unaffected by User A's build limit
    const userBOk = await generateRoute(
      jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness, mode: 'static_fallback' }, cookieB)
    );
    expect(userBOk.status).toBe(200);
  });

  it('propagates refreshed Supabase HttpOnly cookies on 404, 409, 429, failed DB (503), and unexpected 500 errors', async () => {
    const authUserId = '11111111-1111-4111-8111-111111111111';
    vi.spyOn(supabaseServer, 'isSupabaseConfigured').mockReturnValue(true);
    vi.spyOn(supabaseServer, 'createSupabaseServerClient').mockImplementation(async (target) => {
      return {
        auth: {
          getUser: async () => {
            target?.setCookie?.('sb-project-auth-token', 'refreshed-jwt-token', {
              path: '/',
              sameSite: 'lax',
              httpOnly: true,
              secure: false,
            });
            return {
              data: {
                user: {
                  id: authUserId,
                  email: 'refresh@example.com',
                  email_confirmed_at: '2026-01-01T00:00:00Z',
                },
              },
              error: null,
            };
          },
        },
      } as any;
    });

    const expectRefreshedCookiesOnResponse = (res: Response) => {
      const setCookies = res.headers.getSetCookie();
      expect(setCookies.some((c) => c.includes('sb-project-auth-token=refreshed-jwt-token'))).toBe(true);
      expect(setCookies.every((c) => c.toLowerCase().includes('httponly'))).toBe(true);
      expect(res.headers.get('cache-control')).toBe(
        'private, no-cache, no-store, must-revalidate, max-age=0'
      );
    };

    // 1. Cookie refresh followed by 404 PROJECT_NOT_FOUND
    const baseRepo = getSharedLocalMemoryWorkspaceStore();
    await baseRepo.provisionInitialCredits(authUserId);
    setTestWorkspaceRepository(baseRepo);

    const notFoundRes = await getProjectRoute(
      new NextRequest('http://localhost:3000/api/projects/99999999-9999-4999-8999-999999999999'),
      { params: Promise.resolve({ projectId: '99999999-9999-4999-8999-999999999999' }) }
    );
    expect(notFoundRes.status).toBe(404);
    expectRefreshedCookiesOnResponse(notFoundRes);

    // 2. Cookie refresh followed by 409 REVISION_CONFLICT
    const project = await baseRepo.createProject({ userId: authUserId, name: 'Refresh Conflict Test' });
    const rev1 = await baseRepo.createRevision({
      userId: authUserId,
      projectId: project.id,
      document: { ...clinicWebsite, projectId: project.id } as any,
      changeSource: 'manual_edit',
    });
    await baseRepo.createRevision({
      userId: authUserId,
      projectId: project.id,
      document: { ...clinicWebsite, projectId: project.id } as any,
      changeSource: 'manual_edit',
      expectedActiveRevisionId: rev1.id,
    });

    const conflictRes = await createRevisionRoute(
      jsonReq(`http://localhost:3000/api/projects/${project.id}/revisions`, {
        document: { ...clinicWebsite, projectId: project.id },
        changeSource: 'manual_edit',
        expectedActiveRevisionId: rev1.id, // Stale revision triggers 409
      }),
      { params: Promise.resolve({ projectId: project.id }) }
    );
    expect(conflictRes.status).toBe(409);
    expectRefreshedCookiesOnResponse(conflictRes);

    // 3. Cookie refresh followed by failed database operation (503)
    const failingDbRepo = {
      ...baseRepo,
      listProjects: async () => {
        const { HttpRequestError } = await import('../src/lib/http');
        throw new HttpRequestError(503, 'PERSISTENCE_UNAVAILABLE', 'Database unreachable.');
      },
      getCreditSummary: async () => {
        const { HttpRequestError } = await import('../src/lib/http');
        throw new HttpRequestError(503, 'CREDIT_SERVICE_UNAVAILABLE', 'Unable to retrieve credit balance.');
      },
    } as any;
    setTestWorkspaceRepository(failingDbRepo);

    const dbFailRes = await listProjectsRoute(new NextRequest('http://localhost:3000/api/projects'));
    expect(dbFailRes.status).toBe(503);
    expectRefreshedCookiesOnResponse(dbFailRes);

    // 4. Cookie refresh followed by unexpected 500 exception (sanitized response + cookies preserved)
    const throwingRepo = {
      ...baseRepo,
      listProjects: async () => {
        throw new Error('Low-level postgres panic E:\\private\\secret-path AIzaSyFakeKey12345678901234');
      },
    } as any;
    setTestWorkspaceRepository(throwingRepo);

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const crashRes = await listProjectsRoute(new NextRequest('http://localhost:3000/api/projects'));
    expect(crashRes.status).toBe(500);
    const crashBody = await crashRes.json();
    expect(crashBody.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(crashBody)).not.toContain('postgres panic');
    expectRefreshedCookiesOnResponse(crashRes);
    consoleSpy.mockRestore();

    // 5. Cookie refresh followed by 429 RATE_LIMIT_EXCEEDED
    setTestWorkspaceRepository(baseRepo);
    setTestRateLimitStore({
      consume: async () => ({
        allowed: false,
        limit: 5,
        remaining: 0,
        resetAt: new Date(Date.now() + 60_000).toISOString(),
        retryAfterSeconds: 42,
      }),
    });
    const rlRes = await generateRoute(
      jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness })
    );
    expect(rlRes.status).toBe(429);
    expect(rlRes.headers.get('Retry-After')).toBe('42');
    expectRefreshedCookiesOnResponse(rlRes);
  });
});
