import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BusinessProfileSchema, type BusinessProfile } from '@/engine/schemas/business-profile';
import {
  getModelRoutingConfiguration,
  validateGenerationModelConfiguration,
} from '@/engine/generation/model-routing';
import { runPhase3BuildGeneration } from '@/engine/generation/phase3-pipeline';
import { setTestGeminiStageTransport } from '@/engine/generation/retry-policy';
import { getSharedLocalMemoryAuthStore } from '@/lib/auth';
import { getSharedLocalMemoryWorkspaceStore } from '@/lib/persistence';
import { getSharedLocalMemoryGenerationAccountingStore } from '@/lib/persistence/generation-store';
import { getSharedLocalRateLimitStore } from '@/lib/rate-limit';
import { getServerEnv } from '@/lib/env';

describe('Part C Fresh Live Gemini Website Generations (Visual Audit Baseline)', () => {
  it(
    'validates Gemini configuration and runs 3 fresh live AI builds (restaurant, clinic, ecommerce)',
    async () => {
      setTestGeminiStageTransport(null);

      const env = getServerEnv();
      const rawKey = env.GEMINI_API_KEY?.trim() ?? '';
      expect(rawKey.length).toBeGreaterThan(20);

      const configCheck = validateGenerationModelConfiguration({ requireApiKey: true });
      expect(configCheck.valid).toBe(true);
      expect(configCheck.hasApiKey).toBe(true);

      const routing = getModelRoutingConfiguration();
      expect(routing.provider).toBe('google-gemini');
      expect(routing.assignments.stage1_understanding.modelId).toBe(
        env.GEMINI_STAGE1_MODEL || 'gemini-3.8-flash'
      );
      expect(routing.assignments.stage2_prompt_synthesis.modelId).toBe(
        env.GEMINI_STAGE2_MODEL || 'gemini-3.8-flash'
      );
      expect(routing.assignments.stage3_site_planning.modelId).toBe(
        env.GEMINI_STAGE3_MODEL || 'gemini-3.5-flash-lite'
      );
      expect(routing.assignments.stage4_section_generation.modelId).toBe(
        env.GEMINI_STAGE4_MODEL || 'gemini-3.5-flash-lite'
      );
      expect(routing.assignments.repair.modelId).toBe(
        env.GEMINI_REPAIR_MODEL || 'gemini-3.5-flash-lite'
      );

      const authStore = getSharedLocalMemoryAuthStore();
      const workspaceStore = getSharedLocalMemoryWorkspaceStore();
      const accountingStore = getSharedLocalMemoryGenerationAccountingStore();
      const rlStore = getSharedLocalRateLimitStore();

      authStore.clear();
      workspaceStore.clear();
      accountingStore.clear();
      rlStore.clear();

      const tag = crypto.randomBytes(3).toString('hex');
      const testEmail = `visual-audit-${tag}@example.com`;
      const testUser = await authStore.signup(testEmail, 'VisualAudit123!', {
        autoConfirmForTest: true,
      });

      const initialSummary = await workspaceStore.getCreditSummary(testUser.userId);
      expect(initialSummary.account?.balance).toBe(1000);

      const profiles: Array<{ key: 'restaurant' | 'clinic' | 'ecommerce'; projectName: string; profile: BusinessProfile }> = [
        {
          key: 'restaurant',
          projectName: `Saffron & Crumb Hearth Kitchen [Test ${tag}]`,
          profile: BusinessProfileSchema.parse({
            schemaVersion: '1.0',
            businessName: 'Saffron & Crumb Hearth Kitchen',
            businessCategory: 'Restaurant / Cafe / Food Business',
            inferredArchetype: 'restaurant-cafe',
            inferenceSource: 'user_confirmed',
            businessType: 'Wood-fired Mediterranean neighborhood kitchen and natural-leaven sourdough bakery',
            operatingModels: ['physical_storefront', 'appointment_based', 'hybrid_physical_online'],
            conversionObjectives: ['store_visit', 'calls', 'enquiries'],
            primaryGoal: 'calls',
            targetAudience: 'Neighborhood dinner guests, weekend brunch families, and daily sourdough bread customers',
            location: 'West Pearl District, Portland, OR',
            servicesOrProducts: [
              {
                id: 'rest-1',
                name: 'Wood-Fired Sourdough Flatbreads',
                description: '72-hour cold-fermented dough blistered in a walnut-fired brick oven with seasonal roasted toppings.',
                price: '$18',
                source: 'user',
              },
              {
                id: 'rest-2',
                name: 'Coastal Mezze Tasting Table',
                description: 'House whipped labneh, charred eggplant muhammara, pickled citrus olives, and warm pita.',
                price: '$26',
                source: 'user',
              },
              {
                id: 'rest-3',
                name: 'Weekend Courtyard Hearth Brunch',
                description: 'Baked shakshuka skillets, pistachio cardamom buns, and single-origin espresso service.',
                price: '$30',
                source: 'user',
              },
              {
                id: 'rest-4',
                name: 'Daily Stoneground Country Loaves',
                description: 'Organic Pacific Northwest heritage wheat loaves baked fresh each morning at 8 AM.',
                price: '$10',
                source: 'user',
              },
            ],
            differentiators: [
              '72-hour natural sourdough fermentation using Pacific Northwest heritage grains',
              'Open walnut-fired hearth counter with courtyard seating',
            ],
            preferredDesignDirection: 'editorial',
            requiredPages: ['home', 'menu', 'about', 'services', 'contact'],
            contactMethod: 'phone',
            contact: {
              phone: '+15035550142',
              email: 'tables@saffroncrumb.example.test',
              address: '418 NW Alder St, Portland, OR 97209',
              hours: 'Wed–Sun 8:00 AM – 9:30 PM',
            },
            assets: [],
            businessDescription:
              'Saffron & Crumb Hearth Kitchen pairs naturally-leavened sourdough baking with coastal wood-fired Mediterranean plates in Portland.',
            categorySpecifics: {
              category: 'restaurant-cafe',
              cuisine: 'Wood-Fired Mediterranean & Artisan Bakery',
              menuHighlights: 'Sourdough Flatbreads, Mezze Tasting Table, Hearth Brunch, Heritage Country Loaves',
              dietaryAccommodations: 'Vegetarian, Dairy-Free, and Vegan plates noted daily',
            },
          }),
        },
        {
          key: 'clinic',
          projectName: `Harborview Orthopedic & Physio Clinic [Test ${tag}]`,
          profile: BusinessProfileSchema.parse({
            schemaVersion: '1.0',
            businessName: 'Harborview Orthopedic & Physio Clinic',
            businessCategory: 'Healthcare & Medical Practice',
            inferredArchetype: 'healthcare-medical',
            inferenceSource: 'user_confirmed',
            businessType: 'Evidence-based outpatient orthopedic rehabilitation and mobility clinic',
            operatingModels: ['appointment_based', 'physical_storefront', 'direct_phone'],
            conversionObjectives: ['calls', 'enquiries', 'store_visit'],
            primaryGoal: 'calls',
            targetAudience: 'Adults recovering from sports injuries, joint surgery, and workplace musculoskeletal strain',
            location: 'Belltown & Harborview District, Seattle, WA',
            servicesOrProducts: [
              {
                id: 'clin-1',
                name: 'Comprehensive Musculoskeletal Evaluation',
                description: 'Full-hour one-on-one biomechanics, range-of-motion, and strength baseline consultation.',
                source: 'user',
              },
              {
                id: 'clin-2',
                name: 'Post-Surgical Knee & Shoulder Rehab',
                description: 'Progressive neuromuscular retraining milestones coordinated with outpatient recovery timelines.',
                source: 'user',
              },
              {
                id: 'clin-3',
                name: 'Spine Mobility & Ergonomic Care',
                description: 'Targeted manual therapy and practical posture strengthening for chronic neck and lower-back stiffness.',
                source: 'user',
              },
              {
                id: 'clin-4',
                name: 'Runner & Gait Restoration Clinic',
                description: 'Cadence mechanics assessment and load-management progressions for return to distance training.',
                source: 'user',
              },
            ],
            differentiators: [
              'Private 45-minute treatment suites for every follow-up appointment',
              'Same-week initial evaluations without multi-month waitlists',
            ],
            preferredDesignDirection: 'local-service',
            requiredPages: ['home', 'services', 'about', 'contact'],
            contactMethod: 'phone',
            contact: {
              phone: '+12065550188',
              email: 'intake@harborviewphysio.example.test',
              address: '220 Harborview Ave, Suite 300, Seattle, WA 98104',
              hours: 'Mon–Fri 7:30 AM – 6:00 PM',
            },
            assets: [],
            businessDescription:
              'Harborview Orthopedic & Physio Clinic delivers structured one-on-one physical rehabilitation and injury recovery in Seattle.',
            categorySpecifics: {
              category: 'healthcare-medical',
              treatments: 'Orthopedic Rehabilitation, Post-Op Physical Therapy, Gait Restoration, Manual Mobility Care',
              emergencyDisclaimer: 'For acute medical emergencies, please dial 911 or visit the nearest emergency department.',
            },
          }),
        },
        {
          key: 'ecommerce',
          projectName: `Kestrel Outdoor Carry Co. [Test ${tag}]`,
          profile: BusinessProfileSchema.parse({
            schemaVersion: '1.0',
            businessName: 'Kestrel Outdoor Carry Co.',
            businessCategory: 'Ecommerce Business',
            inferredArchetype: 'ecommerce',
            inferenceSource: 'user_confirmed',
            businessType: 'Small-batch technical weatherproof packs, bike bags, and modular travel organizers',
            operatingModels: ['online_store_checkout', 'catalogue_without_checkout', 'whatsapp_ordering'],
            conversionObjectives: ['online_orders', 'product_enquiries', 'whatsapp'],
            primaryGoal: 'catalogue',
            targetAudience: 'Daily bicycle commuters, ultralight trail hikers, and one-bag carry-on travelers',
            location: 'Denver, CO (Ships Worldwide)',
            serviceArea: ['United States', 'Canada', 'International Shipping'],
            servicesOrProducts: [
              {
                id: 'ecom-1',
                name: 'Kestrel 24L Seam-Sealed Rolltop Pack',
                description: 'Abrasion-resistant ripstop commuter pack with suspended waterproof 16-inch laptop sleeve.',
                price: '$185',
                source: 'user',
              },
              {
                id: 'ecom-2',
                name: 'Modular Camera & Tech Packing Cube',
                description: 'Padded divider cube engineered to lock securely inside Kestrel 24L and 40L bags.',
                price: '$58',
                source: 'user',
              },
              {
                id: 'ecom-3',
                name: 'Weatherproof Handlebar & Crossbody Sling',
                description: 'Quick-release Fidlock buckle bag transitioning from gravel cockpit to city street carry.',
                price: '$74',
                source: 'user',
              },
              {
                id: 'ecom-4',
                name: 'Cordura Travel Duffel 40L',
                description: 'Overhead-bin compliant haul duffel with stowable ergonomic backpack harness.',
                price: '$210',
                source: 'user',
              },
            ],
            differentiators: [
              'HF-welded waterproof liner construction across all primary pack compartments',
              'Modular interchangeable compression and divider hardware',
            ],
            preferredDesignDirection: 'modern',
            requiredPages: ['home', 'products', 'services', 'about', 'contact'],
            contactMethod: 'whatsapp',
            contact: {
              whatsapp: '+14155550199',
              email: 'gear@kestrelcarry.example.test',
              address: '1450 Blake St, Workshop B, Denver, CO 80202',
              hours: 'Mon–Fri 9:00 AM – 5:00 PM MT',
            },
            assets: [],
            businessDescription:
              'Kestrel Outdoor Carry Co. engineers weatherproof everyday commuter packs and modular travel gear built for year-round utility.',
            categorySpecifics: {
              category: 'ecommerce',
              productCategories: 'Commuter Backpacks, Bike Slings, Travel Duffels, Modular Packing Cubes',
              shippingCoverage: 'Tracked shipping across the US, Canada, EU, and UK',
            },
          }),
        },
      ];

      const outDir = path.resolve(
        process.cwd(),
        process.env.FRESH_AUDIT_OUT_DIR || 'PHASE5-REPORTS/visual-audit/fresh-generations'
      );
      const evidencePath = path.join(outDir, 'generation-evidence.json');
      const existingSucceededByKey = new Map<string, Record<string, unknown>>();
      if (process.env.FRESH_AUDIT_RESUME_EXISTING === 'true' && fs.existsSync(evidencePath)) {
        const prev = JSON.parse(fs.readFileSync(evidencePath, 'utf8')) as {
          generations?: Array<Record<string, unknown>>;
        };
        for (const g of prev.generations ?? []) {
          if (g.success === true && typeof g.key === 'string') {
            existingSucceededByKey.set(g.key, g);
          }
        }
      }

      const results: Array<Record<string, unknown>> = [];

      let generatedIndex = 0;
      for (const item of profiles) {
        const preserved = existingSucceededByKey.get(item.key);
        if (preserved) {
          results.push(preserved);
          continue;
        }
        if (generatedIndex > 0) {
          await new Promise((r) => setTimeout(r, 45_000));
        }
        generatedIndex += 1;
        const balanceBefore = (await workspaceStore.getCreditSummary(testUser.userId)).account?.balance ?? 0;
        const startedAtIso = new Date().toISOString();
        try {
          const buildRes = await runPhase3BuildGeneration({
            userId: testUser.userId,
            profile: item.profile,
            projectName: item.projectName,
            mode: 'ai',
            allowStaticFallback: false,
            retryPolicy: {
              maxRetries: 4,
              baseDelayMs: 2_000,
              maxDelayMs: 65_000,
              perAttemptTimeoutMs: 60_000,
              totalDeadlineMs: 360_000,
            },
            workspaceRepo: workspaceStore,
            accountingRepo: accountingStore,
          });

          const usages = await accountingStore.listRunUsageEvents(buildRes.generationRunId);
          const costs = await accountingStore.listRunCostEvents(buildRes.generationRunId);
          const stageEvents = await accountingStore.listRunStageEvents(buildRes.generationRunId);
          const runRecord = await accountingStore.getRunById(buildRes.generationRunId);
          const balanceAfter = (await workspaceStore.getCreditSummary(testUser.userId)).account?.balance ?? 0;

          results.push({
            key: item.key,
            success: true,
            fallbackOccurred: buildRes.mode === 'static_fallback',
            startedAt: startedAtIso,
            projectId: buildRes.project.id,
            projectName: buildRes.project.name,
            businessCategory: item.profile.businessCategory,
            archetype: item.profile.inferredArchetype,
            operatingModels: item.profile.operatingModels,
            primaryGoal: item.profile.primaryGoal,
            businessProfileId: buildRes.document.businessProfileId,
            generationRunId: buildRes.generationRunId,
            revisionId: buildRes.revision.id,
            runState: runRecord?.state ?? buildRes.status,
            creditsBefore: balanceBefore,
            creditsCharged: buildRes.creditsCharged,
            creditsAfter: balanceAfter,
            durationMs: buildRes.document.generation.durationMs ?? null,
            completeness: buildRes.completeness,
            warnings: buildRes.warnings,
            modelsUsedByStage: usages.reduce<Record<string, string[]>>((acc, u) => {
              acc[u.stage] = acc[u.stage] || [];
              if (!acc[u.stage].includes(u.modelId)) acc[u.stage].push(u.modelId);
              return acc;
            }, {}),
            requestCount: usages.length,
            retryCount: usages.filter((u) => u.attemptNumber > 1).length,
            usageTotals: {
              inputTokens: usages.reduce((s, u) => s + (u.promptTokens ?? 0), 0),
              outputTokens: usages.reduce((s, u) => s + (u.candidatesTokens ?? 0), 0),
              thinkingTokens: usages.reduce((s, u) => s + (u.thoughtsTokens ?? 0), 0),
              totalTokens: usages.reduce((s, u) => s + (u.totalTokens ?? 0), 0),
            },
            providerCostUsdTotal: costs.reduce((s, c) => s + Number(c.totalKnownCostUsd ?? 0), 0),
            usages,
            costs,
            stageEvents,
            profile: item.profile,
            document: buildRes.document,
          });
        } catch (err: unknown) {
          const balanceAfter = (await workspaceStore.getCreditSummary(testUser.userId)).account?.balance ?? 0;
          const runMap = (accountingStore as unknown as { runs: Map<string, { id: string; userId: string | null; state: string }> }).runs;
          const allRuns = Array.from(runMap.values()).filter(
            (r) => r.userId === testUser.userId && !results.some((prev) => prev.generationRunId === r.id)
          );
          const lastRun = allRuns[allRuns.length - 1];
          const usages = lastRun ? await accountingStore.listRunUsageEvents(lastRun.id) : [];
          const costs = lastRun ? await accountingStore.listRunCostEvents(lastRun.id) : [];
          results.push({
            key: item.key,
            success: false,
            fallbackOccurred: false,
            startedAt: startedAtIso,
            error: err instanceof Error ? err.message : String(err),
            errorDetails: err && typeof err === 'object' ? { ...(err as Record<string, unknown>) } : undefined,
            generationRunId: lastRun?.id ?? null,
            runState: lastRun?.state ?? null,
            creditsBefore: balanceBefore,
            creditsCharged: 0,
            creditsAfter: balanceAfter,
            requestCount: usages.length,
            retryCount: usages.filter((u) => u.attemptNumber > 1).length,
            usages,
            costs,
          });
        }
      }

      fs.mkdirSync(outDir, { recursive: true });
      const creditLedger = await workspaceStore.getCreditSummary(testUser.userId);

      fs.writeFileSync(
        evidencePath,
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            auditModelOverride: {
              stage1: routing.assignments.stage1_understanding.modelId,
              stage2: routing.assignments.stage2_prompt_synthesis.modelId,
              stage3: routing.assignments.stage3_site_planning.modelId,
              stage4: routing.assignments.stage4_section_generation.modelId,
              repair: routing.assignments.repair.modelId,
              temporaryAuditOnly: true,
            },
            configCheck,
            routingAssignments: routing.assignments,
            testUserEmail: testEmail,
            creditSummary: creditLedger,
            generations: results,
          },
          null,
          2
        ),
        'utf8'
      );

      const succeededCount = results.filter((r) => r.success === true).length;
      console.log(`Fresh Gemini generations completed: ${succeededCount}/3 succeeded.`);
      expect(succeededCount).toBe(3);
    },
    900_000
  );
});
