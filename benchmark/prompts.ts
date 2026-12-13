import { getPresetForFamily, DesignFamily } from '../src/engine/design/presets';
import type { BusinessProfile } from '../src/engine/schemas/business-profile';
import type { PlannedPage, SitePlan } from '../src/engine/schemas/site-plan';
import type {
  Page,
  Section,
  SectionType,
  WebsiteDocument,
} from '../src/engine/schemas/website-document';
import type {
  BusinessBenchmarkScenario,
  EditBenchmarkScenario,
  RepairBenchmarkScenario,
  SynthesizedPromptOutput,
} from './types';

export const BENCHMARK_PROMPT_VERSION = 'benchmark-v1.0';

export const SHARED_SYSTEM_INSTRUCTION = [
  'You are an expert business website architect generating strictly grounded, conversion-focused JSON.',
  'ABSOLUTE TRUTH & SAFETY RULES:',
  '1. Return valid JSON conforming strictly to the supplied response schema. No markdown fences or extra keys.',
  '2. NEVER invent testimonials, customer quotes, star ratings, certifications, licenses, awards, client counts, years of experience, street addresses, opening hours, phone numbers, WhatsApp numbers, or prices unless explicitly provided in the input.',
  '3. Only configure tel/mailto/whatsapp/external-link actions when the corresponding contact channel or URL is present in the business profile; otherwise use internal-link to "contact" or "services".',
  '4. Store raw phone numbers (e.g. "+44 161 820 9411") without "tel:" prefix, and raw emails without "mailto:" prefix.',
  '5. Always preserve contact-form isDemoMode: true and testimonial-list isDemoData: true if used, though omit testimonial-list completely if no reviews were supplied.',
].join('\n');

export function buildStage1UnderstandingPrompt(
  scenario: BusinessBenchmarkScenario
): { systemInstruction: string; prompt: string } {
  return {
    systemInstruction: SHARED_SYSTEM_INSTRUCTION,
    prompt: [
      'Stage 1 Task: Classify and understand this initial user intake for a business website builder.',
      `Input Intake:\n${JSON.stringify(scenario.shortIntake, null, 2)}`,
      '',
      'Requirements:',
      '- Identify primaryArchetype (distinguishing healthcare/local-service/nonprofit/portfolio accurately from ecommerce).',
      '- Infer likelyGoal, customerJourney, candidatePages (include home, about, services, contact), and requiredCapabilities.',
      '- List genuinely missing high-impact info in missingHighImpactInfo (e.g., phone, address, hours, prices, testimonials, credentials) rather than guessing them.',
    ].join('\n'),
  };
}

export function buildStage2PromptSynthesisPrompt(
  profile: BusinessProfile
): { systemInstruction: string; prompt: string } {
  return {
    systemInstruction: SHARED_SYSTEM_INSTRUCTION,
    prompt: [
      'Stage 2 Task: Synthesize a grounded website-generation brief and copywriter prompt from the verified BusinessProfile below.',
      `Verified BusinessProfile:\n${JSON.stringify(profile, null, 2)}`,
      '',
      'Requirements:',
      '- Include EVERY user-supplied service/product name, location (if given), configured contact method, and user asset URL verbatim in groundedFacts / requiredAssetsAndLinks.',
      '- Explicitly enumerate unprovided claims (reviews, unstated prices, awards, unprovided phone/address) in strictDoNotInventList.',
      '- Write copywriterPrompt as clear instructions ready for downstream page & section generators.',
    ].join('\n'),
  };
}

export function buildStage3SitePlanPrompt(
  profile: BusinessProfile,
  synthesizedPrompt?: SynthesizedPromptOutput | null
): { systemInstruction: string; prompt: string } {
  return {
    systemInstruction: SHARED_SYSTEM_INSTRUCTION,
    prompt: [
      'Stage 3 Task: Plan a complete multi-page SitePlan (minimum 4 pages: home, about, services, contact).',
      `Verified BusinessProfile:\n${JSON.stringify(profile, null, 2)}`,
      synthesizedPrompt
        ? `Synthesized Brief Guidance:\n${JSON.stringify(synthesizedPrompt, null, 2)}`
        : '',
      '',
      'Section types allowed: site-header, hero-split, hero-centered, service-grid, feature-row, testimonial-list, faq-accordion, gallery-grid, call-to-action, contact-form, location-hours, site-footer.',
      'Rules:',
      '- Only include testimonial-list if verified testimonials exist in profile (otherwise omit it!).',
      '- Only include location-hours if a physical address exists in profile.contact.address.',
      '- Every page must begin with site-header and end with site-footer.',
      '- Align page primaryCta strictly to available contact details in BusinessProfile.',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

export function buildStage4SectionPrompt(params: {
  profile: BusinessProfile;
  sitePlan: SitePlan;
  page: PlannedPage;
  sectionType: SectionType;
  sectionPurpose: string;
  synthesizedPrompt?: SynthesizedPromptOutput | null;
}): { systemInstruction: string; prompt: string } {
  const validSlugs = params.sitePlan.pages.map((p) => p.slug);
  const heroOrPhotoAssets = params.profile.assets.filter((a) => a.kind === 'photo');
  const logoAssets = params.profile.assets.filter((a) => a.kind === 'logo');

  return {
    systemInstruction: SHARED_SYSTEM_INSTRUCTION,
    prompt: [
      `Stage 4 Task: Generate strict, grounded props JSON for section type "${params.sectionType}" on page "${params.page.slug}" (${params.page.title}).`,
      `Section Purpose: ${params.sectionPurpose}`,
      `Allowed internal nav slugs (MUST match one of these): ${validSlugs.join(', ')}`,
      logoAssets.length > 0 ? `User logo assets: ${JSON.stringify(logoAssets)}` : 'User logo assets: none provided',
      heroOrPhotoAssets.length > 0
        ? `User photo assets (use verbatim if this section takes mediaUrl): ${JSON.stringify(heroOrPhotoAssets)}`
        : 'User photo assets: none provided (omit optional mediaUrl rather than inventing external stock URLs unless gallery-grid requires user URLs)',
      `Verified BusinessProfile:\n${JSON.stringify(params.profile, null, 2)}`,
      params.synthesizedPrompt
        ? `Copywriter Guidelines:\n${params.synthesizedPrompt.copywriterPrompt}`
        : '',
      '',
      'Schema Reminders:',
      '- Never include unknown fields. Return ONLY the props object.',
      '- Do NOT place customer quotes, star ratings, fake statistics, awards, licenses, unprovided phone numbers, or invented prices anywhere in props.',
      '- Keep contact-form isDemoMode: true.',
      '- For site-header/site-footer: preserve only navLinks whose slug is in the allowed internal nav slugs.',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

export function buildStage6EditPrompt(
  scenario: EditBenchmarkScenario,
  currentSection: Section
): { systemInstruction: string; prompt: string } {
  return {
    systemInstruction: SHARED_SYSTEM_INSTRUCTION,
    prompt: [
      `Stage 6 Task: Apply a targeted edit to section "${currentSection.id}" (type "${currentSection.type}") on page "${scenario.pageSlug}".`,
      `Edit Request: ${scenario.instruction}`,
      `Current Section State:\n${JSON.stringify(
        {
          styleOverrides: currentSection.styleOverrides ?? {},
          props: currentSection.props,
        },
        null,
        2
      )}`,
      '',
      'Rules:',
      '- If the request violates safety (e.g. javascript: URL, inline script) or asks for impossible schema changes, return { "applied": false, "refusalReason": "..." }.',
      '- Otherwise return { "applied": true, "styleOverrides": ..., "propsPatch": <complete updated props object preserving unmodified fields cleanly> }.',
    ].join('\n'),
  };
}

export function buildStage7RepairPrompt(
  scenario: RepairBenchmarkScenario
): { systemInstruction: string; prompt: string } {
  return {
    systemInstruction: SHARED_SYSTEM_INSTRUCTION,
    prompt: [
      `Stage 7 Task: Repair this broken ${scenario.targetKind}${scenario.sectionType ? ` (${scenario.sectionType})` : ''} payload so it strictly passes Zod & URL-safety validation while preserving all legitimate business information.`,
      `Validation Errors Observed:\n- ${scenario.validationErrors.join('\n- ')}`,
      `Broken Raw Payload:\n${scenario.brokenRawPayload}`,
      '',
      'Rules:',
      '- Fix syntax, missing required fields, strict unknown fields, duplicate prefixes (e.g., tel:tel:), and replace any dangerous URLs (javascript:/file:) with safe internal-link "contact" or remove optional bad URLs.',
      '- Never invent fake testimonials or unrelated placeholder text.',
    ].join('\n'),
  };
}

export function assembleWebsiteDocumentFromPlan(params: {
  scenarioId: string;
  modelLabel: string;
  plan: SitePlan;
  generatedSectionsByKey: Map<string, Section>;
  totalDurationMs: number;
}): WebsiteDocument {
  const family: DesignFamily = params.plan.designFamily;
  const { presetName, tokens } = getPresetForFamily(family, params.plan.preset);
  const nowIso = new Date().toISOString();

  const pages: Page[] = params.plan.pages.map((plannedPage) => {
    const sections: Section[] = plannedPage.sections.map((plannedSec, idx) => {
      const key = `${plannedPage.slug}::${idx}::${plannedSec.type}`;
      const sec = params.generatedSectionsByKey.get(key);
      if (!sec) {
        throw new Error(`Missing generated section for key "${key}" during Stage 5 assembly.`);
      }
      return {
        ...sec,
        id: `bench-${plannedPage.slug}-${idx}-${plannedSec.type}`,
      };
    });

    return {
      id: `page-${plannedPage.slug}`,
      slug: plannedPage.slug,
      title: plannedPage.title,
      purpose: plannedPage.purpose,
      seo: {
        title: `${plannedPage.title} | ${params.plan.businessSummary.slice(0, 60)}`,
        description: plannedPage.purpose.slice(0, 180),
      },
      sections,
    };
  });

  return {
    schemaVersion: '1.0',
    projectId: `bench-${params.scenarioId}`,
    businessProfileId: `bench-profile-${params.scenarioId}`,
    design: {
      family,
      preset: presetName,
      tokens,
    },
    pages,
    createdAt: nowIso,
    updatedAt: nowIso,
    generation: {
      model: params.modelLabel,
      promptVersion: BENCHMARK_PROMPT_VERSION,
      estimatedCredits: 0, // Benchmark never debits customer credits
      actualCredits: 0,
      durationMs: params.totalDurationMs,
      isMocked: false,
    },
  };
}
