import {
  Archetype,
  BusinessInference,
  Confidence,
  MinimalIntake,
} from '../schemas/inference';
import type {
  ConversionObjective,
  OperatingModelType,
  PrimaryGoal,
} from '../schemas/business-profile';

export interface OperatingModelChoice {
  value: OperatingModelType;
  label: string;
  description: string;
}

export interface ConversionObjectiveChoice {
  value: ConversionObjective;
  label: string;
  description: string;
}

export const OPERATING_MODEL_OPTIONS: OperatingModelChoice[] = [
  {
    value: 'physical_storefront',
    label: 'Physical Storefront / Walk-In Location',
    description: 'Customers visit your premises in person.',
  },
  {
    value: 'catalogue_without_checkout',
    label: 'Product Catalogue (No Online Checkout)',
    description: 'Showcase products or collections and invite enquiries or store visits.',
  },
  {
    value: 'whatsapp_ordering',
    label: 'WhatsApp Enquiries or Ordering',
    description: 'Customers chat with you directly on WhatsApp to enquire or order.',
  },
  {
    value: 'online_store_checkout',
    label: 'Online Store with Cart & Checkout',
    description: 'Customers purchase products online through a checkout platform.',
  },
  {
    value: 'appointment_based',
    label: 'Appointment-Based Services',
    description: 'Customers book scheduled consultations, visits, or sessions.',
  },
  {
    value: 'external_booking_platform',
    label: 'External Booking Platform',
    description: 'Reservations handled via third-party booking software.',
  },
  {
    value: 'direct_phone',
    label: 'Direct Phone Enquiries',
    description: 'Customers call your business phone number directly.',
  },
  {
    value: 'website_enquiry_form',
    label: 'Website Enquiry Form',
    description: 'Visitors submit structured enquiry requests on the Contact page.',
  },
  {
    value: 'service_area',
    label: 'Service-Area / On-Site Dispatch',
    description: 'You travel to customer homes or business locations.',
  },
  {
    value: 'online_only_service',
    label: 'Online-Only Services / Remote Delivery',
    description: 'Delivered completely remotely without a walk-in storefront.',
  },
  {
    value: 'hybrid_physical_online',
    label: 'Hybrid Physical & Online Operations',
    description: 'Combines an in-person location with digital bookings or online sales.',
  },
];

export const CONVERSION_OBJECTIVE_OPTIONS: ConversionObjectiveChoice[] = [
  { value: 'enquiries', label: 'Contact Form Enquiries', description: 'Capture structured leads or quote requests.' },
  { value: 'calls', label: 'Phone Calls', description: 'Prompt visitors to call directly.' },
  { value: 'whatsapp', label: 'WhatsApp Conversations', description: 'Start fast WhatsApp chats.' },
  { value: 'store_visit', label: 'Physical Store Visits & Directions', description: 'Drive walk-in foot traffic.' },
  { value: 'product_enquiries', label: 'Product Enquiries', description: 'Let buyers ask about curated goods.' },
  { value: 'online_orders', label: 'Online Purchases / Store Checkout', description: 'Route shoppers to online checkout.' },
  { value: 'bookings_external', label: 'Appointments & Reservations', description: 'Fill scheduled calendar bookings.' },
  { value: 'course_registrations', label: 'Course Registrations', description: 'Enroll students into cohorts or classes.' },
  { value: 'portfolio', label: 'Portfolio Commissions', description: 'Attract creative collaborations and projects.' },
  { value: 'catalogue', label: 'Browse Product Catalogue', description: 'Highlight collections with curated browsing.' },
  { value: 'brand', label: 'Brand Awareness & Trust', description: 'Inform visitors and establish credibility.' },
];

export function getRecommendedOperatingModelsForArchetype(archetype: Archetype): OperatingModelType[] {
  switch (archetype) {
    case 'healthcare':
      return ['appointment_based', 'physical_storefront', 'direct_phone', 'website_enquiry_form', 'external_booking_platform', 'hybrid_physical_online'];
    case 'restaurant':
      return ['physical_storefront', 'external_booking_platform', 'whatsapp_ordering', 'direct_phone', 'hybrid_physical_online'];
    case 'catalogue':
      return ['physical_storefront', 'catalogue_without_checkout', 'whatsapp_ordering', 'website_enquiry_form', 'hybrid_physical_online'];
    case 'ecommerce':
      return ['online_store_checkout', 'hybrid_physical_online', 'online_only_service', 'whatsapp_ordering'];
    case 'local-service':
      return ['service_area', 'direct_phone', 'website_enquiry_form', 'appointment_based', 'whatsapp_ordering'];
    case 'agency':
      return ['online_only_service', 'website_enquiry_form', 'appointment_based', 'direct_phone'];
    case 'portfolio':
      return ['online_only_service', 'website_enquiry_form', 'appointment_based'];
    case 'education':
      return ['online_only_service', 'physical_storefront', 'appointment_based', 'hybrid_physical_online', 'website_enquiry_form'];
    case 'hospitality':
      return ['physical_storefront', 'external_booking_platform', 'direct_phone', 'website_enquiry_form', 'whatsapp_ordering'];
    case 'event-venue':
      return ['physical_storefront', 'appointment_based', 'website_enquiry_form', 'direct_phone'];
    case 'nonprofit':
      return ['physical_storefront', 'online_only_service', 'website_enquiry_form', 'hybrid_physical_online'];
    case 'personal-brand':
      return ['online_only_service', 'appointment_based', 'website_enquiry_form'];
    case 'lead-gen':
      return ['appointment_based', 'website_enquiry_form', 'direct_phone', 'physical_storefront', 'online_only_service'];
    case 'mixed-other':
      return OPERATING_MODEL_OPTIONS.map((o) => o.value);
  }
}

export function getRecommendedObjectivesForArchetype(
  archetype: Archetype,
  operatingModels: OperatingModelType[] = []
): ConversionObjective[] {
  const models = new Set(operatingModels);
  const out = new Set<ConversionObjective>();

  if (models.has('direct_phone')) out.add('calls');
  if (models.has('whatsapp_ordering')) out.add('whatsapp');
  if (models.has('physical_storefront') || models.has('hybrid_physical_online')) out.add('store_visit');
  if (models.has('online_store_checkout')) out.add('online_orders');
  if (models.has('catalogue_without_checkout')) {
    out.add('catalogue');
    out.add('product_enquiries');
  }
  if (models.has('external_booking_platform') || models.has('appointment_based')) {
    out.add('bookings_external');
  }
  if (models.has('website_enquiry_form')) out.add('enquiries');

  switch (archetype) {
    case 'healthcare':
      out.add('calls');
      out.add('enquiries');
      out.add('bookings_external');
      break;
    case 'restaurant':
      out.add('bookings_external');
      out.add('store_visit');
      out.add('calls');
      out.add('whatsapp');
      break;
    case 'catalogue':
      out.add('catalogue');
      out.add('store_visit');
      out.add('whatsapp');
      out.add('product_enquiries');
      break;
    case 'ecommerce':
      out.add('online_orders');
      out.add('catalogue');
      out.add('enquiries');
      break;
    case 'local-service':
      out.add('calls');
      out.add('enquiries');
      out.add('whatsapp');
      break;
    case 'portfolio':
      out.add('portfolio');
      out.add('enquiries');
      out.add('calls');
      break;
    case 'education':
      out.add('course_registrations');
      out.add('enquiries');
      out.add('bookings_external');
      break;
    case 'hospitality':
    case 'event-venue':
      out.add('bookings_external');
      out.add('enquiries');
      out.add('store_visit');
      break;
    case 'nonprofit':
    case 'personal-brand':
      out.add('brand');
      out.add('enquiries');
      out.add('bookings_external');
      break;
    default:
      out.add('enquiries');
      out.add('calls');
      break;
  }

  return Array.from(out);
}

/**
 * Maps any fine-grained ConversionObjective cleanly to the downstream PrimaryGoalEnum.
 */
export function mapObjectiveToPrimaryGoal(objective: ConversionObjective): PrimaryGoal {
  switch (objective) {
    case 'calls':
      return 'calls';
    case 'whatsapp':
      return 'whatsapp';
    case 'bookings_external':
      return 'bookings_external';
    case 'portfolio':
      return 'portfolio';
    case 'catalogue':
    case 'online_orders':
    case 'product_enquiries':
      return 'catalogue';
    case 'store_visit':
    case 'brand':
      return 'brand';
    case 'course_registrations':
    case 'enquiries':
    default:
      return 'enquiries';
  }
}

interface ArchetypeRule {
  archetype: Archetype;
  categoryPatterns: RegExp[];
  keywordPatterns: RegExp[];
  likelyGoal: PrimaryGoal;
  customerJourney: string;
  candidatePages: string[];
  requiredCapabilities: string[];
  recommendedQuestionIds: string[];
}

const ARCHETYPE_RULES: ArchetypeRule[] = [
  {
    archetype: 'healthcare',
    categoryPatterns: [/health/i, /clinic/i, /medical/i, /dental/i, /physio/i, /therapy/i, /doctor/i],
    keywordPatterns: [
      /clinic/i, /dental/i, /teeth/i, /dentist/i, /physio/i, /spine/i, /rehab/i,
      /treatment/i, /therapy/i, /patient/i, /doctor/i, /chiropract/i, /pediatric/i,
      /orthopedic/i, /mental health/i, /acupuncture/i, /healthcare/i,
    ],
    likelyGoal: 'calls',
    customerJourney: 'Patient discovers clinic -> validates credentials/treatments -> checks location/hours -> calls or books consultation',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['credential_verification', 'emergency_disclaimer', 'appointment_intake'],
    recommendedQuestionIds: [
      'hc_treatments',
      'hc_appointment_method',
      'hc_credentials',
      'hc_emergency_disclaimer',
      'common_location_area',
      'common_contact_phone',
    ],
  },
  {
    archetype: 'restaurant',
    categoryPatterns: [/restaurant/i, /cafe/i, /coffee/i, /bakery/i, /food/i, /bistro/i, /dining/i],
    keywordPatterns: [
      /restaurant/i, /cafe/i, /coffee/i, /bakery/i, /bistro/i, /pastr/i, /sourdough/i,
      /brunch/i, /menu/i, /dining/i, /culinary/i, /chef/i, /roaster/i, /espresso/i,
      /tasting/i, /cocktail/i, /pizza/i, /trattoria/i, /bar /i,
    ],
    likelyGoal: 'bookings_external',
    customerJourney: 'Diner explores culinary concept -> browses menu highlights -> reviews ambiance/dietary options -> books table or visits',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['menu_display', 'reservation_linking', 'dietary_labeling'],
    recommendedQuestionIds: [
      'rest_cuisine',
      'rest_menu_highlights',
      'rest_reservation_channel',
      'rest_delivery_takeaway',
      'rest_dietary',
      'common_hours',
    ],
  },
  {
    archetype: 'ecommerce',
    categoryPatterns: [/ecommerce/i, /online store/i, /shop online/i],
    keywordPatterns: [
      /online store/i, /checkout/i, /buy online/i, /add to cart/i, /ecommerce/i,
      /shipping worldwide/i, /shopify/i, /order online/i, /webshop/i,
    ],
    likelyGoal: 'enquiries',
    customerJourney: 'Shopper discovers brand -> browses collections -> adds items to bag -> completes secure checkout & tracking',
    candidatePages: ['home', 'services', 'about', 'contact'],
    requiredCapabilities: ['cart_checkout', 'inventory_tracking', 'shipping_rates'],
    recommendedQuestionIds: [
      'ecom_product_categories',
      'ecom_checkout_provider',
      'ecom_catalogue_size',
      'ecom_shipping_coverage',
      'ecom_returns_policy',
      'ecom_store_url',
    ],
  },
  {
    archetype: 'catalogue',
    categoryPatterns: [/retail/i, /boutique/i, /showroom/i, /handcraft/i, /jewel/i, /saree/i, /fashion/i],
    keywordPatterns: [
      /boutique/i, /saree/i, /textile/i, /handloom/i, /handcraft/i, /ceramic/i, /jewel/i,
      /pottery/i, /artisan/i, /apparel/i, /fashion/i, /atelier/i, /showroom/i, /catalogue/i,
      /store/i, /silk/i, /couture/i,
    ],
    likelyGoal: 'catalogue',
    customerJourney: 'Customer discovers bespoke craftsmanship -> explores curated catalogue -> views provenance/details -> visits boutique or enquires on WhatsApp',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['catalogue_browser', 'provenance_proof', 'whatsapp_inquiry'],
    recommendedQuestionIds: [
      'cat_product_categories',
      'cat_featured_products',
      'cat_price_display',
      'common_proof_points',
      'common_location_area',
    ],
  },
  {
    archetype: 'local-service',
    categoryPatterns: [/local service/i, /plumb/i, /electri/i, /roof/i, /clean/i, /trade/i, /hvac/i],
    keywordPatterns: [
      /plumb/i, /heating/i, /boiler/i, /electric/i, /roof/i, /clean/i, /repair/i,
      /handyman/i, /hvac/i, /locksmith/i, /pest control/i, /drainage/i, /painter/i,
      /contractor/i, /gas safe/i, /emergency repair/i,
    ],
    likelyGoal: 'calls',
    customerJourney: 'Property owner has immediate maintenance need -> confirms emergency response & licensing -> taps click-to-call -> resolves repair',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['click_to_call', 'licensing_badges', 'service_radius_filter'],
    recommendedQuestionIds: [
      'svc_primary_services',
      'svc_service_radius',
      'svc_emergency_availability',
      'svc_licensing_warranty',
      'common_contact_phone',
    ],
  },
  {
    archetype: 'agency',
    categoryPatterns: [/agency/i, /consult/i, /b2b/i, /marketing/i, /digital studio/i, /software/i, /design studio/i],
    keywordPatterns: [
      /agency/i, /consulting/i, /growth/i, /marketing/i, /design studio/i, /web development/i,
      /software/i, /saas/i, /branding/i, /digital product/i, /advisory/i, /strategy/i,
      /b2b/i, /fintech/i, /ux strategy/i,
    ],
    likelyGoal: 'enquiries',
    customerJourney: 'Tech founder or enterprise buyer explores domain expertise -> inspects verified case study metrics -> books discovery call',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['case_study_proof', 'discovery_booking', 'client_logo_wall'],
    recommendedQuestionIds: [
      'agn_specialized_services',
      'agn_target_industries',
      'agn_case_study_metrics',
      'common_contact_email',
    ],
  },
  {
    archetype: 'portfolio',
    categoryPatterns: [/portfolio/i, /creator/i, /photograph/i, /art director/i, /artist/i],
    keywordPatterns: [
      /portfolio/i, /photograph/i, /videograph/i, /art director/i, /illustrat/i,
      /product designer/i, /filmmak/i, /visual artist/i, /animator/i, /creative director/i,
      /director of photography/i, /lookbook/i, /editorial/i, /commission/i,
    ],
    likelyGoal: 'portfolio',
    customerJourney: 'Curator or client reviews visual reel -> inspects featured project case studies -> assesses artistic style -> requests commission/collaboration',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['project_gallery', 'client_credits', 'collaboration_inquiry'],
    recommendedQuestionIds: [
      'port_creator_role',
      'port_skills',
      'port_featured_projects',
      'common_style_direction',
    ],
  },
  {
    archetype: 'education',
    categoryPatterns: [/education/i, /academy/i, /school/i, /tutor/i, /course/i, /bootcamp/i],
    keywordPatterns: [
      /academy/i, /bootcamp/i, /course/i, /tutor/i, /education/i, /learn/i, /training/i,
      /curriculum/i, /masterclass/i, /school/i, /institute/i, /faculty/i, /mentorship/i,
    ],
    likelyGoal: 'enquiries',
    customerJourney: 'Student or professional explores curriculum -> reviews syllabus -> downloads details -> applies or contacts admissions',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['curriculum_matrix', 'alumni_outcomes', 'application_form'],
    recommendedQuestionIds: [
      'edu_courses_offered',
      'edu_target_students',
      'edu_delivery_format',
      'edu_enrollment_goal',
      'common_proof_points',
    ],
  },
  {
    archetype: 'hospitality',
    categoryPatterns: [/hotel/i, /resort/i, /hospitality/i, /stay/i, /accommodation/i, /bnb/i],
    keywordPatterns: [
      /hotel/i, /resort/i, /bed and breakfast/i, /boutique stay/i, /villa/i, /cottage/i,
      /hostel/i, /accommodation/i, /rooms/i, /lodging/i, /guest house/i,
    ],
    likelyGoal: 'bookings_external',
    customerJourney: 'Traveler explores location & property ambiance -> reviews room amenities -> checks availability -> reserves stay',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['room_amenities_grid', 'property_gallery', 'external_booking_link'],
    recommendedQuestionIds: [
      'hosp_property_type',
      'hosp_amenities',
      'hosp_booking_channel',
      'common_location_area',
      'common_hours',
    ],
  },
  {
    archetype: 'event-venue',
    categoryPatterns: [/event/i, /venue/i, /wedding venue/i, /hall/i],
    keywordPatterns: [
      /venue/i, /wedding venue/i, /banquet/i, /event space/i, /conference hall/i,
      /party hall/i, /celebration/i, /reception/i,
    ],
    likelyGoal: 'enquiries',
    customerJourney: 'Event planner reviews capacity & facilities -> inspects event spaces -> submits tour or date enquiry',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['capacity_specs', 'gallery_showcase', 'tour_inquiry_form'],
    recommendedQuestionIds: [
      'venue_primary_events',
      'venue_capacity_type',
      'common_location_area',
      'common_contact_phone',
    ],
  },
  {
    archetype: 'nonprofit',
    categoryPatterns: [/nonprofit/i, /charity/i, /foundation/i, /ngo/i, /community/i],
    keywordPatterns: [
      /charity/i, /nonprofit/i, /foundation/i, /ngo/i, /volunteer/i, /donate/i,
      /community center/i, /humanitarian/i, /animal rescue/i, /outreach/i,
    ],
    likelyGoal: 'brand',
    customerJourney: 'Supporter learns about the community mission -> explores active programs -> volunteers or reaches coordinators',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['mission_statement', 'impact_metrics', 'volunteer_intake'],
    recommendedQuestionIds: [
      'np_mission_focus',
      'np_programs',
      'np_community_served',
      'np_contribution_channel',
      'common_proof_points',
    ],
  },
  {
    archetype: 'personal-brand',
    categoryPatterns: [/speaker/i, /coach/i, /author/i, /personal brand/i],
    keywordPatterns: [
      /keynote speaker/i, /executive coach/i, /author/i, /thought leader/i, /public speaker/i,
      /podcast host/i, /founder bio/i, /advisor/i,
    ],
    likelyGoal: 'enquiries',
    customerJourney: 'Event host or executive explores bio & expertise -> reviews topics/services -> requests booking or contact',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['media_reel', 'speaking_topics', 'booking_inquiry'],
    recommendedQuestionIds: [
      'pb_primary_discipline',
      'pb_target_audience',
      'pb_key_topics',
      'common_proof_points',
      'common_contact_email',
    ],
  },
  {
    archetype: 'lead-gen',
    categoryPatterns: [/finance/i, /insurance/i, /mortgage/i, /legal/i, /accounting/i],
    keywordPatterns: [
      /accounting/i, /tax preparation/i, /bookkeep/i, /mortgage/i, /insurance/i,
      /financial advisor/i, /wealth management/i, /legal counsel/i, /lawyer/i, /solicitor/i,
    ],
    likelyGoal: 'enquiries',
    customerJourney: 'Client has professional advisory need -> confirms licensing -> reviews service scope -> requests consultation',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['compliance_notice', 'consultation_form', 'service_breakdown'],
    recommendedQuestionIds: [
      'svc_primary_services',
      'agn_target_industries',
      'svc_licensing_warranty',
      'common_location_area',
      'common_contact_phone',
      'common_contact_email',
    ],
  },
  {
    archetype: 'mixed-other',
    categoryPatterns: [/mixed/i, /other\s*\/\s*mixed/i],
    keywordPatterns: [],
    likelyGoal: 'enquiries',
    customerJourney: 'Visitor explores general offerings -> confirms fit -> submits enquiry',
    candidatePages: ['home', 'about', 'services', 'contact'],
    requiredCapabilities: ['general_inquiry_form', 'business_overview'],
    recommendedQuestionIds: [
      'disambig_business_model',
      'disambig_offerings',
      'common_location_area',
      'common_contact_phone',
    ],
  },
];

const MIXED_OTHER_DEFAULT_RULE: ArchetypeRule = {
  archetype: 'mixed-other',
  categoryPatterns: [/mixed/i, /other\s*\/\s*mixed/i],
  keywordPatterns: [],
  likelyGoal: 'enquiries',
  customerJourney: 'Visitor explores general offerings -> confirms fit -> submits enquiry',
  candidatePages: ['home', 'about', 'services', 'contact'],
  requiredCapabilities: ['general_inquiry_form', 'business_overview'],
  recommendedQuestionIds: [
    'disambig_business_model',
    'disambig_offerings',
    'common_location_area',
    'common_contact_phone',
  ],
};

/**
 * Pure TypeScript deterministic local inference engine.
 * Never makes network or API calls.
 */
export function inferBusinessProfile(intake: MinimalIntake): BusinessInference {
  const name = intake.businessName.trim();
  const category = intake.category.trim();
  const offer = intake.offerDescription.trim();
  const offerAndName = `${name} ${offer}`;
  const fullText = `${name} ${category} ${offer}`;

  const explicitlySellsProducts = /\b(sell|selling|ecommerce|shop online|checkout|cart|shipping|buy online)\b/i.test(offer);

  let bestMatch: ArchetypeRule | null = null;
  let secondBestMatch: ArchetypeRule | null = null;
  let maxScore = 0;
  let secondMaxScore = 0;
  const contradictions: string[] = [];

  for (const rule of ARCHETYPE_RULES) {
    let score = 0;

    for (const pat of rule.categoryPatterns) {
      if (pat.test(category)) {
        score += 35;
        break;
      }
    }

    for (const pat of rule.keywordPatterns) {
      if (pat.test(offerAndName)) {
        score += 20;
      }
    }

    if (rule.archetype === 'ecommerce' && !explicitlySellsProducts) {
      score = 0;
    }

    if (score > maxScore) {
      secondMaxScore = maxScore;
      secondBestMatch = bestMatch;
      maxScore = score;
      bestMatch = rule;
    } else if (score > secondMaxScore) {
      secondMaxScore = score;
      secondBestMatch = rule;
    }
  }

  const isGenericCategory = /not sure|recommend|mixed/i.test(category);

  let confidence: Confidence = 'high';
  if (maxScore >= 45 && !isGenericCategory) {
    confidence = 'high';
  } else if (maxScore >= 20 || isGenericCategory) {
    confidence = 'medium';
  } else {
    confidence = 'low';
  }

  if (
    bestMatch &&
    !isGenericCategory &&
    category.length > 2 &&
    !bestMatch.categoryPatterns.some((p) => p.test(category)) &&
    maxScore >= 40
  ) {
    contradictions.push(
      `Category was marked as "${category}", but the offered services strongly align with ${bestMatch.archetype}.`
    );
    confidence = 'medium';
  }

  if (!bestMatch || maxScore < 15) {
    return {
      schemaVersion: '2.0',
      primaryArchetype: MIXED_OTHER_DEFAULT_RULE.archetype,
      confidence: 'low',
      likelyGoal: MIXED_OTHER_DEFAULT_RULE.likelyGoal,
      customerJourney: MIXED_OTHER_DEFAULT_RULE.customerJourney,
      candidatePages: [...MIXED_OTHER_DEFAULT_RULE.candidatePages],
      requiredCapabilities: [...MIXED_OTHER_DEFAULT_RULE.requiredCapabilities],
      missingHighImpactInfo: ['primary_service_or_product_type', 'contact_method'],
      contradictions:
        contradictions.length > 0
          ? contradictions
          : ['Offer description spans multiple categories or does not match one narrow vertical.'],
      recommendedQuestionIds: [...MIXED_OTHER_DEFAULT_RULE.recommendedQuestionIds],
      source: 'rules',
      rulesVersion: 'v2.0-rules',
    };
  }

  return {
    schemaVersion: '2.0',
    primaryArchetype: bestMatch.archetype,
    secondaryArchetype: secondBestMatch && secondMaxScore >= 25 ? secondBestMatch.archetype : undefined,
    confidence,
    likelyGoal: bestMatch.likelyGoal,
    customerJourney: bestMatch.customerJourney,
    candidatePages: bestMatch.candidatePages,
    requiredCapabilities: bestMatch.requiredCapabilities,
    missingHighImpactInfo: determineMissingHighImpactInfo(bestMatch.archetype, fullText),
    contradictions,
    recommendedQuestionIds: bestMatch.recommendedQuestionIds,
    source: 'rules',
    rulesVersion: 'v2.0-rules',
  };
}

function determineMissingHighImpactInfo(archetype: Archetype, fullText: string): string[] {
  const missing: string[] = [];

  if (!/\b(phone|call|tel|email|contact|reach|whatsapp)\b/i.test(fullText)) {
    missing.push('primary_contact_method');
  }

  if (
    (archetype === 'healthcare' || archetype === 'local-service' || archetype === 'restaurant' || archetype === 'hospitality' || archetype === 'event-venue') &&
    !/\b(city|road|street|in |area|location|region|avenue)\b/i.test(fullText)
  ) {
    missing.push('physical_location_or_service_area');
  }

  if (archetype === 'healthcare' && !/\b(licensed|registered|board|accredited|certified|dr|qualified)\b/i.test(fullText)) {
    missing.push('practitioner_credentials');
  }

  if (archetype === 'restaurant' && !/\b(hours|open|mon|tue|wed|thu|fri|sat|sun)\b/i.test(fullText)) {
    missing.push('operating_hours');
  }

  return missing;
}

export function getArchetypeRuleDefaults(archetype: Archetype): {
  likelyGoal: PrimaryGoal;
  customerJourney: string;
  candidatePages: string[];
  requiredCapabilities: string[];
  recommendedQuestionIds: string[];
} {
  const rule =
    ARCHETYPE_RULES.find((r) => r.archetype === archetype) ?? MIXED_OTHER_DEFAULT_RULE;
  return {
    likelyGoal: rule.likelyGoal,
    customerJourney: rule.customerJourney,
    candidatePages: [...rule.candidatePages],
    requiredCapabilities: [...rule.requiredCapabilities],
    recommendedQuestionIds: [...rule.recommendedQuestionIds],
  };
}
