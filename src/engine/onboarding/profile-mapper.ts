import { AdaptiveQuestion, QuestionAnswerMap } from '../schemas/adaptive-question';
import {
  type Asset,
  BusinessProfile,
  BusinessProfileSchema,
  ConversionObjective,
  FieldProvenance,
  OperatingModelType,
  ServiceItem,
} from '../schemas/business-profile';
import type { Archetype, BusinessInference } from '../schemas/inference';
import {
  getRecommendedObjectivesForArchetype,
  getRecommendedOperatingModelsForArchetype,
  inferBusinessProfile,
  mapObjectiveToPrimaryGoal,
} from '../inference/rules';
import {
  validateDisplayWebsiteUrl,
  validateEmailAddress,
  validatePhoneNumber,
  validateSocialUrl,
  validateWhatsappTarget,
} from '../../lib/url-safety';

export interface OnboardingBuildProfileInput {
  businessName: string;
  businessCategory: string;
  offerDescription: string;
  inference: BusinessInference;
  operatingModels: OperatingModelType[];
  conversionObjectives: ConversionObjective[];
  answers: QuestionAnswerMap;
  selectedPages: string[];
  designDirection?: 'local-service' | 'editorial' | 'modern' | 'creative' | 'choose_for_me';
  assets?: Asset[];
  logoAssetId?: string;
}

export interface OnboardingValidationResult {
  valid: boolean;
  fieldErrors: Record<string, string>;
  generalErrors: string[];
}

export interface ProfileCompletenessSummary {
  suppliedFields: Array<{ key: string; label: string; value: string; provenance: FieldProvenance }>;
  confirmedFields: Array<{ key: string; label: string; value: string; provenance: FieldProvenance }>;
  missingOptionalFields: Array<{ key: string; label: string; reason: string }>;
}

function trimOptional(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function splitLines(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function splitDelimited(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(/[·\r\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Validates step-4 adaptive question answers using strict URL/email/phone/WhatsApp rules before submission.
 */
export function validateOnboardingAnswers(params: {
  answers: QuestionAnswerMap;
  questions: AdaptiveQuestion[];
  requireRequiredQuestions?: boolean;
}): OnboardingValidationResult {
  const fieldErrors: Record<string, string> = {};
  const generalErrors: string[] = [];

  for (const q of params.questions) {
    const raw = trimOptional(params.answers[q.id]);

    if (params.requireRequiredQuestions !== false && q.required && !raw) {
      fieldErrors[q.id] = `${q.label} is required.`;
      continue;
    }

    if (!raw) continue;

    if (q.id === 'common_contact_phone') {
      const check = validatePhoneNumber(raw);
      if (!check.valid) fieldErrors[q.id] = check.reason;
    } else if (q.id === 'common_contact_email') {
      const check = validateEmailAddress(raw);
      if (!check.valid) fieldErrors[q.id] = check.reason;
    } else if (q.id === 'common_whatsapp') {
      const check = validateWhatsappTarget(raw);
      if (!check.valid) fieldErrors[q.id] = check.reason;
    } else if (q.id === 'common_social_instagram' || q.id === 'common_social_linkedin') {
      const check = validateSocialUrl(raw);
      if (!check.valid) fieldErrors[q.id] = check.reason;
    } else if (q.type === 'url' || q.id === 'common_website_url' || q.id === 'ecom_store_url') {
      const check = validateDisplayWebsiteUrl(raw);
      if (!check.valid) fieldErrors[q.id] = check.reason;
    } else if (q.id === 'rest_delivery_takeaway' && /^https?:\/\//i.test(raw)) {
      const check = validateDisplayWebsiteUrl(raw);
      if (!check.valid) fieldErrors[q.id] = check.reason;
    }
  }

  const valid = Object.keys(fieldErrors).length === 0 && generalErrors.length === 0;
  return { valid, fieldErrors, generalErrors };
}

/**
 * Deterministically maps Step 1–4 onboarding inputs + answers into a strictly validated BusinessProfile.
 * Never fabricates phone numbers, emails, hours, addresses, credentials, prices, or proof points.
 */
export function buildBusinessProfileFromOnboarding(
  input: OnboardingBuildProfileInput
): BusinessProfile {
  const a = input.answers;
  const fieldProvenance: Record<string, FieldProvenance> = {};

  const businessName = input.businessName.trim();
  const businessCategory = input.businessCategory.trim();
  const offerDescription = input.offerDescription.trim();
  fieldProvenance.businessName = 'user_provided';
  fieldProvenance.businessCategory = 'user_provided';
  fieldProvenance.businessDescription = 'user_provided';
  // Rules/AI-inferred archetypes are NOT customer-provided facts; keep 'unknown' until user confirms
  fieldProvenance.inferredArchetype =
    input.inference.source === 'user_confirmed' ? 'user_confirmed' : 'unknown';
  fieldProvenance.operatingModels = input.operatingModels.length > 0 ? 'user_confirmed' : 'unknown';
  fieldProvenance.conversionObjectives =
    input.conversionObjectives.length > 0 ? 'user_confirmed' : 'unknown';

  // Resolve primary offerings according to archetype question IDs (never silently dropped)
  const offeringCandidates = [
    ...splitLines(a.hc_treatments),
    ...splitLines(a.rest_menu_highlights),
    ...splitLines(a.cat_product_categories),
    ...splitLines(a.ecom_product_categories),
    ...splitLines(a.svc_primary_services),
    ...splitLines(a.agn_specialized_services),
    ...splitLines(a.port_featured_projects),
    ...splitLines(a.edu_courses_offered),
    ...splitLines(a.hosp_amenities),
    ...splitLines(a.venue_primary_events),
    ...splitLines(a.np_programs),
    ...splitLines(a.pb_key_topics),
    ...splitLines(a.disambig_offerings),
  ];

  // Fallback ONLY to customer's own offerDescription words/summary if no multiline list was entered
  const servicesList: ServiceItem[] =
    offeringCandidates.length > 0
      ? offeringCandidates.slice(0, 12).map((name, idx) => ({
          id: `svc-${idx + 1}`,
          name: name.slice(0, 120),
          source: 'user_provided',
        }))
      : [
          {
            id: 'svc-1',
            name: offerDescription.slice(0, 100),
            description: offerDescription.slice(0, 350),
            source: 'user_provided',
          },
        ];
  fieldProvenance.servicesOrProducts = 'user_provided';

  // Determine conversion objective & primaryGoal cleanly without inventing contact methods
  const explicitObjectives = input.conversionObjectives;
  const answerObjectiveOverride =
    (trimOptional(a.hc_appointment_method) as ConversionObjective | undefined) ||
    (trimOptional(a.rest_reservation_channel) as ConversionObjective | undefined) ||
    (trimOptional(a.hosp_booking_channel) as ConversionObjective | undefined) ||
    (trimOptional(a.edu_enrollment_goal) as ConversionObjective | undefined) ||
    (trimOptional(a.np_contribution_channel) as ConversionObjective | undefined);

  const leadingObjective: ConversionObjective =
    explicitObjectives[0] || answerObjectiveOverride || input.inference.likelyGoal;
  const primaryGoal = mapObjectiveToPrimaryGoal(leadingObjective);

  const phone = trimOptional(a.common_contact_phone);
  const email = trimOptional(a.common_contact_email);
  const whatsapp = trimOptional(a.common_whatsapp);
  const address = trimOptional(a.common_address);
  const hours = trimOptional(a.common_hours);
  const websiteRaw = trimOptional(a.common_website_url) || trimOptional(a.ecom_store_url);
  const location = trimOptional(a.common_location_area);

  fieldProvenance['contact.phone'] = phone ? 'user_provided' : 'unknown';
  fieldProvenance['contact.email'] = email ? 'user_provided' : 'unknown';
  fieldProvenance['contact.whatsapp'] = whatsapp ? 'user_provided' : 'unknown';
  fieldProvenance['contact.address'] = address ? 'user_provided' : 'unknown';
  fieldProvenance['contact.hours'] = hours ? 'user_provided' : 'unknown';
  fieldProvenance.location = location ? 'user_provided' : 'unknown';

  const deliveryRaw = trimOptional(a.rest_delivery_takeaway);
  const reservationLink =
    websiteRaw && (leadingObjective === 'bookings_external' || primaryGoal === 'bookings_external')
      ? websiteRaw
      : undefined;

  let contactMethod: 'form' | 'phone' | 'whatsapp' | 'booking_link' = 'form';
  if ((primaryGoal === 'calls' || input.operatingModels.includes('direct_phone')) && phone) {
    contactMethod = 'phone';
  } else if (
    (primaryGoal === 'whatsapp' || input.operatingModels.includes('whatsapp_ordering')) &&
    (whatsapp || phone)
  ) {
    contactMethod = 'whatsapp';
  } else if (primaryGoal === 'bookings_external' && reservationLink) {
    contactMethod = 'booking_link';
  }

  const targetAudience =
    trimOptional(a.agn_target_industries) ||
    trimOptional(a.edu_target_students) ||
    trimOptional(a.np_community_served) ||
    trimOptional(a.pb_target_audience);
  fieldProvenance.targetAudience = targetAudience ? 'user_provided' : 'unknown';

  const serviceAreaItems = [
    trimOptional(a.svc_service_radius),
    trimOptional(a.ecom_shipping_coverage),
    location,
  ].filter((v): v is string => Boolean(v));
  const uniqueServiceArea = Array.from(new Set(serviceAreaItems));

  const differentiators = [
    trimOptional(a.hc_credentials),
    trimOptional(a.rest_dietary),
    trimOptional(a.svc_emergency_availability),
    trimOptional(a.svc_licensing_warranty),
    trimOptional(a.port_creator_role),
    trimOptional(a.hosp_property_type),
    trimOptional(a.pb_primary_discipline),
  ].filter((v): v is string => Boolean(v));

  const proofPoints = [
    ...splitDelimited(a.common_proof_points),
    ...splitDelimited(a.agn_case_study_metrics),
  ];
  fieldProvenance.proofPoints = proofPoints.length > 0 ? 'user_provided' : 'unknown';

  const instagram = trimOptional(a.common_social_instagram);
  const linkedin = trimOptional(a.common_social_linkedin);
  const socialLinks =
    instagram || linkedin
      ? {
          ...(instagram ? { instagram } : {}),
          ...(linkedin ? { linkedin } : {}),
        }
      : undefined;

  const requiredIntegrations: string[] = [];
  if (trimOptional(a.ecom_checkout_provider)) {
    requiredIntegrations.push(`checkout:${trimOptional(a.ecom_checkout_provider)}`);
  }
  if (reservationLink) {
    requiredIntegrations.push(`booking:${reservationLink}`);
  }
  if (trimOptional(a.np_contribution_channel) === 'bookings_external' && websiteRaw) {
    requiredIntegrations.push(`donation:${websiteRaw}`);
  }

  const contactObj =
    phone || email || whatsapp || address || hours || websiteRaw
      ? {
          ...(phone ? { phone } : {}),
          ...(email ? { email } : {}),
          ...(whatsapp ? { whatsapp } : {}),
          ...(address ? { address } : {}),
          ...(websiteRaw ? { website: websiteRaw } : {}),
          ...(hours ? { hours } : {}),
        }
      : undefined;

  const preferredStyle =
    input.designDirection ||
    (trimOptional(a.common_style_direction) as OnboardingBuildProfileInput['designDirection']) ||
    'choose_for_me';

  const normalizedPages = Array.from(
    new Set(['home', ...input.selectedPages.map((p) => p.trim().toLowerCase()).filter(Boolean)])
  );
  if (normalizedPages.length === 0) {
    normalizedPages.push('home', 'about', 'services', 'contact');
  }

  const finalDescription = trimOptional(a.np_mission_focus) || offerDescription;

  const categorySpecifics: Record<string, string | undefined> = {
    category: input.inference.primaryArchetype,
    cuisine: trimOptional(a.rest_cuisine),
    menuHighlights: trimOptional(a.rest_menu_highlights),
    dietaryAccommodations: trimOptional(a.rest_dietary),
    deliveryLinks:
      deliveryRaw && /^https?:\/\//i.test(deliveryRaw) ? deliveryRaw : undefined,
    reservationLink,
    treatments: trimOptional(a.hc_treatments),
    credentials: trimOptional(a.hc_credentials),
    emergencyDisclaimer: trimOptional(a.hc_emergency_disclaimer),
    specializedPackages: trimOptional(a.agn_specialized_services),
    targetIndustries: trimOptional(a.agn_target_industries),
    caseStudies: trimOptional(a.agn_case_study_metrics),
    creatorRole: trimOptional(a.port_creator_role) || trimOptional(a.pb_primary_discipline),
    skills: trimOptional(a.port_skills),
    featuredProjects: trimOptional(a.port_featured_projects),
    catalogCategories:
      trimOptional(a.cat_product_categories) || trimOptional(a.ecom_product_categories),
    featuredProducts: trimOptional(a.cat_featured_products),
    priceDisplayPreference: trimOptional(a.cat_price_display),
    orderFlow:
      trimOptional(a.ecom_checkout_provider) ||
      (deliveryRaw && !/^https?:\/\//i.test(deliveryRaw) ? deliveryRaw : undefined),
    catalogueSize: trimOptional(a.ecom_catalogue_size),
    shippingCoverage: trimOptional(a.ecom_shipping_coverage),
    returnsPolicy: trimOptional(a.ecom_returns_policy),
    storeUrl: trimOptional(a.ecom_store_url),
    coursesOffered: trimOptional(a.edu_courses_offered),
    targetAgeGroups: trimOptional(a.edu_target_students),
    deliveryFormat: trimOptional(a.edu_delivery_format),
    enrollmentMethod: trimOptional(a.edu_enrollment_goal),
    propertyType: trimOptional(a.hosp_property_type),
    amenities: trimOptional(a.hosp_amenities),
    featuredEvents: trimOptional(a.venue_primary_events),
    venueCapacity: trimOptional(a.venue_capacity_type),
    missionFocus: trimOptional(a.np_mission_focus),
    programsOffered: trimOptional(a.np_programs),
    contributionChannel: trimOptional(a.np_contribution_channel),
    topicsAndServices: trimOptional(a.pb_key_topics),
    serviceRadius: trimOptional(a.svc_service_radius),
    emergencyAvailability: trimOptional(a.svc_emergency_availability),
    licensingWarranty: trimOptional(a.svc_licensing_warranty),
    primaryActivityModel: trimOptional(a.disambig_business_model),
  };

  // Strip undefined keys cleanly from categorySpecifics
  const cleanCategorySpecifics: Record<string, string> = {};
  for (const [k, v] of Object.entries(categorySpecifics)) {
    if (v !== undefined) {
      cleanCategorySpecifics[k] = v;
    }
  }

  return BusinessProfileSchema.parse({
    schemaVersion: '1.0',
    businessName,
    businessCategory,
    inferredArchetype: input.inference.primaryArchetype,
    inferenceSource: input.inference.source,
    businessType: `${businessCategory}: ${offerDescription.slice(0, 100)}`,
    operatingModels: input.operatingModels,
    conversionObjectives:
      explicitObjectives.length > 0 ? explicitObjectives : [leadingObjective],
    primaryGoal,
    ...(targetAudience ? { targetAudience } : {}),
    ...(location ? { location } : {}),
    ...(uniqueServiceArea.length > 0 ? { serviceArea: uniqueServiceArea } : {}),
    servicesOrProducts: servicesList,
    ...(differentiators.length > 0 ? { differentiators } : {}),
    preferredDesignDirection: preferredStyle,
    requiredPages: normalizedPages,
    contactMethod,
    ...(contactObj ? { contact: contactObj } : {}),
    ...(input.logoAssetId ? { brand: { logoAssetId: input.logoAssetId } } : {}),
    assets: input.assets ? [...input.assets] : [],
    businessDescription: finalDescription,
    ...(websiteRaw ? { existingWebsiteUrl: websiteRaw } : {}),
    ...(socialLinks ? { socialLinks } : {}),
    ...(proofPoints.length > 0 ? { proofPoints } : {}),
    ...(requiredIntegrations.length > 0 ? { requiredIntegrations } : {}),
    categorySpecifics: cleanCategorySpecifics,
    ...(trimOptional(a.common_additional_notes)
      ? { additionalNotes: trimOptional(a.common_additional_notes) }
      : {}),
    fieldProvenance,
  });
}

/**
 * Produces an explicit transparency breakdown for Step 5 review:
 * supplied vs confirmed vs omitted (missing) details.
 */
export function summarizeProfileCompleteness(
  profile: BusinessProfile
): ProfileCompletenessSummary {
  const suppliedFields: ProfileCompletenessSummary['suppliedFields'] = [];
  const confirmedFields: ProfileCompletenessSummary['confirmedFields'] = [];
  const missingOptionalFields: ProfileCompletenessSummary['missingOptionalFields'] = [];

  suppliedFields.push({
    key: 'businessName',
    label: 'Business Name',
    value: profile.businessName,
    provenance: profile.fieldProvenance?.businessName ?? 'user_provided',
  });
  suppliedFields.push({
    key: 'servicesOrProducts',
    label: 'Offerings Count',
    value: `${profile.servicesOrProducts.length} offering(s)`,
    provenance: 'user_provided',
  });

  if (profile.location) {
    suppliedFields.push({
      key: 'location',
      label: 'City / Region',
      value: profile.location,
      provenance: profile.fieldProvenance?.location ?? 'user_provided',
    });
  } else {
    missingOptionalFields.push({
      key: 'location',
      label: 'City / Region',
      reason: 'Not supplied; location badges will stay omitted.',
    });
  }

  if (profile.contact?.phone) {
    suppliedFields.push({
      key: 'contact.phone',
      label: 'Phone',
      value: profile.contact.phone,
      provenance: profile.fieldProvenance?.['contact.phone'] ?? 'user_provided',
    });
  } else {
    missingOptionalFields.push({
      key: 'contact.phone',
      label: 'Phone Number',
      reason: 'Not supplied; click-to-call actions will be omitted.',
    });
  }

  if (profile.contact?.email) {
    suppliedFields.push({
      key: 'contact.email',
      label: 'Email',
      value: profile.contact.email,
      provenance: profile.fieldProvenance?.['contact.email'] ?? 'user_provided',
    });
  } else {
    missingOptionalFields.push({
      key: 'contact.email',
      label: 'Contact Email',
      reason: 'Not supplied; public email address will stay omitted.',
    });
  }

  if (profile.contact?.whatsapp) {
    suppliedFields.push({
      key: 'contact.whatsapp',
      label: 'WhatsApp',
      value: profile.contact.whatsapp,
      provenance: profile.fieldProvenance?.['contact.whatsapp'] ?? 'user_provided',
    });
  }

  if (profile.contact?.address) {
    suppliedFields.push({
      key: 'contact.address',
      label: 'Street Address',
      value: profile.contact.address,
      provenance: profile.fieldProvenance?.['contact.address'] ?? 'user_provided',
    });
  }

  if (profile.contact?.hours) {
    suppliedFields.push({
      key: 'contact.hours',
      label: 'Opening Hours',
      value: profile.contact.hours,
      provenance: profile.fieldProvenance?.['contact.hours'] ?? 'user_provided',
    });
  } else {
    missingOptionalFields.push({
      key: 'contact.hours',
      label: 'Operating Hours',
      reason: 'Not supplied; Location & Hours schedule will not invent hours.',
    });
  }

  if (profile.proofPoints && profile.proofPoints.length > 0) {
    suppliedFields.push({
      key: 'proofPoints',
      label: 'Business-provided proof points',
      value: profile.proofPoints.join(' · '),
      provenance: profile.fieldProvenance?.proofPoints ?? 'user_provided',
    });
  } else {
    missingOptionalFields.push({
      key: 'proofPoints',
      label: 'Customer-provided achievements or testimonials',
      reason: 'None supplied; no testimonials or ratings will be invented.',
    });
  }

  confirmedFields.push({
    key: 'inferredArchetype',
    label: 'Business Archetype',
    value: profile.inferredArchetype || profile.businessCategory || profile.businessType,
    provenance: profile.fieldProvenance?.inferredArchetype ?? 'unknown',
  });
  if (profile.operatingModels && profile.operatingModels.length > 0) {
    confirmedFields.push({
      key: 'operatingModels',
      label: 'Operating Model(s)',
      value: profile.operatingModels.join(', '),
      provenance: profile.fieldProvenance?.operatingModels ?? 'user_confirmed',
    });
  }
  if (profile.conversionObjectives && profile.conversionObjectives.length > 0) {
    confirmedFields.push({
      key: 'conversionObjectives',
      label: 'Conversion Objective(s)',
      value: profile.conversionObjectives.join(', '),
      provenance: profile.fieldProvenance?.conversionObjectives ?? 'user_confirmed',
    });
  }
  confirmedFields.push({
    key: 'primaryGoal',
    label: 'Primary Website Objective',
    value: profile.primaryGoal,
    provenance: profile.fieldProvenance?.conversionObjectives ?? 'user_confirmed',
  });

  return { suppliedFields, confirmedFields, missingOptionalFields };
}

export interface HydratedWizardState {
  businessName: string;
  businessCategory: string;
  offerDescription: string;
  inference: BusinessInference;
  operatingModels: OperatingModelType[];
  conversionObjectives: ConversionObjective[];
  answers: QuestionAnswerMap;
  selectedPages: string[];
  designDirection: 'local-service' | 'editorial' | 'modern' | 'creative' | 'choose_for_me';
  assets: Asset[];
  logoAssetId?: string;
}

/**
 * Reconstructs onboarding wizard state cleanly from a persisted BusinessProfile without inventing missing values.
 */
export function hydrateWizardFromBusinessProfile(profile: BusinessProfile): HydratedWizardState {
  const category = profile.businessCategory || profile.businessType || 'Not sure / Recommend for me';
  const offerDescription = profile.businessDescription || '';

  const baseInference = inferBusinessProfile({
    businessName: profile.businessName,
    category,
    offerDescription: offerDescription || profile.businessType,
  });

  const inferredArch = (profile.inferredArchetype ||
    profile.categorySpecifics?.category ||
    baseInference.primaryArchetype) as Archetype;

  const inferredSource =
    profile.fieldProvenance?.inferredArchetype === 'user_confirmed'
      ? 'user_confirmed'
      : (profile.inferenceSource ?? 'rules');

  const inference: BusinessInference = {
    ...baseInference,
    primaryArchetype: inferredArch,
    source: inferredSource,
    confidence: inferredSource === 'user_confirmed' ? 'high' : baseInference.confidence,
  };

  const operatingModels: OperatingModelType[] =
    profile.operatingModels && profile.operatingModels.length > 0
      ? [...profile.operatingModels]
      : getRecommendedOperatingModelsForArchetype(inferredArch).slice(0, 2);

  const conversionObjectives: ConversionObjective[] =
    profile.conversionObjectives && profile.conversionObjectives.length > 0
      ? [...profile.conversionObjectives]
      : getRecommendedObjectivesForArchetype(inferredArch, operatingModels).slice(0, 2);

  const spec = profile.categorySpecifics ?? {};
  const answers: QuestionAnswerMap = {};

  if (profile.contact?.phone) answers.common_contact_phone = profile.contact.phone;
  if (profile.contact?.whatsapp) answers.common_whatsapp = profile.contact.whatsapp;
  if (profile.contact?.email) answers.common_contact_email = profile.contact.email;
  if (profile.location) answers.common_location_area = profile.location;
  if (profile.contact?.address) answers.common_address = profile.contact.address;
  if (profile.contact?.hours) answers.common_hours = profile.contact.hours;
  if (profile.existingWebsiteUrl || profile.contact?.website) {
    answers.common_website_url = profile.existingWebsiteUrl || profile.contact?.website;
  }
  if (profile.socialLinks?.instagram) {
    answers.common_social_instagram = profile.socialLinks.instagram;
  }
  if (profile.socialLinks?.linkedin) {
    answers.common_social_linkedin = profile.socialLinks.linkedin;
  }
  if (profile.proofPoints && profile.proofPoints.length > 0) {
    answers.common_proof_points = profile.proofPoints.join(' · ');
  }
  if (profile.additionalNotes) answers.common_additional_notes = profile.additionalNotes;
  if (profile.preferredDesignDirection) answers.common_style_direction = profile.preferredDesignDirection;

  if (typeof spec.treatments === 'string' && spec.treatments) answers.hc_treatments = spec.treatments;
  if (typeof spec.credentials === 'string' && spec.credentials) answers.hc_credentials = spec.credentials;
  if (typeof spec.emergencyDisclaimer === 'string' && spec.emergencyDisclaimer) {
    answers.hc_emergency_disclaimer = spec.emergencyDisclaimer;
  }
  if (typeof spec.cuisine === 'string' && spec.cuisine) answers.rest_cuisine = spec.cuisine;
  if (typeof spec.menuHighlights === 'string' && spec.menuHighlights) {
    answers.rest_menu_highlights = spec.menuHighlights;
  }
  if (typeof spec.dietaryAccommodations === 'string' && spec.dietaryAccommodations) {
    answers.rest_dietary = spec.dietaryAccommodations;
  }
  if (typeof spec.deliveryLinks === 'string' && spec.deliveryLinks) {
    answers.rest_delivery_takeaway = spec.deliveryLinks;
  }
  if (typeof spec.reservationLink === 'string' && spec.reservationLink) {
    answers.common_website_url = answers.common_website_url || spec.reservationLink;
  }
  if (typeof spec.catalogCategories === 'string' && spec.catalogCategories) {
    if (inferredArch === 'ecommerce') {
      answers.ecom_product_categories = spec.catalogCategories;
    } else {
      answers.cat_product_categories = spec.catalogCategories;
    }
  }
  if (typeof spec.featuredProducts === 'string' && spec.featuredProducts) {
    answers.cat_featured_products = spec.featuredProducts;
  }
  if (typeof spec.priceDisplayPreference === 'string' && spec.priceDisplayPreference) {
    answers.cat_price_display = spec.priceDisplayPreference;
  }
  if (typeof spec.catalogueSize === 'string' && spec.catalogueSize) {
    answers.ecom_catalogue_size = spec.catalogueSize;
  }
  if (typeof spec.shippingCoverage === 'string' && spec.shippingCoverage) {
    answers.ecom_shipping_coverage = spec.shippingCoverage;
  }
  if (typeof spec.returnsPolicy === 'string' && spec.returnsPolicy) {
    answers.ecom_returns_policy = spec.returnsPolicy;
  }
  if (typeof spec.orderFlow === 'string' && spec.orderFlow) {
    answers.ecom_checkout_provider = spec.orderFlow;
  }
  if (typeof spec.storeUrl === 'string' && spec.storeUrl) {
    answers.ecom_store_url = spec.storeUrl;
  }
  if (typeof spec.serviceRadius === 'string' && spec.serviceRadius) {
    answers.svc_service_radius = spec.serviceRadius;
  }
  if (typeof spec.emergencyAvailability === 'string' && spec.emergencyAvailability) {
    answers.svc_emergency_availability = spec.emergencyAvailability;
  }
  if (typeof spec.licensingWarranty === 'string' && spec.licensingWarranty) {
    answers.svc_licensing_warranty = spec.licensingWarranty;
  }
  if (typeof spec.specializedPackages === 'string' && spec.specializedPackages) {
    answers.agn_specialized_services = spec.specializedPackages;
  }
  if (typeof spec.targetIndustries === 'string' && spec.targetIndustries) {
    answers.agn_target_industries = spec.targetIndustries;
  }
  if (typeof spec.caseStudies === 'string' && spec.caseStudies) {
    answers.agn_case_study_metrics = spec.caseStudies;
  }
  if (typeof spec.creatorRole === 'string' && spec.creatorRole) {
    if (inferredArch === 'personal-brand') {
      answers.pb_primary_discipline = spec.creatorRole;
    } else {
      answers.port_creator_role = spec.creatorRole;
    }
  }
  if (typeof spec.skills === 'string' && spec.skills) {
    answers.port_skills = spec.skills;
  }
  if (typeof spec.featuredProjects === 'string' && spec.featuredProjects) {
    answers.port_featured_projects = spec.featuredProjects;
  }
  if (typeof spec.coursesOffered === 'string' && spec.coursesOffered) {
    answers.edu_courses_offered = spec.coursesOffered;
  }
  if (typeof spec.targetAgeGroups === 'string' && spec.targetAgeGroups) {
    answers.edu_target_students = spec.targetAgeGroups;
  }
  if (typeof spec.deliveryFormat === 'string' && spec.deliveryFormat) {
    answers.edu_delivery_format = spec.deliveryFormat;
  }
  if (typeof spec.enrollmentMethod === 'string' && spec.enrollmentMethod) {
    answers.edu_enrollment_goal = spec.enrollmentMethod;
  }
  if (typeof spec.propertyType === 'string' && spec.propertyType) {
    answers.hosp_property_type = spec.propertyType;
  }
  if (typeof spec.amenities === 'string' && spec.amenities) {
    answers.hosp_amenities = spec.amenities;
  }
  if (typeof spec.featuredEvents === 'string' && spec.featuredEvents) {
    answers.venue_primary_events = spec.featuredEvents;
  }
  if (typeof spec.venueCapacity === 'string' && spec.venueCapacity) {
    answers.venue_capacity_type = spec.venueCapacity;
  }
  if (typeof spec.missionFocus === 'string' && spec.missionFocus) {
    answers.np_mission_focus = spec.missionFocus;
  }
  if (typeof spec.programsOffered === 'string' && spec.programsOffered) {
    answers.np_programs = spec.programsOffered;
  }
  if (typeof spec.contributionChannel === 'string' && spec.contributionChannel) {
    answers.np_contribution_channel = spec.contributionChannel;
  }
  if (typeof spec.topicsAndServices === 'string' && spec.topicsAndServices) {
    answers.pb_key_topics = spec.topicsAndServices;
  }
  if (typeof spec.primaryActivityModel === 'string' && spec.primaryActivityModel) {
    answers.disambig_business_model = spec.primaryActivityModel;
  }

  return {
    businessName: profile.businessName,
    businessCategory: category,
    offerDescription,
    inference,
    operatingModels,
    conversionObjectives,
    answers,
    selectedPages:
      profile.requiredPages && profile.requiredPages.length > 0
        ? [...profile.requiredPages]
        : ['home', 'about', 'services', 'contact'],
    designDirection: profile.preferredDesignDirection || 'choose_for_me',
    assets: profile.assets ? [...profile.assets] : [],
    logoAssetId:
      profile.brand?.logoAssetId ||
      profile.assets?.find((a) => a.kind === 'logo')?.assetId ||
      undefined,
  };
}
