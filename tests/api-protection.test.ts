import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import clinicBusiness from '../src/fixtures/demo-business-clinic.json';
import clinicWebsite from '../src/fixtures/demo-website-clinic.json';
import {
  getSharedLocalMemoryAuthStore,
  LOCAL_SESSION_COOKIE_NAME,
  setTestAuthVerifier,
} from '../src/lib/auth';
import { getSharedLocalMemoryWorkspaceStore } from '../src/lib/persistence';
import { getSharedLocalRateLimitStore, setTestRateLimitStore } from '../src/lib/rate-limit';
import { POST as planRoute } from '../src/app/api/plan/route';
import { POST as generateRoute } from '../src/app/api/generate/route';
import { GET as listProjectsRoute, POST as createProjectRoute } from '../src/app/api/projects/route';
import { GET as getProjectRoute } from '../src/app/api/projects/[projectId]/route';
import { POST as createRevisionRoute } from '../src/app/api/projects/[projectId]/revisions/route';
import { GET as creditsRoute } from '../src/app/api/credits/route';
import { GeminiProvider } from '../src/engine/generation/gemini-provider';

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

    authStore.clear();
    repo.clear();
    rlStore.clear();
    setTestAuthVerifier(null);
    setTestRateLimitStore(null);

    const a = await authStore.signup('usera@example.com', 'PasswordA123!', {
      autoConfirmForTest: true,
    });
    const b = await authStore.signup('userb@example.com', 'PasswordB123!', {
      autoConfirmForTest: true,
    });

    cookieA = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(a.userId))}`;
    cookieB = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(b.userId))}`;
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

  it('persists /api/generate results without debiting credits yet and redacts internal ledger/model metadata', async () => {
    const resGen = await generateRoute(
      jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness }, cookieA)
    );
    expect(resGen.status).toBe(200);
    const genBody = await resGen.json();

    expect(genBody.success).toBe(true);
    expect(genBody.project.id).toBeDefined();
    expect(genBody.revision.versionNumber).toBe(1);
    expect(genBody.document.generation.model).toBe('server-managed');
    expect(genBody.ledger).toBeUndefined();

    // Verify credits remain untouched (1,000) in Phase 2
    const creditsRes = await creditsRoute(
      new NextRequest('http://localhost:3000/api/credits', { headers: { cookie: cookieA } })
    );
    const creditsBody = await creditsRes.json();
    expect(creditsRes.status).toBe(200);
    expect(creditsBody.balance).toBe(1000);
    expect(creditsBody.transactions).toHaveLength(1);
    expect(creditsBody.transactions[0].operationType).toBe('initial_grant');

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
        jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness }, cookieA)
      );
      expect(ok.status).toBe(200);
    }

    const throttled = await generateRoute(
      jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness }, cookieA)
    );
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('Retry-After')).toBeTruthy();

    // User B is unaffected by User A's build limit
    const userBOk = await generateRoute(
      jsonReq('http://localhost:3000/api/generate', { profile: clinicBusiness }, cookieB)
    );
    expect(userBOk.status).toBe(200);
  });
});
