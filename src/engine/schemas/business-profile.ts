import { z } from 'zod';
import {
  validateDisplayWebsiteUrl,
  validateEmailAddress,
  validateImageUrl,
  validatePhoneNumber,
  validateSocialUrl,
  validateWhatsappTarget,
} from '../../lib/url-safety';

const optionalSafeWebUrl = z
  .string()
  .superRefine((val, ctx) => {
    if (val.trim() === '') return;
    const res = validateDisplayWebsiteUrl(val);
    if (!res.valid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.reason });
    }
  })
  .optional();

const optionalSafeSocialUrl = z
  .string()
  .superRefine((val, ctx) => {
    if (val.trim() === '') return;
    const res = validateSocialUrl(val);
    if (!res.valid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.reason });
    }
  })
  .optional();

const optionalSafePhone = z
  .string()
  .superRefine((val, ctx) => {
    if (val.trim() === '') return;
    const res = validatePhoneNumber(val);
    if (!res.valid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.reason });
    }
  })
  .optional();

const optionalSafeEmail = z
  .string()
  .superRefine((val, ctx) => {
    if (val.trim() === '') return;
    const res = validateEmailAddress(val);
    if (!res.valid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.reason });
    }
  })
  .optional();

const optionalSafeWhatsapp = z
  .string()
  .superRefine((val, ctx) => {
    if (val.trim() === '') return;
    const res = validateWhatsappTarget(val);
    if (!res.valid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.reason });
    }
  })
  .optional();

export const OperatingModelEnum = z.enum([
  'physical_storefront',
  'catalogue_without_checkout',
  'whatsapp_ordering',
  'online_store_checkout',
  'appointment_based',
  'external_booking_platform',
  'direct_phone',
  'website_enquiry_form',
  'service_area',
  'online_only_service',
  'hybrid_physical_online',
]);
export type OperatingModelType = z.infer<typeof OperatingModelEnum>;

export const ConversionObjectiveEnum = z.enum([
  'enquiries',
  'calls',
  'whatsapp',
  'bookings_external',
  'store_visit',
  'product_enquiries',
  'online_orders',
  'course_registrations',
  'portfolio',
  'brand',
  'catalogue',
]);
export type ConversionObjective = z.infer<typeof ConversionObjectiveEnum>;

export const FieldProvenanceEnum = z.enum([
  'user_provided',
  'user_confirmed',
  'verified_import',
  'ai_draft',
  'unknown',
]);
export type FieldProvenance = z.infer<typeof FieldProvenanceEnum>;

export const PrimaryGoalEnum = z.enum([
  'enquiries',
  'calls',
  'whatsapp',
  'bookings_external',
  'portfolio',
  'brand',
  'catalogue',
]);
export type PrimaryGoal = z.infer<typeof PrimaryGoalEnum>;

export const ServiceItemSchema = z.object({
  id: z.string(),
  name: z.string().min(1, 'Service name is required').max(120),
  description: z.string().max(400).optional(),
  price: z.string().max(60).optional(),
  source: z
    .enum([
      'user',
      'user_provided',
      'user_confirmed',
      'verified_existing_site',
      'verified_import',
      'ai_draft',
    ])
    .default('user_provided'),
});
export type ServiceItem = z.infer<typeof ServiceItemSchema>;

export const ContactInfoSchema = z.object({
  phone: optionalSafePhone,
  email: optionalSafeEmail,
  whatsapp: optionalSafeWhatsapp,
  address: z.string().optional(),
  website: optionalSafeWebUrl,
  hours: z.string().optional(),
});
export type ContactInfo = z.infer<typeof ContactInfoSchema>;

export const AssetSchema = z.object({
  id: z.string(),
  assetId: z.string().uuid().optional(),
  kind: z.enum(['logo', 'photo', 'document']),
  source: z.enum(['user', 'stock', 'demo']),
  url: z.string().min(1).optional(),
  alt: z.string().optional(),
  attribution: z.string().optional(),
}).superRefine((asset, ctx) => {
  if (!asset.url && !asset.assetId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['url'],
      message: 'Asset must provide either a valid url or an uploaded assetId.',
    });
    return;
  }

  if (asset.url) {
    const allowDemo = asset.source === 'demo';
    const res =
      asset.kind === 'document'
        ? validateDisplayWebsiteUrl(asset.url)
        : validateImageUrl(asset.url, { allowRelativeDemoPath: allowDemo });

    if (!res.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['url'],
        message: res.reason,
      });
    }
  }
});
export type Asset = z.infer<typeof AssetSchema>;

export function extractAssetIdsFromBusinessProfile(
  profile?: { brand?: { logoAssetId?: string }; assets?: Array<{ assetId?: string }> } | null
): string[] {
  if (!profile) {
    return [];
  }
  const ids = new Set<string>();
  if (profile.brand?.logoAssetId && profile.brand.logoAssetId.trim()) {
    ids.add(profile.brand.logoAssetId.trim());
  }
  for (const item of profile.assets || []) {
    if (item.assetId && item.assetId.trim()) {
      ids.add(item.assetId.trim());
    }
  }
  return Array.from(ids);
}

export const SocialLinksSchema = z.object({
  instagram: optionalSafeSocialUrl,
  facebook: optionalSafeSocialUrl,
  linkedin: optionalSafeSocialUrl,
  twitter: optionalSafeSocialUrl,
  youtube: optionalSafeSocialUrl,
  tiktok: optionalSafeSocialUrl,
}).optional();

export const ReferenceSiteSchema = z.object({
  url: optionalSafeWebUrl,
  preferredElements: z.string().optional(),
  notes: z.string().optional(),
}).optional();

export const CategorySpecificsSchema = z.object({
  category: z.string().optional(),
  // Restaurant
  cuisine: z.string().optional(),
  menuHighlights: z.string().optional(),
  dietaryAccommodations: z.string().optional(),
  deliveryLinks: z.string().superRefine((val, ctx) => {
    const entries = val.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    for (const entry of entries) {
      const res = validateDisplayWebsiteUrl(entry);
      if (!res.valid) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Invalid delivery link: ${res.reason}` });
        break;
      }
    }
  }).optional(),
  reservationLink: optionalSafeWebUrl,
  // Healthcare
  treatments: z.string().optional(),
  credentials: z.string().optional(),
  acceptedInsurance: z.string().optional(),
  emergencyDisclaimer: z.string().optional(),
  // Agency
  specializedPackages: z.string().optional(),
  targetIndustries: z.string().optional(),
  caseStudies: z.string().optional(),
  // Portfolio
  creatorRole: z.string().optional(),
  skills: z.string().optional(),
  featuredProjects: z.string().optional(),
  // Retail & Ecommerce
  catalogCategories: z.string().optional(),
  featuredProducts: z.string().optional(),
  priceDisplayPreference: z.string().optional(),
  orderFlow: z.string().optional(),
  catalogueSize: z.string().optional(),
  shippingCoverage: z.string().optional(),
  returnsPolicy: z.string().optional(),
  storeUrl: optionalSafeWebUrl,
  // Education
  coursesOffered: z.string().optional(),
  targetAgeGroups: z.string().optional(),
  deliveryFormat: z.string().optional(),
  facultyCredentials: z.string().optional(),
  enrollmentMethod: z.string().optional(),
  // Hospitality & Events
  propertyType: z.string().optional(),
  amenities: z.string().optional(),
  featuredEvents: z.string().optional(),
  venueCapacity: z.string().optional(),
  // Nonprofit & Personal Brand
  missionFocus: z.string().optional(),
  programsOffered: z.string().optional(),
  contributionChannel: z.string().optional(),
  topicsAndServices: z.string().optional(),
  // Local Services & Mixed
  serviceRadius: z.string().optional(),
  emergencyAvailability: z.string().optional(),
  licensingWarranty: z.string().optional(),
  primaryActivityModel: z.string().optional(),
}).optional();

export const BusinessProfileSchema = z.object({
  schemaVersion: z.literal('1.0').default('1.0'),
  businessName: z.string().trim().min(1, 'Business name is required').max(120),
  businessCategory: z.string().trim().max(120).optional(),
  inferredArchetype: z.string().trim().max(40).optional(),
  inferenceSource: z.enum(['rules', 'ai_fallback', 'user_confirmed']).optional(),
  businessType: z.string().trim().min(1, 'Business type is required').max(300),
  operatingModels: z.array(OperatingModelEnum).max(6).optional(),
  conversionObjectives: z.array(ConversionObjectiveEnum).max(6).optional(),
  primaryGoal: PrimaryGoalEnum.default('enquiries'),
  targetAudience: z.string().trim().max(300).optional(),
  location: z.string().trim().max(200).optional(),
  serviceArea: z.array(z.string().trim().max(120)).optional(),
  servicesOrProducts: z.array(ServiceItemSchema).min(1, 'At least one service or product is required'),
  differentiators: z.array(z.string().trim().max(200)).optional(),
  preferredDesignDirection: z.enum(['local-service', 'editorial', 'modern', 'creative', 'choose_for_me']).default('choose_for_me'),
  requiredPages: z.array(z.string()).default(['home', 'about', 'services', 'contact']),
  contactMethod: z.enum(['form', 'phone', 'whatsapp', 'booking_link']).default('form'),
  contact: ContactInfoSchema.optional(),
  brand: z.object({
    colors: z.array(z.string()).optional(),
    fontPreference: z.string().optional(),
    tone: z.string().optional(),
    logoAssetId: z.string().uuid('Logo asset ID must be a valid UUID.').optional(),
  }).optional(),
  assets: z.array(AssetSchema).default([]),
  businessDescription: z.string().trim().max(1200).optional(),
  existingWebsiteUrl: optionalSafeWebUrl,
  referenceSite: ReferenceSiteSchema,
  socialLinks: SocialLinksSchema,
  proofPoints: z.array(z.string().trim().max(200)).optional(),
  requiredIntegrations: z.array(z.string().trim().max(120)).optional(),
  categorySpecifics: CategorySpecificsSchema,
  additionalNotes: z.string().trim().max(1000).optional(),
  fieldProvenance: z.record(z.string(), FieldProvenanceEnum).optional(),
});

export type BusinessProfile = z.infer<typeof BusinessProfileSchema>;

