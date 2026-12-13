import React from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import clinicBusiness from '../../src/fixtures/demo-business-clinic.json';
import { WebsiteRenderer } from '../../src/engine/renderer/WebsiteRenderer';
import type { BusinessProfile } from '../../src/engine/schemas/business-profile';
import { validateWebsiteCompleteness } from '../../src/engine/generation/completeness-gate';
import { buildStaticFallbackWebsiteDocument } from '../../src/engine/generation/static-fallback';
import { runPhase3BuildGeneration } from '../../src/engine/generation/phase3-pipeline';
import { LocalMemoryWorkspaceStore } from '../../src/lib/persistence/local-memory-store';
import { LocalMemoryGenerationAccountingStore } from '../../src/lib/persistence/generation-store';
import { createDeterministicPhase3MockTransport } from './mock-transport';

const plumbingProfile: BusinessProfile = {
  schemaVersion: '1.0',
  businessName: 'Harborview Plumbing Co',
  businessType: 'Local Trades & Emergency Services',
  primaryGoal: 'calls',
  targetAudience: 'Homeowners and commercial landlords',
  location: 'Bristol',
  serviceArea: ['Bristol', 'Bath'],
  servicesOrProducts: [
    { id: 'svc-1', name: 'Leak Detection & Pipe Repair', source: 'user' },
    { id: 'svc-2', name: 'Boiler Servicing', source: 'user' },
  ],
  differentiators: ['Same-day diagnostics'],
  preferredDesignDirection: 'local-service',
  requiredPages: ['home', 'about', 'services', 'contact'],
  contactMethod: 'phone',
  businessDescription: 'Residential and commercial plumbing maintenance across Bristol.',
  contact: {
    phone: '+44 117 496 0112',
    email: 'dispatch@harborviewplumbing.example',
  },
  proofPoints: [],
  categorySpecifics: { category: 'local-service' },
  assets: [],
};

describe('Phase 3: Completeness Gate, Repair & Non-Fabrication Static Fallback (GEN-003, GEN-005, VAL-001, VAL-002)', () => {
  let workspaceRepo: LocalMemoryWorkspaceStore;
  let accountingRepo: LocalMemoryGenerationAccountingStore;
  const userId = '11111111-1111-4111-8111-111111111111';

  beforeEach(async () => {
    workspaceRepo = new LocalMemoryWorkspaceStore();
    accountingRepo = new LocalMemoryGenerationAccountingStore();
    await workspaceRepo.provisionInitialCredits(userId);
  });

  it('completes all 5 stages deterministically (0 AI calls in Stage 5) and renders every page cleanly with SSR', async () => {
    const calledStages: string[] = [];
    const baseTransport = createDeterministicPhase3MockTransport({
      onExecute: async (req) => {
        calledStages.push(req.stage);
        return null;
      },
    });

    const result = await runPhase3BuildGeneration({
      userId,
      profile: plumbingProfile,
      mode: 'ai',
      idempotencyKey: 'build-complete-01',
      transport: baseTransport,
      workspaceRepo,
      accountingRepo,
    });

    expect(result.status).toBe('SUCCEEDED');
    expect(result.creditsCharged).toBe(250);
    expect(result.balance).toBe(750);
    expect(result.completeness.passed).toBe(true);
    expect(result.completeness.qaVerdict).toBe('GO');
    expect(result.document.pages.map((p) => p.slug)).toEqual(['home', 'about', 'services', 'contact']);

    // Verify completeness gate passes explicit real React SSR renderer too
    const ssrGate = await validateWebsiteCompleteness({
      document: result.document,
      profile: plumbingProfile,
      requireSsrRender: true,
      ssrRenderPage: (doc, pageSlug) =>
        renderToString(React.createElement(WebsiteRenderer, { document: doc, initialSlug: pageSlug })),
    });
    expect(ssrGate.passed).toBe(true);
    expect(ssrGate.ssrRendered).toBe(true);

    // Stage 5 assembly must be deterministic (zero AI calls)
    expect(calledStages).not.toContain('stage5_assembly');
    expect(calledStages).toContain('stage1_understanding');
    expect(calledStages).toContain('stage2_prompt_synthesis');
    expect(calledStages).toContain('stage3_site_planning');
    expect(calledStages).toContain('stage4_section_generation');

    // Verify client WebsiteRenderer mounts clean HTML on SSR for every page
    for (const page of result.document.pages) {
      const html = renderToString(
        React.createElement(WebsiteRenderer, {
          document: result.document,
          initialSlug: page.slug,
        })
      );
      expect(html.length).toBeGreaterThan(200);
      expect(html).toContain('Harborview Plumbing Co');
    }
  });

  it('triggers bounded single-shot repair when Stage 4 returns invalid props and records repair usage', async () => {
    let repairedHeaderOnce = false;
    const repairTransport = createDeterministicPhase3MockTransport({
      onExecute: async (req) => {
        if (req.stage === 'stage4_section_generation' && !repairedHeaderOnce) {
          const parsed = JSON.parse(req.prompt) as { sectionType?: string };
          if (parsed.sectionType === 'site-header') {
            repairedHeaderOnce = true;
            return {
              rawText: JSON.stringify({
                sectionId: 'bad',
                type: 'site-header',
                props: {
                  // Invalid: empty navLinks + disallowed unexpected property + unsafe tel
                  businessName: '',
                  navLinks: [],
                  injectedHack: 'forbidden',
                },
              }),
              httpStatus: 200,
              usageSource: 'provider_reported',
              usageMetadata: {
                promptTokenCount: 250,
                candidatesTokenCount: 40,
                thoughtsTokenCount: 0,
                totalTokenCount: 290,
              },
            };
          }
        }
        return null;
      },
    });

    const result = await runPhase3BuildGeneration({
      userId,
      profile: clinicBusiness as BusinessProfile,
      idempotencyKey: 'build-repair-01',
      transport: repairTransport,
      workspaceRepo,
      accountingRepo,
    });

    expect(result.status).toBe('SUCCEEDED');
    const usages = await accountingRepo.listRunUsageEvents(result.generationRunId);
    const repairEvents = usages.filter((u) => u.stage === 'repair');
    expect(repairEvents).toHaveLength(1);
    expect(repairEvents[0].outcome).toBe('succeeded');
    expect(result.creditsCharged).toBe(250);
  });

  it('rejects fabricated contact actions or missing pages at the completeness gate', async () => {
    const noContactProfile: BusinessProfile = {
      ...plumbingProfile,
      contact: {}, // No phone, no email, no whatsapp supplied!
    };
    const doc = buildStaticFallbackWebsiteDocument({
      projectId: 'proj-fake-cta',
      profile: noContactProfile,
    });

    // Inject an invented tel action on home-hero
    (doc.pages[0].sections[1].props as Record<string, unknown>).primaryCta = {
      label: 'Call Now',
      type: 'tel',
      target: '+44 999 000 1111',
      style: 'primary',
    };

    const gate = await validateWebsiteCompleteness({
      document: doc,
      profile: noContactProfile,
    });

    expect(gate.passed).toBe(false);
    expect(gate.qaVerdict).toBe('NO-GO');
    expect(gate.blockers.some((b) => b.includes('supplied no phone number'))).toBe(true);
  });

  it('builds a complete 0-credit static fallback using ONLY verified business facts and zero fixture leaks', async () => {
    const result = await runPhase3BuildGeneration({
      userId,
      profile: plumbingProfile,
      mode: 'static_fallback',
      idempotencyKey: 'static-free-01',
      workspaceRepo,
      accountingRepo,
    });

    expect(result.mode).toBe('static_fallback');
    expect(result.status).toBe('STATIC_FALLBACK_SUCCEEDED');
    expect(result.creditsCharged).toBe(0);
    expect(result.balance).toBe(1000);
    expect(result.revision.changeSource).toBe('static_fallback');
    expect(result.completeness.passed).toBe(true);

    const serialized = JSON.stringify(result.document);
    expect(serialized).toContain('Harborview Plumbing Co');
    expect(serialized).toContain('Leak Detection & Pipe Repair');
    // Must never blend unrelated clinic fixture copy or fabricate reviews
    expect(serialized).not.toContain('Lakshmi Dental');
    expect(serialized).not.toContain('testimonial-list');
    expect(serialized).not.toContain('location-hours'); // Since address/hours were omitted
  });
});
