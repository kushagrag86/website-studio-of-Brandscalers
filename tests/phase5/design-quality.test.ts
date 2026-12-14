import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildCanonicalNavLinksForPlan,
  buildStage2Prompts,
  buildStage3Prompts,
  buildStage4SectionPrompts,
  runPhase3BuildGeneration,
} from '../../src/engine/generation/phase3-pipeline';
import {
  findSectionContentLeakErrors,
  formatCanonicalNavLabel,
  resolvePlanningBlueprint,
} from '../../src/engine/generation/planning-blueprints';
import { validateWebsiteCompleteness } from '../../src/engine/generation/completeness-gate';
import { buildStaticFallbackWebsiteDocument } from '../../src/engine/generation/static-fallback';
import { BusinessProfileSchema, type BusinessProfile } from '../../src/engine/schemas/business-profile';
import { ArchetypeEnum } from '../../src/engine/schemas/inference';
import type { WebsiteDocument } from '../../src/engine/schemas/website-document';
import { WebsiteRenderer } from '../../src/engine/renderer/WebsiteRenderer';
import { HeroSplit } from '../../src/engine/renderer/components/HeroSplit';
import { FeatureRow } from '../../src/engine/renderer/components/FeatureRow';
import { CallToAction } from '../../src/engine/renderer/components/CallToAction';
import { SiteFooter } from '../../src/engine/renderer/components/SiteFooter';
import { SiteHeader } from '../../src/engine/renderer/components/SiteHeader';
import { LocalMemoryWorkspaceStore } from '../../src/lib/persistence/local-memory-store';
import { LocalMemoryGenerationAccountingStore } from '../../src/lib/persistence/generation-store';
import { createDeterministicPhase3MockTransport } from '../phase3/mock-transport';

function makeProfile(overrides: Partial<BusinessProfile> & { businessName: string; businessType: string }): BusinessProfile {
  return BusinessProfileSchema.parse({
    schemaVersion: '1.0',
    primaryGoal: 'enquiries',
    targetAudience: 'Local and regional customers',
    servicesOrProducts: [
      { id: 'item-1', name: 'Core Offering', description: 'Verified customer offering.', source: 'user' },
    ],
    differentiators: ['Direct customer support'],
    preferredDesignDirection: 'choose_for_me',
    requiredPages: ['home', 'about', 'services', 'contact'],
    contactMethod: 'form',
    contact: {
      email: 'hello@business.example.test',
    },
    assets: [],
    businessDescription: 'Customer business description.',
    ...overrides,
  });
}

describe('Phase 5: Professional Website Design Quality & Business Accuracy', () => {
  it('assigns distinct planning blueprints, presets, and homepage section compositions across unrelated industries and all 14 archetypes', () => {
    const restaurantProfile = makeProfile({
      businessName: 'Hearth & Rye Kitchen',
      businessCategory: 'Restaurant / Cafe',
      inferredArchetype: 'restaurant',
      businessType: 'Wood-fired Mediterranean kitchen & bakery',
      operatingModels: ['physical_storefront', 'appointment_based'],
      conversionObjectives: ['store_visit', 'calls'],
      preferredDesignDirection: 'editorial',
      contact: { phone: '+15035550111', address: '12 Oak St', hours: 'Wed-Sun 8am-9pm' },
    });
    const clinicProfile = makeProfile({
      businessName: 'Harborview Physio',
      businessCategory: 'Healthcare',
      inferredArchetype: 'healthcare',
      businessType: 'Outpatient orthopedic physical therapy clinic',
      operatingModels: ['appointment_based', 'direct_phone'],
      conversionObjectives: ['calls', 'enquiries'],
      preferredDesignDirection: 'local-service',
      contact: { phone: '+12065550222', address: '200 Harbor Ave', hours: 'Mon-Fri 8am-6pm' },
    });
    const ecommerceProfile = makeProfile({
      businessName: 'Kestrel Carry Co.',
      businessCategory: 'Ecommerce',
      inferredArchetype: 'ecommerce',
      businessType: 'Waterproof commuter packs and travel gear',
      operatingModels: ['online_store_checkout'],
      conversionObjectives: ['online_orders', 'catalogue'],
      preferredDesignDirection: 'modern',
      contact: { whatsapp: '+14155550333', email: 'gear@kestrel.example.test' },
    });

    const rBp = resolvePlanningBlueprint(restaurantProfile);
    const cBp = resolvePlanningBlueprint(clinicProfile);
    const eBp = resolvePlanningBlueprint(ecommerceProfile);

    expect(new Set([rBp.recommendedPreset, cBp.recommendedPreset, eBp.recommendedPreset]).size).toBe(3);
    expect(rBp.homeBodySections).not.toEqual(eBp.homeBodySections);
    expect(rBp.homeHeroSection).toBe('hero-centered');
    expect(cBp.homeHeroSection).toBe('hero-split');
    expect(rBp.homeBodySections).toContain('service-grid');
    expect(rBp.homeBodySections).toContain('location-hours');
    expect(eBp.homeBodySections).toContain('service-grid');
    expect(eBp.homeBodySections).toContain('faq-accordion');

    // Verify all 14 Phase 4 archetypes resolve cleanly without falling back to empty plans
    for (const arch of ArchetypeEnum.options) {
      const bp = resolvePlanningBlueprint(
        makeProfile({
          businessName: `Test ${arch}`,
          inferredArchetype: arch,
          businessType: `Real ${arch} business`,
        })
      );
      expect(bp.archetype).toBe(arch);
      expect(bp.homeBodySections.length).toBeGreaterThanOrEqual(2);
      expect(bp.recommendedPreset.length).toBeGreaterThan(0);
    }

    // Verify Stage 2 and Stage 3 prompts carry business-specific directives
    const s2 = buildStage2Prompts(ecommerceProfile, {
      schemaVersion: '1.0',
      businessName: ecommerceProfile.businessName,
      category: 'ecommerce',
      operatingModel: 'online_store',
      primaryGoal: 'catalogue',
      targetAudience: ecommerceProfile.targetAudience || 'Commuters and travelers',
      coreOfferings: ['Rolltop Pack'],
      verifiedFacts: {
        businessName: ecommerceProfile.businessName,
        category: 'ecommerce',
        whatsapp: '+14155550333',
        email: 'gear@kestrel.example.test',
        proofPoints: [],
        differentiators: [],
      },
      missingInformation: [],
      unsupportedGoalsOrIntegrations: [],
      designFamily: 'modern',
      requiredPages: ['home', 'about', 'services', 'contact'],
      recommendedTone: 'Direct and technical',
    });
    expect(s2.system).toContain('Modern commerce');
    expect(s2.system).toContain('NEVER use whatsapp number');
  });

  it('adapts site structure within the same industry when operating model and conversion objectives change', () => {
    const dineInRestaurant = resolvePlanningBlueprint(
      makeProfile({
        businessName: 'Bistro Elm',
        inferredArchetype: 'restaurant',
        businessType: 'Sit-down restaurant',
        operatingModels: ['physical_storefront', 'appointment_based'],
        conversionObjectives: ['store_visit', 'bookings_external'],
        contact: { address: '55 Main St', hours: 'Tue-Sun 5pm-10pm', phone: '+15035550111' },
      })
    );
    const whatsappTakeawayRestaurant = resolvePlanningBlueprint(
      makeProfile({
        businessName: 'QuickBowl Kitchen',
        inferredArchetype: 'restaurant',
        businessType: 'Delivery and WhatsApp takeaway kitchen',
        operatingModels: ['whatsapp_ordering'],
        conversionObjectives: ['whatsapp'],
        contact: { whatsapp: '+15035550199' },
      })
    );
    expect(dineInRestaurant.homeHeroSection).toBe('hero-centered');
    expect(dineInRestaurant.homeBodySections).toContain('location-hours');
    expect(whatsappTakeawayRestaurant.homeHeroSection).toBe('hero-split');
    expect(whatsappTakeawayRestaurant.homeBodySections).not.toContain('location-hours');

    const checkoutEcommerce = resolvePlanningBlueprint(
      makeProfile({
        businessName: 'Apex Packs',
        inferredArchetype: 'ecommerce',
        businessType: 'Online carry gear store',
        operatingModels: ['online_store_checkout'],
        conversionObjectives: ['online_orders'],
      })
    );
    const catalogueWhatsappStore = resolvePlanningBlueprint(
      makeProfile({
        businessName: 'Studio Objects',
        inferredArchetype: 'ecommerce',
        businessType: 'Showroom product catalogue',
        operatingModels: ['catalogue_without_checkout', 'whatsapp_ordering'],
        conversionObjectives: ['catalogue', 'whatsapp'],
      })
    );
    expect(checkoutEcommerce.recommendedPreset).toBe('Modern commerce');
    expect(catalogueWhatsappStore.recommendedPreset).toBe('Corporate navy');
    expect(checkoutEcommerce.homeHeroSection).not.toBe(catalogueWhatsappStore.homeHeroSection);
  });

  it('never renders wireframe placeholder boxes when images are absent, and removes internal studio jargon and lock icons', () => {
    const heroNoMediaHtml = renderToString(
      React.createElement(HeroSplit, {
        props: {
          eyebrow: 'Orthopedic Care',
          title: 'Structured Injury Rehabilitation',
          lead: 'Evidence-based physical therapy in Seattle.',
          primaryCta: { label: 'Call Clinic', type: 'tel', target: '+12065550188', style: 'primary' },
          secondaryCta: { label: 'Services', type: 'internal-link', target: 'services', style: 'outline' },
          badgeText: 'Private 45-Minute Suites',
          stats: [{ value: '1:1', label: 'Clinician Attention' }],
        },
        onNavigate: () => {},
      })
    );
    expect(heroNoMediaHtml).not.toContain('[Featured Business Image]');
    expect(heroNoMediaHtml).toContain('Private 45-Minute Suites');
    expect(heroNoMediaHtml).toContain('Clinician Attention');

    const featureNoMediaHtml = renderToString(
      React.createElement(FeatureRow, {
        props: {
          title: 'Daily Fermentation Craft',
          description: 'Stoneground grains milled locally.',
          bullets: ['72-hour sourdough', 'Wood-fired oven'],
          mediaPosition: 'right',
        },
        onNavigate: () => {},
      })
    );
    expect(featureNoMediaHtml).not.toContain('[Feature Image]');
    expect(featureNoMediaHtml).toContain('72-hour sourdough');

    const ctaHtml = renderToString(
      React.createElement(CallToAction, {
        props: {
          title: 'Book Your Evaluation',
          description: 'Same-week consultations available.',
          primaryCta: { label: 'Call Now', type: 'tel', target: '+12065550188', style: 'primary' },
          reassuranceNote: 'Mon-Fri 7:30 AM - 6:00 PM',
        },
        onNavigate: () => {},
      })
    );
    expect(ctaHtml).not.toContain('🔒');
    expect(ctaHtml).toContain('Mon-Fri 7:30 AM - 6:00 PM');

    const footerHtml = renderToString(
      React.createElement(SiteFooter, {
        props: {
          businessName: 'Harborview Clinic',
          copyrightYear: 2026,
          links: [{ label: 'Home', slug: 'home' }],
          demoNotice: 'Generated by Website Studio 2.0 Vertical Slice',
        },
        onNavigate: () => {},
      })
    );
    expect(footerHtml).not.toContain('Website Studio 2.0');
    expect(footerHtml).not.toContain('Vertical Slice');
    expect(footerHtml).not.toContain('Isolated Architecture');
  });

  it('renders uploaded customer AssetReference images with safe content routes and alt attributes', () => {
    const assetId = '11111111-1111-4111-8111-111111111111';
    const logoAssetId = '22222222-2222-4222-8222-222222222222';

    const hdrHtml = renderToString(
      React.createElement(SiteHeader, {
        props: {
          businessName: 'Saffron & Crumb',
          logoAsset: { assetId: logoAssetId, role: 'logo', alt: 'Saffron logo', objectPosition: 'center' },
          navLinks: [{ label: 'Home', slug: 'home' }],
          phone: '+15035550142',
          cta: { label: 'Reserve', type: 'tel', target: '+15035550142', style: 'primary' },
        },
        activeSlug: 'home',
        onNavigate: () => {},
      })
    );
    expect(hdrHtml).toContain(`/api/assets/${logoAssetId}/content?variant=thumb`);
    expect(hdrHtml).toContain('alt="Saffron logo"');
    expect(hdrHtml).toContain('hdr-actions');
    expect(hdrHtml).toContain('hdr-cta');

    const heroWithAssetHtml = renderToString(
      React.createElement(HeroSplit, {
        props: {
          title: 'Wood-Fired Craft',
          lead: 'Freshly baked every morning.',
          primaryCta: { label: 'View Menu', type: 'internal-link', target: 'menu', style: 'primary' },
          mediaAsset: { assetId, role: 'hero', alt: 'Wood-fired flatbread oven', objectPosition: 'top' },
        },
        onNavigate: () => {},
      })
    );
    expect(heroWithAssetHtml).toContain(`/api/assets/${assetId}/content?variant=web`);
    expect(heroWithAssetHtml).toContain('alt="Wood-fired flatbread oven"');
    expect(heroWithAssetHtml).toContain('object-position:top');
  });

  it('rejects planning instruction headings, internal jargon, nav drift, and fabricated phone fields', async () => {
    expect(
      findSectionContentLeakErrors('hero-centered', {
        title: 'Share the story of slow food craft and courtyard dining',
        lead: 'Fresh plates.',
      }).length
    ).toBeGreaterThan(0);

    expect(
      findSectionContentLeakErrors('site-footer', {
        businessName: 'Acme',
        demoNotice: 'Built with Website Studio 2.0 Vertical Slice',
      }).length
    ).toBeGreaterThan(0);

    const whatsappOnlyProfile = makeProfile({
      businessName: 'Kestrel Outdoor Carry Co.',
      inferredArchetype: 'ecommerce',
      businessType: 'Weatherproof outdoor bags',
      operatingModels: ['whatsapp_ordering'],
      conversionObjectives: ['whatsapp'],
      contact: { whatsapp: '+14155550199', email: 'gear@kestrel.example.test' },
    });

    const baseDoc = buildStaticFallbackWebsiteDocument({
      projectId: 'proj-accuracy-test',
      profile: whatsappOnlyProfile,
    });

    // Inject fabricated voice phone into site-header AND planning leak into about H1 AND drifted navLinks
    const dirtyDoc: WebsiteDocument = structuredClone(baseDoc);
    (dirtyDoc.pages[0].sections[0].props as Record<string, unknown>).phone = '+14155550199';
    (dirtyDoc.pages[1].sections[0].props as Record<string, unknown>).navLinks = [
      { label: 'About Our Long History', slug: 'about' },
      { label: 'Home', slug: 'home' },
      { label: 'Services', slug: 'services' },
      { label: 'Contact', slug: 'contact' },
    ];
    const aboutHero = dirtyDoc.pages[1].sections.find((s) => s.type === 'hero-centered' || s.type === 'hero-split');
    if (aboutHero) {
      (aboutHero.props as Record<string, unknown>).title = 'Share the story of our workshop';
    }

    const completeness = await validateWebsiteCompleteness({
      document: dirtyDoc,
      profile: whatsappOnlyProfile,
      skipSsrRender: true,
    });
    expect(completeness.passed).toBe(false);
    expect(completeness.blockers.some((b) => b.includes('drifts in labels or order'))).toBe(true);
    expect(completeness.blockers.some((b) => b.includes('unconverted planning instruction'))).toBe(true);
    expect(completeness.blockers.some((b) => b.includes('supplied no voice phone'))).toBe(true);
  });

  it('deterministically pins canonical navigation links and repairs leaked planning headings during Phase 3 generation', async () => {
    const workspace = new LocalMemoryWorkspaceStore();
    const accounting = new LocalMemoryGenerationAccountingStore();
    const userId = '22222222-2222-4222-8222-222222222222';
    await workspace.provisionInitialCredits(userId);

    const profile = makeProfile({
      businessName: 'Kestrel Carry Co.',
      inferredArchetype: 'ecommerce',
      businessType: 'Technical carry gear',
      operatingModels: ['catalogue_without_checkout', 'whatsapp_ordering'],
      conversionObjectives: ['catalogue', 'whatsapp'],
      requiredPages: ['home', 'products', 'services', 'about', 'contact'],
      contact: { whatsapp: '+14155550199', email: 'gear@kestrel.example.test' },
    });

    expect(formatCanonicalNavLabel('products', 'Weatherproof Packs & Travel Gear')).toBe('Products');
    expect(
      buildCanonicalNavLinksForPlan({
        schemaVersion: '1.0',
        businessSummary: 'Kestrel outdoor packs summary.',
        primaryGoal: 'catalogue',
        designFamily: 'modern',
        preset: 'Modern commerce',
        rationale: 'Clear catalogue layout',
        warnings: [],
        pages: [
          {
            slug: 'home',
            title: 'Welcome to Kestrel Outdoor Carry Co.',
            purpose: 'Home',
            primaryCta: { label: 'Browse', actionType: 'internal-link', target: 'products' },
            sections: [{ id: 'h1', type: 'site-header', purpose: 'Nav' }],
          },
          {
            slug: 'products',
            title: 'Weatherproof Packs & Modular Gear Catalog',
            purpose: 'Products',
            primaryCta: { label: 'Browse', actionType: 'internal-link', target: 'products' },
            sections: [{ id: 'p1', type: 'site-header', purpose: 'Nav' }],
          },
          {
            slug: 'about',
            title: 'About Our Denver Workshop',
            purpose: 'About',
            primaryCta: { label: 'Contact', actionType: 'internal-link', target: 'contact' },
            sections: [{ id: 'a1', type: 'site-header', purpose: 'Nav' }],
          },
          {
            slug: 'services',
            title: 'Warranty, Care & Consultations',
            purpose: 'Services',
            primaryCta: { label: 'Contact', actionType: 'internal-link', target: 'contact' },
            sections: [{ id: 's1', type: 'site-header', purpose: 'Nav' }],
          },
          {
            slug: 'contact',
            title: 'Get in Touch With Kestrel',
            purpose: 'Contact',
            primaryCta: { label: 'Contact', actionType: 'internal-link', target: 'contact' },
            sections: [{ id: 'c1', type: 'site-header', purpose: 'Nav' }],
          },
        ],
      }).map((l) => l.label)
    ).toEqual(['Home', 'Products', 'About', 'Services', 'Contact']);

    let leakedOnce = true;
    const transport = createDeterministicPhase3MockTransport({
      onExecute: async (req) => {
        if (req.stage === 'stage4_section_generation' && leakedOnce) {
          const parsed = JSON.parse(req.prompt) as {
            sectionType?: string;
            pageSlug?: string;
            sectionId?: string;
          };
          if (parsed.sectionType === 'hero-split' || parsed.sectionType === 'hero-centered') {
            leakedOnce = false;
            return {
              rawText: JSON.stringify({
                sectionId: parsed.sectionId,
                type: parsed.sectionType,
                props: {
                  title: 'Share the story of technical commuter carry',
                  lead: 'Engineered packs for daily commutes.',
                  primaryCta: { label: 'Browse Products', type: 'internal-link', target: 'products', style: 'primary' },
                },
              }),
              httpStatus: 200,
              usageSource: 'provider_reported',
              usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 30, totalTokenCount: 130 },
            };
          }
        }
        return null;
      },
    });

    const result = await runPhase3BuildGeneration({
      userId,
      profile,
      idempotencyKey: 'design-quality-repair-check',
      transport,
      workspaceRepo: workspace,
      accountingRepo: accounting,
    });

    expect(result.status).toBe('SUCCEEDED');
    const navSignatures = new Set(
      result.document.pages.map((p) => {
        const hdr = p.sections.find((s) => s.type === 'site-header');
        return JSON.stringify((hdr?.props as { navLinks?: unknown })?.navLinks);
      })
    );
    expect(navSignatures.size).toBe(1);

    const renderedHome = renderToString(
      React.createElement(WebsiteRenderer, { document: result.document, initialSlug: 'home' })
    );
    expect(renderedHome).not.toContain('Share the story of');
    expect(renderedHome).not.toContain('[Featured Business Image]');
    expect(renderedHome).not.toContain('Vertical Slice');
  });

  it('preserves mobile primary button sizing separation and true 1440px preview bounds', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/styles/builder-ui.css'), 'utf8');
    const pageTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/app/page.tsx'), 'utf8');

    expect(css).toContain('.hdr-bar .btn.btn-primary');
    expect(css).toContain('overflow-x: clip');
    expect(css).toContain('flex-shrink: 0');
    expect(pageTsx).toContain("viewport === '1440' ? '1440px' : viewportWidth");
  });
});
