import type { DesignFamily } from '../design/presets';
import type { BusinessProfile, ConversionObjective, OperatingModelType } from '../schemas/business-profile';
import type { Archetype } from '../schemas/inference';
import type { SectionType } from '../schemas/website-document';

export interface PlanningBlueprint {
  archetype: Archetype;
  recommendedFamily: DesignFamily;
  recommendedPreset: string;
  homeHeroSection: 'hero-split' | 'hero-centered';
  homeBodySections: SectionType[];
  innerPageGuidance: Record<string, string>;
  contentDirectives: string[];
  operatingModelNotes: string[];
}

const SLUG_NAV_LABELS: Record<string, string> = {
  home: 'Home',
  about: 'About',
  services: 'Services',
  contact: 'Contact',
  menu: 'Menu',
  products: 'Products',
  catalogue: 'Catalogue',
  collections: 'Collections',
  treatments: 'Treatments',
  booking: 'Book',
  faq: 'FAQ',
  gallery: 'Gallery',
  portfolio: 'Portfolio',
  courses: 'Courses',
  programs: 'Programs',
  rooms: 'Rooms',
  events: 'Events',
  donate: 'Support',
};

const PLANNING_VERB_LEAK_REGEX =
  /^(?:Share the story of|Introduce (?:the|our|your)|Highlight (?:the|our|your)|Showcase (?:the|our|your)|Present (?:the|our|your|verified)|Encourage (?:visitors|customers|guests|patients)|Describe (?:how|the|our)|Explain (?:how|why|the)|Invite (?:visitors|customers|guests)|Demonstrate (?:the|our)|Convert (?:visitors|leads))\b/i;

const INTERNAL_JARGON_REGEX =
  /(?:Website\s+Studio\s+2\.0|Vertical\s+Slice|Isolated\s+Architecture|\[Featured\s+Business\s+Image\]|\[Feature\s+Image\]|BusinessUnderstandingSchema|GenerationBriefSchema|SitePlanSchema)/i;

export function formatCanonicalNavLabel(slug: string, fallbackTitle?: string): string {
  const cleanSlug = slug.trim().toLowerCase();
  if (SLUG_NAV_LABELS[cleanSlug]) {
    return SLUG_NAV_LABELS[cleanSlug];
  }
  const source = cleanSlug || (fallbackTitle || 'Page');
  const spaced = source
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
  return (spaced || 'Page').slice(0, 24);
}

export function normalizeArchetypeFromProfile(profile: BusinessProfile): Archetype {
  const raw = (profile.inferredArchetype || '').trim().toLowerCase();
  const aliasMap: Record<string, Archetype> = {
    ecommerce: 'ecommerce',
    catalogue: 'catalogue',
    'local-service': 'local-service',
    agency: 'agency',
    portfolio: 'portfolio',
    restaurant: 'restaurant',
    'restaurant-cafe': 'restaurant',
    healthcare: 'healthcare',
    'healthcare-medical': 'healthcare',
    education: 'education',
    'event-venue': 'event-venue',
    hospitality: 'hospitality',
    nonprofit: 'nonprofit',
    'personal-brand': 'personal-brand',
    'lead-gen': 'lead-gen',
    'mixed-other': 'mixed-other',
  };
  if (aliasMap[raw]) return aliasMap[raw];

  const hay = `${profile.businessCategory || ''} ${profile.businessType || ''} ${profile.categorySpecifics?.category || ''}`.toLowerCase();
  if (/(restaurant|cafe|bakery|bistro|food|dining|kitchen|catering)/.test(hay)) return 'restaurant';
  if (/(clinic|health|medical|dental|physio|therapy|wellness|doctor)/.test(hay)) return 'healthcare';
  if (/(ecommerce|online store|carry|apparel|shop|merch|pack)/.test(hay)) return 'ecommerce';
  if (/(retail|boutique|showroom|catalogue|storefront)/.test(hay)) return 'catalogue';
  if (/(agency|consulting|b2b|studio|marketing|software)/.test(hay)) return 'agency';
  if (/(portfolio|photography|architect|designer|creative)/.test(hay)) return 'portfolio';
  if (/(education|academy|school|course|tutoring|training)/.test(hay)) return 'education';
  if (/(hotel|resort|inn|bnb|stay|lodging|hospitality)/.test(hay)) return 'hospitality';
  if (/(venue|banquet|wedding|conference hall)/.test(hay)) return 'event-venue';
  if (/(nonprofit|charity|community|foundation)/.test(hay)) return 'nonprofit';
  if (/(author|speaker|coach|creator|personal brand)/.test(hay)) return 'personal-brand';
  if (/(law|legal|accounting|advisory|broker|insurance|financial)/.test(hay)) return 'lead-gen';
  if (/(plumbing|electric|hvac|cleaning|repair|contractor|trades|roofing)/.test(hay)) return 'local-service';
  return 'mixed-other';
}

function choosePresetForBusiness(
  archetype: Archetype,
  family: DesignFamily,
  profile: BusinessProfile
): string {
  const models = new Set<OperatingModelType>(profile.operatingModels || []);
  if (archetype === 'healthcare') {
    return family === 'local-service' ? 'Clinical teal' : 'Fresh green';
  }
  if (archetype === 'restaurant') {
    if (family === 'editorial') return 'Warm restaurant';
    if (family === 'modern') return 'Artisan warmth';
    return 'Warm restaurant';
  }
  if (archetype === 'ecommerce' || archetype === 'catalogue') {
    if (models.has('online_store_checkout')) {
      return family === 'modern' ? 'Modern commerce' : 'Editorial mono';
    }
    return family === 'editorial' ? 'Quiet luxury' : 'Corporate navy';
  }
  if (archetype === 'agency' || archetype === 'lead-gen') {
    return family === 'editorial' ? 'Editorial mono' : 'Corporate navy';
  }
  if (archetype === 'portfolio') {
    return family === 'creative' ? 'Dark premium' : 'Quiet luxury';
  }
  if (archetype === 'education') {
    return 'Fresh green';
  }
  if (archetype === 'hospitality' || archetype === 'event-venue') {
    return 'Artisan warmth';
  }
  if (archetype === 'nonprofit') {
    return 'Fresh green';
  }
  if (archetype === 'personal-brand') {
    return 'Editorial mono';
  }
  if (archetype === 'local-service') {
    return 'Corporate navy';
  }
  return family === 'editorial' ? 'Quiet luxury' : 'Corporate navy';
}

function chooseFamilyForArchetype(archetype: Archetype, profile: BusinessProfile): DesignFamily {
  if (profile.preferredDesignDirection && profile.preferredDesignDirection !== 'choose_for_me') {
    return profile.preferredDesignDirection;
  }
  switch (archetype) {
    case 'restaurant':
    case 'hospitality':
    case 'event-venue':
      return 'editorial';
    case 'portfolio':
    case 'personal-brand':
      return 'creative';
    case 'ecommerce':
    case 'agency':
    case 'lead-gen':
    case 'education':
      return 'modern';
    default:
      return 'local-service';
  }
}

export function resolvePlanningBlueprint(profile: BusinessProfile): PlanningBlueprint {
  const archetype = normalizeArchetypeFromProfile(profile);
  const family = chooseFamilyForArchetype(archetype, profile);
  const recommendedPreset = choosePresetForBusiness(archetype, family, profile);
  const models = new Set<OperatingModelType>(profile.operatingModels || []);
  const objectives = new Set<ConversionObjective>(profile.conversionObjectives || []);
  const hasAssets = (profile.assets?.length ?? 0) > 0;
  const hasLocationHours = Boolean(
    profile.contact?.address?.trim() && profile.contact?.hours?.trim()
  );

  const operatingModelNotes: string[] = [];
  if (models.has('whatsapp_ordering') || objectives.has('whatsapp')) {
    operatingModelNotes.push('Prioritize direct WhatsApp ordering/chat conversion where verified WhatsApp contact exists.');
  }
  if (models.has('online_store_checkout') || objectives.has('online_orders')) {
    operatingModelNotes.push('Highlight product catalog, pricing, and clear browse/shop journeys right on Home without inventing cart APIs.');
  }
  if (models.has('catalogue_without_checkout')) {
    operatingModelNotes.push('Present browsable product collections paired with enquiry or store-visit CTAs rather than checkout promises.');
  }
  if (models.has('appointment_based') || objectives.has('bookings_external')) {
    operatingModelNotes.push('Focus conversion copy on booking consultations/appointments and clearly explaining visit preparation.');
  }
  if (models.has('physical_storefront') && hasLocationHours) {
    operatingModelNotes.push('Surface verified physical address and opening hours prominently.');
  }
  if (models.has('service_area')) {
    operatingModelNotes.push('Highlight covered service areas and rapid dispatch/quote contact clearly.');
  }

  let homeHeroSection: 'hero-split' | 'hero-centered' = 'hero-centered';
  let homeBodySections: SectionType[] = ['service-grid', 'feature-row', 'call-to-action'];
  let innerPageGuidance: Record<string, string> = {};
  let contentDirectives: string[] = [];

  switch (archetype) {
    case 'restaurant': {
      const isTakeawayFirst =
        !models.has('physical_storefront') &&
        (models.has('whatsapp_ordering') || models.has('online_store_checkout'));
      homeHeroSection = hasAssets || isTakeawayFirst ? 'hero-split' : 'hero-centered';
      homeBodySections = isTakeawayFirst
        ? ['service-grid', 'call-to-action']
        : hasLocationHours
          ? ['service-grid', 'feature-row', 'location-hours', 'call-to-action']
          : ['service-grid', 'feature-row', 'call-to-action'];
      innerPageGuidance = {
        home: 'Lead with dining atmosphere & culinary craft, immediately showcase signature menu dishes/prices in a service-grid, highlight fermentation/kitchen craft in feature-row, and surface verified location & hours.',
        menu: 'Present structured menu dishes and supplied pricing in service-grid grouped clearly for guests.',
        services: 'Focus on dining formats, bakery pre-orders, private table gatherings, or takeaway experiences (do NOT duplicate menu page headings).',
        about: 'Share culinary philosophy, grain sourcing, and kitchen heritage with natural customer-facing headlines.',
      };
      contentDirectives = [
        'Use appetizing hospitality language strictly grounded in supplied cuisine, menu highlights, dietary notes, and prices.',
        'Include supplied dish prices in service badges only when explicitly provided in the profile.',
      ];
      break;
    }

    case 'healthcare': {
      homeHeroSection = 'hero-split';
      homeBodySections = ['service-grid', 'feature-row', 'faq-accordion', 'call-to-action'];
      innerPageGuidance = {
        home: 'Open with calm, high-trust clinical value proposition (hero-split with verified clinic highlights/stats, never fabricated patient counts), list core clinical treatments in service-grid, detail care philosophy in feature-row, answer practical patient visit questions in faq-accordion, and end with clear appointment/call CTA.',
        services: 'Detail full rehabilitation treatments and intake process; never invent doctor names, board certifications, or success rates.',
        about: 'Describe private suite philosophy and evidence-based care without inventing clinician biographies or unverified accolades.',
      };
      contentDirectives = [
        'Keep clinical copy calm, transparent, and empathetic; include supplied emergency disclaimer where relevant.',
        'Include verified differentiators (such as session length or waitlist speed) inside hero-split stats or feature-row bullets rather than invented metrics.',
      ];
      break;
    }

    case 'ecommerce':
    case 'catalogue': {
      const isDirectWhatsapp =
        models.has('catalogue_without_checkout') || models.has('whatsapp_ordering');
      homeHeroSection = isDirectWhatsapp && !hasAssets ? 'hero-centered' : 'hero-split';
      homeBodySections = isDirectWhatsapp
        ? ['service-grid', 'feature-row', 'call-to-action']
        : ['service-grid', 'feature-row', 'faq-accordion', 'call-to-action'];
      innerPageGuidance = {
        home: 'Hero headline MUST present the store brand & product collection mission (NEVER promote only one individual SKU name as the store H1). Immediately show core products & supplied prices on Home via service-grid, explain materials/construction in feature-row, and include shipping/care FAQs or ordering guidance.',
        products: 'Present the complete product catalog with supplied prices, specifications, and direct shopping/WhatsApp enquiry actions.',
        catalogue: 'Present curated collections with product enquiry or store-visit CTAs.',
        services: 'Focus on warranty, shipping coverage, sizing help, and custom consultations (do NOT repeat the products catalog grid identically).',
      };
      contentDirectives = [
        'Home hero title must represent the overall brand & carry/product line, while service-grid displays individual SKUs and their supplied prices.',
        'Never use voice phone CTA or header phone if only WhatsApp was supplied.',
      ];
      break;
    }

    case 'local-service': {
      homeHeroSection = 'hero-split';
      homeBodySections = hasLocationHours
        ? ['service-grid', 'feature-row', 'location-hours', 'call-to-action']
        : ['service-grid', 'feature-row', 'faq-accordion', 'call-to-action'];
      innerPageGuidance = {
        home: 'Lead with urgent/reliable local service availability and dispatch coverage, list core trades/services, highlight process & guarantees only if supplied, and add practical FAQ + direct phone/enquiry CTA.',
      };
      break;
    }

    case 'agency':
    case 'lead-gen': {
      homeHeroSection = 'hero-centered';
      homeBodySections = ['feature-row', 'service-grid', 'faq-accordion', 'call-to-action'];
      innerPageGuidance = {
        home: 'Lead with crisp positioning statement (hero-centered), explain engagement methodology first (feature-row), showcase advisory capabilities (service-grid), and include discovery-call FAQs before consultation CTA.',
      };
      break;
    }

    case 'portfolio':
    case 'personal-brand': {
      homeHeroSection = 'hero-centered';
      homeBodySections = hasAssets
        ? ['gallery-grid', 'feature-row', 'service-grid', 'call-to-action']
        : ['feature-row', 'service-grid', 'call-to-action'];
      innerPageGuidance = {
        home: 'Lead with distinctive creative perspective and craft, prioritize visual gallery when assets exist or editorial narrative when text-only, followed by commission/service scope and enquiry CTA.',
      };
      break;
    }

    case 'education': {
      homeHeroSection = 'hero-split';
      homeBodySections = ['service-grid', 'feature-row', 'faq-accordion', 'call-to-action'];
      innerPageGuidance = {
        home: 'Lead with learning outcomes & curriculum focus, showcase courses/programs in service-grid, detail instructional approach in feature-row, and address enrollment questions in faq-accordion.',
      };
      break;
    }

    case 'hospitality':
    case 'event-venue': {
      homeHeroSection = 'hero-centered';
      homeBodySections = hasAssets
        ? ['gallery-grid', 'service-grid', 'location-hours', 'call-to-action']
        : ['service-grid', 'feature-row', 'location-hours', 'call-to-action'];
      innerPageGuidance = {
        home: 'Lead with atmosphere and setting, showcase rooms/spaces/packages, surface location & hours cleanly, and guide visitors toward booking/venue enquiries.',
      };
      break;
    }

    case 'nonprofit': {
      homeHeroSection = 'hero-centered';
      homeBodySections = ['feature-row', 'service-grid', 'faq-accordion', 'call-to-action'];
      innerPageGuidance = {
        home: 'Lead with mission clarity, present community programs and ways to get involved without inventing impact statistics, and make participation enquiries clear.',
      };
      break;
    }

    default: {
      homeHeroSection = 'hero-split';
      homeBodySections = ['service-grid', 'feature-row', 'call-to-action'];
      break;
    }
  }

  return {
    archetype,
    recommendedFamily: family,
    recommendedPreset,
    homeHeroSection,
    homeBodySections,
    innerPageGuidance,
    contentDirectives,
    operatingModelNotes,
  };
}

export function isPlanningInstructionLeak(text: string | undefined): boolean {
  if (!text) return false;
  return PLANNING_VERB_LEAK_REGEX.test(text.trim());
}

export function isInternalStudioJargonLeak(text: string | undefined): boolean {
  if (!text) return false;
  return INTERNAL_JARGON_REGEX.test(text);
}

/**
 * Inspects a section's props for planning-instruction imperatives in customer headings
 * or internal Website Studio engineering jargon anywhere in visible text.
 */
export function findSectionContentLeakErrors(
  sectionType: SectionType | string,
  props: Record<string, unknown>,
  options?: { allowLegacyDemoNotice?: boolean }
): string[] {
  const errors: string[] = [];
  for (const field of ['title', 'heading', 'eyebrow', 'tagline'] as const) {
    const val = props[field];
    if (typeof val === 'string' && isPlanningInstructionLeak(val)) {
      errors.push(
        `${sectionType}.${field} contains an unconverted planning instruction ("${val.slice(0, 60)}"). Rewrite as customer-facing copy.`
      );
    }
  }

  const stack: Array<{ path: string; val: unknown }> = [{ path: sectionType, val: props }];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (typeof cur.val === 'string') {
      if (
        options?.allowLegacyDemoNotice &&
        cur.path === 'site-footer.demoNotice' &&
        cur.val === 'Demo presentation website created with Website Studio 2.0'
      ) {
        continue;
      }
      if (isInternalStudioJargonLeak(cur.val)) {
        errors.push(`${cur.path} contains internal builder/architecture terminology ("${cur.val.slice(0, 60)}").`);
      }
    } else if (Array.isArray(cur.val)) {
      cur.val.forEach((item, idx) => stack.push({ path: `${cur.path}[${idx}]`, val: item }));
    } else if (cur.val && typeof cur.val === 'object') {
      for (const [k, v] of Object.entries(cur.val as Record<string, unknown>)) {
        stack.push({ path: `${cur.path}.${k}`, val: v });
      }
    }
  }
  return errors;
}
