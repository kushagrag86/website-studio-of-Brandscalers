import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import clinicBusiness from '../../src/fixtures/demo-business-clinic.json';
import {
  getSharedLocalMemoryAuthStore,
  LOCAL_SESSION_COOKIE_NAME,
} from '../../src/lib/auth';
import { getSharedLocalMemoryWorkspaceStore } from '../../src/lib/persistence';
import { getSharedLocalMemoryGenerationAccountingStore } from '../../src/lib/persistence/generation-store';
import { getSharedLocalRateLimitStore } from '../../src/lib/rate-limit';
import { setTestGeminiStageTransport } from '../../src/engine/generation/retry-policy';
import { POST as generateRoute } from '../../src/app/api/generate/route';
import { POST as editRoute } from '../../src/app/api/edit/route';
import { POST as planRoute } from '../../src/app/api/plan/route';
import { GET as creditsRoute } from '../../src/app/api/credits/route';
import { GET as projectDetailRoute } from '../../src/app/api/projects/[projectId]/route';
import { createDeterministicPhase3MockTransport } from './mock-transport';

function postJson(url: string, body: unknown, cookie?: string) {
  return new NextRequest(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe('Phase 3: Security Boundaries, /api/edit, Customer Privacy & Migration Audit (SEC-001, API-001)', () => {
  let cookieA: string;
  let cookieB: string;

  beforeEach(async () => {
    const authStore = getSharedLocalMemoryAuthStore();
    const workspaceStore = getSharedLocalMemoryWorkspaceStore();
    const accountingStore = getSharedLocalMemoryGenerationAccountingStore();
    const rlStore = getSharedLocalRateLimitStore();

    authStore.clear();
    workspaceStore.clear();
    accountingStore.clear();
    rlStore.clear();
    setTestGeminiStageTransport(createDeterministicPhase3MockTransport());

    const a = await authStore.signup('sec-a@example.com', 'PasswordA123!', {
      autoConfirmForTest: true,
    });
    const b = await authStore.signup('sec-b@example.com', 'PasswordB123!', {
      autoConfirmForTest: true,
    });

    cookieA = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(a.userId))}`;
    cookieB = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(b.userId))}`;
  });

  afterEach(() => {
    setTestGeminiStageTransport(null);
  });

  it('never leaks internal model IDs, token counts, pricing, or provider USD cost in any customer-facing API', async () => {
    const genRes = await generateRoute(
      postJson(
        'http://localhost:3000/api/generate',
        { profile: clinicBusiness, idempotencyKey: 'sec-build-1' },
        cookieA
      )
    );
    expect(genRes.status).toBe(200);
    const genBody = await genRes.json();

    const targetSection = genBody.document.pages[0].sections[1];
    const editRes = await editRoute(
      postJson(
        'http://localhost:3000/api/edit',
        {
          projectId: genBody.project.id,
          pageSlug: 'home',
          sectionId: targetSection.id,
          instruction: 'Clarify the opening sentence',
          expectedActiveRevisionId: genBody.revision.id,
          idempotencyKey: 'sec-edit-1',
        },
        cookieA
      )
    );
    expect(editRes.status).toBe(200);
    const editBody = await editRes.json();
    expect(editBody.creditsCharged).toBe(2);
    expect(editBody.balance).toBe(748);

    const creditsRes = await creditsRoute(
      new NextRequest('http://localhost:3000/api/credits', { headers: { cookie: cookieA } })
    );
    const creditsBody = await creditsRes.json();

    const detailRes = await projectDetailRoute(
      new NextRequest(`http://localhost:3000/api/projects/${genBody.project.id}`, {
        headers: { cookie: cookieA },
      }),
      { params: Promise.resolve({ projectId: genBody.project.id }) }
    );
    const detailBody = await detailRes.json();

    const planRes = await planRoute(
      postJson('http://localhost:3000/api/plan', { profile: clinicBusiness }, cookieA)
    );
    const planBody = await planRes.json();

    const serializedAll = JSON.stringify([genBody, editBody, creditsBody, detailBody, planBody]);
    const forbiddenInternalStrings = [
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'promptTokens',
      'candidatesTokens',
      'thoughtsTokens',
      'inputCostUsd',
      'outputCostUsd',
      'totalKnownCostUsd',
      'pricingVersion',
      'usageEvents',
      'costEvents',
      'google-gemini-api-',
    ];
    for (const secretField of forbiddenInternalStrings) {
      expect(serializedAll).not.toContain(secretField);
    }
  });

  it('blocks unauthenticated and cross-tenant /api/edit requests, client model overrides, and invalid JSON payloads', async () => {
    const genRes = await generateRoute(
      postJson(
        'http://localhost:3000/api/generate',
        { profile: clinicBusiness, idempotencyKey: 'sec-tenant-build' },
        cookieA
      )
    );
    const genBody = await genRes.json();
    const targetSectionId = genBody.document.pages[0].sections[1].id;

    // Unauthenticated /api/edit -> 401
    const unauthEdit = await editRoute(
      postJson('http://localhost:3000/api/edit', {
        projectId: genBody.project.id,
        pageSlug: 'home',
        sectionId: targetSectionId,
        instruction: 'Edit something',
      })
    );
    expect(unauthEdit.status).toBe(401);

    // Cross-tenant /api/edit -> 404 (no existence leak)
    const crossEdit = await editRoute(
      postJson(
        'http://localhost:3000/api/edit',
        {
          projectId: genBody.project.id,
          pageSlug: 'home',
          sectionId: targetSectionId,
          instruction: 'Steal edit',
        },
        cookieB
      )
    );
    expect(crossEdit.status).toBe(404);

    // Client model override attempt rejected cleanly with 400
    const spoofedGen = await generateRoute(
      postJson(
        'http://localhost:3000/api/generate',
        { profile: clinicBusiness, model: 'gemini-3.8-flash' },
        cookieA
      )
    );
    expect(spoofedGen.status).toBe(400);

    const spoofedEdit = await editRoute(
      postJson(
        'http://localhost:3000/api/edit',
        {
          projectId: genBody.project.id,
          pageSlug: 'home',
          sectionId: targetSectionId,
          instruction: 'Override model',
          provider: 'openai',
        },
        cookieA
      )
    );
    expect(spoofedEdit.status).toBe(400);
  });

  it('enforces RLS isolation, privilege revocations, and immutability triggers in migration 202612120001', () => {
    const sqlPath = path.join(
      process.cwd(),
      'supabase/migrations/202612120001_phase3_generation_accounting.sql'
    );
    const sql = fs.readFileSync(sqlPath, 'utf8').toLowerCase();

    expect(sql).toContain('alter table public.generation_runs enable row level security');
    expect(sql).toContain('alter table public.generation_stage_events enable row level security');
    expect(sql).toContain('alter table public.ai_usage_events enable row level security');
    expect(sql).toContain('alter table public.ai_cost_events enable row level security');
    expect(sql).toContain('alter table public.generation_reconciliation_findings enable row level security');

    for (const internalTable of [
      'generation_stage_events',
      'ai_usage_events',
      'ai_cost_events',
      'generation_reconciliation_findings',
    ]) {
      expect(sql).toContain(`revoke all on public.${internalTable} from public, anon, authenticated`);
      expect(sql).toContain(`grant all on public.${internalTable} to service_role`);
    }

    expect(sql).toContain('grant select (');
    expect(sql).toContain('prevent_immutable_accounting_update');
  });
});
