import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UsageLedger } from '@/engine/generation/budget';
import { BusinessProfile } from '@/engine/schemas/business-profile';

const mockGenerateContent = vi.fn();

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn().mockImplementation(() => ({
    models: {
      generateContent: mockGenerateContent,
    },
  })),
}));

import { GeminiProvider } from '@/engine/generation/gemini-provider';

const testProfile: BusinessProfile = {
  schemaVersion: '1.0',
  businessName: 'Apex Sports Clinic',
  businessType: 'Healthcare: Sports Physiotherapy',
  primaryGoal: 'calls',
  targetAudience: 'Local athletes',
  location: 'Birmingham, UK',
  servicesOrProducts: [
    { id: 's1', name: 'Joint Rehabilitation', source: 'user' },
    { id: 's2', name: 'Spinal Assessment', source: 'user' },
  ],
  preferredDesignDirection: 'local-service',
  requiredPages: ['home', 'about', 'services', 'contact'],
  contactMethod: 'phone',
  contact: {
    phone: '+44 121 496 0888',
    email: 'info@apex.co.uk',
  },
  assets: [],
};

describe('GeminiProvider Deterministic Unit Tests (Mocked SDK)', () => {
  beforeEach(() => {
    mockGenerateContent.mockReset();
  });

  it('reports unavailable when no valid API key is provided and available when a key is configured', () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const unconfigured = new GeminiProvider('');
    expect(unconfigured.id).toBe('google-gemini');
    expect(unconfigured.isAvailable).toBe(false);

    const configured = new GeminiProvider('mock-test-api-key');
    expect(configured.isAvailable).toBe(true);
    if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
  });

  it('throws on generatePlan when unconfigured and falls back to rules on classifyAmbiguity when unconfigured', async () => {
    const unconfigured = new GeminiProvider('');
    const ledger = new UsageLedger(250);

    await expect(unconfigured.generatePlan(testProfile, ledger)).rejects.toThrow(
      'GeminiProvider is not configured with a valid GEMINI_API_KEY.'
    );

    const fallbackInference = await unconfigured.classifyAmbiguity(
      {
        businessName: 'Lumina Craft',
        category: 'Not sure / Recommend for me',
        offerDescription: 'Handmade ceramic tableware and artisanal stoneware mugs',
      },
      ledger
    );
    expect(['catalogue', 'ecommerce']).toContain(fallbackInference.primaryArchetype);
    expect(fallbackInference.source).toBe('rules');
  });

  it('parses valid mocked SitePlan JSON and records ledger entry on success', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        schemaVersion: '1.0',
        businessSummary: 'Apex Sports Clinic offers joint rehabilitation and spinal assessment in Birmingham.',
        primaryGoal: 'calls',
        designFamily: 'local-service',
        preset: 'Warm clinic',
        rationale: 'Trustworthy clinical layout for physiotherapy patients.',
        pages: [
          {
            slug: 'home',
            title: 'Home',
            purpose: 'Introduce clinic',
            primaryCta: { label: 'Call Reception', actionType: 'tel', target: '+441214960888' },
            sections: [{ type: 'site-header', purpose: 'Nav' }, { type: 'hero-split', purpose: 'Hero' }],
          },
          {
            slug: 'about',
            title: 'About',
            purpose: 'Clinic team',
            primaryCta: { label: 'Contact', actionType: 'internal-link', target: 'contact' },
            sections: [{ type: 'site-header', purpose: 'Nav' }],
          },
          {
            slug: 'services',
            title: 'Services',
            purpose: 'Treatments',
            primaryCta: { label: 'Contact', actionType: 'internal-link', target: 'contact' },
            sections: [{ type: 'service-grid', purpose: 'Services' }],
          },
          {
            slug: 'contact',
            title: 'Contact',
            purpose: 'Location and form',
            primaryCta: { label: 'Call', actionType: 'tel', target: '+441214960888' },
            sections: [{ type: 'contact-form', purpose: 'Form' }],
          },
        ],
        warnings: [],
      }),
      usageMetadata: {
        promptTokenCount: 500,
        candidatesTokenCount: 700,
        totalTokenCount: 1200,
      },
    });

    const provider = new GeminiProvider('mock-test-api-key');
    const ledger = new UsageLedger(250);
    const plan = await provider.generatePlan(testProfile, ledger);

    expect(plan.pages.length).toBe(4);
    expect(plan.primaryGoal).toBe('calls');
    expect(ledger.getAllEntries()[0].status).toBe('success');
    expect(ledger.commit()).toBeGreaterThan(0);
  });

  it('records ledger failure with 0 committed credits when mocked provider fails all attempts', async () => {
    mockGenerateContent.mockRejectedValue(new Error('Simulated 503 service unavailable'));

    const provider = new GeminiProvider('mock-test-api-key');
    const ledger = new UsageLedger(250);

    await expect(provider.generatePlan(testProfile, ledger)).rejects.toThrow('Simulated 503 service unavailable');
    expect(ledger.getAllEntries()[0].status).toBe('failed');
    expect(ledger.commit()).toBe(0);
  });
});
