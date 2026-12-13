import type {
  GeminiStageAttemptRawResult,
  GeminiStageRequest,
  GeminiStageTransport,
} from '../../src/engine/generation/retry-policy';
import { buildStaticFallbackWebsiteDocument } from '../../src/engine/generation/static-fallback';
import type { BusinessProfile } from '../../src/engine/schemas/business-profile';

/**
 * Deterministic offline transport mimicking realistic Google Gemini structured JSON outputs
 * for Stages 1..4, repair, and section edits with explicit provider usage metadata.
 */
export function createDeterministicPhase3MockTransport(options?: {
  onExecute?: (request: GeminiStageRequest) => GeminiStageAttemptRawResult | null | Promise<GeminiStageAttemptRawResult | null>;
}): GeminiStageTransport {
  let cachedProfile: BusinessProfile | null = null;
  let cachedFallbackDoc: ReturnType<typeof buildStaticFallbackWebsiteDocument> | null = null;

  return {
    async execute(request: GeminiStageRequest): Promise<GeminiStageAttemptRawResult> {
      if (options?.onExecute) {
        const custom = await options.onExecute(request);
        if (custom !== null) {
          return custom;
        }
      }

      const parsedPrompt = JSON.parse(request.prompt) as Record<string, unknown>;

      if (request.stage === 'stage1_understanding') {
        const profile = parsedPrompt.profile as BusinessProfile;
        cachedProfile = profile;
        cachedFallbackDoc = buildStaticFallbackWebsiteDocument({
          projectId: 'mock-project',
          profile,
        });

        const payload = {
          schemaVersion: '1.0',
          businessName: profile.businessName,
          category: profile.categorySpecifics?.category || 'local-service',
          operatingModel: 'appointment_clinic',
          primaryGoal: profile.primaryGoal,
          targetAudience: profile.targetAudience || 'Local customers',
          coreOfferings: profile.servicesOrProducts.map((s) => s.name),
          verifiedFacts: {
            businessName: profile.businessName,
            category: profile.categorySpecifics?.category || profile.businessType,
            ...(profile.location ? { location: profile.location } : {}),
            ...(profile.contact?.address ? { address: profile.contact.address } : {}),
            ...(profile.contact?.phone ? { phone: profile.contact.phone } : {}),
            ...(profile.contact?.email ? { email: profile.contact.email } : {}),
            ...(profile.contact?.whatsapp ? { whatsapp: profile.contact.whatsapp } : {}),
            ...(profile.contact?.hours ? { hours: profile.contact.hours } : {}),
            proofPoints: profile.proofPoints || [],
            differentiators: profile.differentiators || [],
          },
          missingInformation: [],
          unsupportedGoalsOrIntegrations: [],
          designFamily: cachedFallbackDoc.design.family,
          requiredPages: ['home', 'about', 'services', 'contact'],
          recommendedTone: 'Clear, grounded, customer-focused',
        };

        return {
          rawText: JSON.stringify(payload),
          httpStatus: 200,
          usageSource: 'provider_reported',
          usageMetadata: {
            promptTokenCount: 410,
            candidatesTokenCount: 185,
            thoughtsTokenCount: 64,
            cachedContentTokenCount: 0,
            totalTokenCount: 659,
          },
        };
      }

      if (request.stage === 'stage2_prompt_synthesis') {
        const understanding = parsedPrompt.understanding as {
          businessName: string;
          requiredPages: string[];
          designFamily: 'local-service' | 'editorial' | 'modern' | 'creative';
        };
        const contact = (parsedPrompt.verifiedContact || {}) as {
          phone?: string;
          email?: string;
        };

        const primaryCta = contact.phone
          ? { label: 'Call Clinic', actionType: 'tel', target: contact.phone }
          : { label: 'Get in Touch', actionType: 'internal-link', target: 'contact' };

        const payload = {
          schemaVersion: '1.0',
          businessSummary: `${understanding.businessName} provides verified customer services with clear booking and contact pathways.`,
          positioningStatement: `Trusted services tailored for ${understanding.businessName} customers.`,
          brandVoice: 'Warm, transparent, factual',
          primaryCta,
          visualDirection: {
            family: understanding.designFamily,
            preset: cachedFallbackDoc?.design.preset || 'Warm clinic',
            layoutGuidance: 'Balanced multi-section clarity with strong navigation.',
          },
          pageBriefs: understanding.requiredPages.map((slug) => ({
            slug,
            title: slug.charAt(0).toUpperCase() + slug.slice(1),
            objective: `Present verified ${slug} details cleanly.`,
            keyPoints: ['Verified services', 'Clear primary action'],
            ctaGuidance: primaryCta.label,
          })),
          antiFabricationDirectives: ['Use only supplied facts and user assets'],
        };

        return {
          rawText: JSON.stringify(payload),
          httpStatus: 200,
          usageSource: 'provider_reported',
          usageMetadata: {
            promptTokenCount: 520,
            candidatesTokenCount: 240,
            thoughtsTokenCount: 80,
            cachedContentTokenCount: 0,
            totalTokenCount: 840,
          },
        };
      }

      if (request.stage === 'stage3_site_planning') {
        const profileFromPlanPrompt =
          (parsedPrompt.profile as BusinessProfile | undefined) || cachedProfile;
        const doc =
          cachedFallbackDoc ??
          (profileFromPlanPrompt
            ? buildStaticFallbackWebsiteDocument({
                projectId: 'mock-project',
                profile: profileFromPlanPrompt,
              })
            : null);

        if (!doc) {
          throw new Error('Mock transport missing site-plan profile context.');
        }

        const primaryGoal = profileFromPlanPrompt?.primaryGoal || 'enquiries';
        const phone = profileFromPlanPrompt?.contact?.phone;
        const ctaTarget = phone
          ? { label: 'Call Now', actionType: 'tel', target: phone }
          : { label: 'Contact Us', actionType: 'internal-link', target: 'contact' };

        const payload = {
          schemaVersion: '1.0',
          businessSummary: `${doc.pages[0]?.seo.description || 'Verified customer business website overview.'}`,
          primaryGoal,
          designFamily: doc.design.family,
          preset: doc.design.preset,
          rationale: 'Structured 4-page architecture aligned to verified business details.',
          pages: doc.pages.map((p) => ({
            slug: p.slug,
            title: p.title,
            purpose: p.purpose,
            primaryCta: ctaTarget,
            sections: p.sections.map((s) => ({
              id: s.id,
              type: s.type,
              purpose: `${s.type} for ${p.slug}`,
            })),
          })),
          warnings: [],
        };

        return {
          rawText: JSON.stringify(payload),
          httpStatus: 200,
          usageSource: 'provider_reported',
          usageMetadata: {
            promptTokenCount: 640,
            candidatesTokenCount: 310,
            thoughtsTokenCount: 20,
            cachedContentTokenCount: 0,
            totalTokenCount: 970,
          },
        };
      }

      if (request.stage === 'stage4_section_generation' || request.stage === 'repair') {
        const pageSlug = String(parsedPrompt.pageSlug || 'home');
        const sectionId = String(parsedPrompt.sectionId || '');
        const docPage = cachedFallbackDoc?.pages.find((p) => p.slug === pageSlug);
        const matched = docPage?.sections.find((s) => s.id === sectionId);
        if (!matched) {
          throw new Error(`Mock transport could not locate section ${pageSlug}:${sectionId}`);
        }

        return {
          rawText: JSON.stringify({
            sectionId: matched.id,
            type: matched.type,
            props: matched.props,
          }),
          httpStatus: 200,
          usageSource: 'provider_reported',
          usageMetadata: {
            promptTokenCount: 290,
            candidatesTokenCount: 145,
            thoughtsTokenCount: 0,
            cachedContentTokenCount: 0,
            totalTokenCount: 435,
          },
        };
      }

      if (request.stage === 'edit') {
        const currentSection = parsedPrompt.currentSection as {
          type: string;
          props: Record<string, unknown>;
        };
        const updatedProps = { ...currentSection.props };
        if (typeof updatedProps.title === 'string') {
          updatedProps.title = `${updatedProps.title} — Updated`;
        } else if (typeof updatedProps.heading === 'string') {
          updatedProps.heading = `${updatedProps.heading} — Updated`;
        }
        return {
          rawText: JSON.stringify({
            props: updatedProps,
            summary: 'Updated heading copy cleanly per user instruction.',
          }),
          httpStatus: 200,
          usageSource: 'provider_reported',
          usageMetadata: {
            promptTokenCount: 320,
            candidatesTokenCount: 95,
            thoughtsTokenCount: 10,
            cachedContentTokenCount: 0,
            totalTokenCount: 425,
          },
        };
      }

      throw new Error(`Unhandled mock transport stage: ${request.stage}`);
    },
  };
}
