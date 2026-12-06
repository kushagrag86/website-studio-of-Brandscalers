import { describe, it, expect } from 'vitest';
import { GeminiProvider } from '@/engine/generation/gemini-provider';
import { UsageLedger } from '@/engine/generation/budget';
import { BusinessProfile } from '@/engine/schemas/business-profile';

/**
 * Credentialed Live Gemini Integration Tests.
 * Separated from offline unit tests (`npm test`) because these make real paid API calls
 * and require a valid GEMINI_API_KEY in `.env`.
 */
describe('Live GeminiProvider Integration (Requires GEMINI_API_KEY)', () => {
  it('instantiates successfully with GEMINI_API_KEY from environment', () => {
    const provider = new GeminiProvider();
    expect(provider.id).toBe('google-gemini');
    expect(provider.isAvailable).toBe(true);
  });

  it('generates a valid structured site plan using live Gemini API', async () => {
    const provider = new GeminiProvider();
    const ledger = new UsageLedger(250);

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

    const plan = await provider.generatePlan(testProfile, ledger);
    expect(plan).toBeDefined();
    expect(plan.pages.length).toBeGreaterThanOrEqual(4);
    expect(plan.primaryGoal).toBe('calls');
    expect(ledger.commit()).toBeGreaterThan(0);
  }, 30000);
});
