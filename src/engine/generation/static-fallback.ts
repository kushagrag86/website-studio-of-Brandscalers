import { DesignFamily, getPresetForFamily } from '../design/presets';
import { BusinessProfile } from '../schemas/business-profile';
import {
  Page,
  SafeAction,
  Section,
  WebsiteDocument,
  WebsiteDocumentSchema,
} from '../schemas/website-document';
import { normalizeRequiredPagesFromProfile, GENERATION_PIPELINE_VERSION } from './schemas';
import { validatePhoneNumber } from '../../lib/url-safety';

const CATEGORY_FAMILY_DEFAULTS: Array<{ keywords: string[]; family: DesignFamily; preset?: string }> = [
  { keywords: ['restaurant', 'cafe', 'food', 'bakery', 'catering'], family: 'editorial', preset: 'Warm restaurant' },
  { keywords: ['luxury', 'fashion', 'spa', 'architecture', 'editorial', 'beauty'], family: 'editorial', preset: 'Quiet luxury' },
  { keywords: ['creative', 'studio', 'portfolio', 'photo', 'design', 'art'], family: 'creative', preset: 'Dark premium' },
  { keywords: ['agency', 'consulting', 'finance', 'legal', 'software', 'saas', 'education'], family: 'modern', preset: 'Corporate navy' },
  { keywords: ['health', 'dental', 'clinic', 'medical', 'wellness', 'nonprofit'], family: 'local-service', preset: 'Warm clinic' },
];

function selectDesignFamily(profile: BusinessProfile): { family: DesignFamily; preset: string } {
  if (profile.preferredDesignDirection && profile.preferredDesignDirection !== 'choose_for_me') {
    const family = profile.preferredDesignDirection;
    const { presetName } = getPresetForFamily(family);
    return { family, preset: presetName };
  }

  const hay = `${profile.businessType} ${profile.categorySpecifics?.category || ''}`.toLowerCase();
  for (const rule of CATEGORY_FAMILY_DEFAULTS) {
    if (rule.keywords.some((kw) => hay.includes(kw))) {
      const { presetName } = getPresetForFamily(rule.family, rule.preset);
      return { family: rule.family, preset: presetName };
    }
  }

  const { presetName } = getPresetForFamily('local-service');
  return { family: 'local-service', preset: presetName };
}

function buildVerifiedPrimaryCta(profile: BusinessProfile): SafeAction {
  const phone = profile.contact?.phone?.trim();
  const whatsapp = profile.contact?.whatsapp?.trim();
  const email = profile.contact?.email?.trim();

  if (profile.primaryGoal === 'calls' && phone) {
    return {
      label: 'Call Now',
      type: 'tel',
      target: phone,
      style: 'primary',
    };
  }

  if (profile.primaryGoal === 'whatsapp' && (whatsapp || phone)) {
    const phoneCheck = validatePhoneNumber(whatsapp || phone || '');
    const digits = phoneCheck.valid ? phoneCheck.normalized.replace(/[^\d]/g, '') : '';
    if (digits) {
      return {
        label: 'Message on WhatsApp',
        type: 'whatsapp',
        target: digits,
        style: 'primary',
      };
    }
  }

  if (profile.primaryGoal === 'enquiries' && email && !phone) {
    return {
      label: 'Send an Email',
      type: 'mailto',
      target: email,
      style: 'primary',
    };
  }

  return {
    label:
      profile.primaryGoal === 'catalogue'
        ? 'Browse Offerings'
        : profile.primaryGoal === 'portfolio'
          ? 'View Services'
          : 'Get in Touch',
    type: 'internal-link',
    target:
      profile.primaryGoal === 'catalogue' || profile.primaryGoal === 'portfolio'
        ? 'services'
        : 'contact',
    style: 'primary',
  };
}

function buildNavLinks(slugs: string[]): Array<{ label: string; slug: string }> {
  const labels: Record<string, string> = {
    home: 'Home',
    about: 'About',
    services: 'Services',
    contact: 'Contact',
    faq: 'FAQ',
    gallery: 'Gallery',
    catalogue: 'Catalogue',
    portfolio: 'Work',
  };

  return slugs.slice(0, 8).map((slug) => ({
    label: labels[slug] || slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' '),
    slug,
  }));
}

function isUuid(value: string | undefined): value is string {
  return Boolean(
    value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function createHeaderSection(profile: BusinessProfile, navLinks: Array<{ label: string; slug: string }>, primaryCta: SafeAction, pageSlug: string): Section {
  const logoAsset = (profile.assets || []).find((a) => a.kind === 'logo');
  const resolvedLogoAssetId = isUuid(logoAsset?.assetId)
    ? logoAsset!.assetId
    : isUuid(profile.brand?.logoAssetId)
      ? profile.brand!.logoAssetId
      : undefined;
  const verifiedPhone = profile.contact?.phone?.trim() || undefined;

  return {
    id: `${pageSlug}-site-header`,
    type: 'site-header',
    version: 1,
    visible: true,
    props: {
      businessName: profile.businessName.slice(0, 80),
      ...(profile.location ? { tagline: profile.location.slice(0, 120) } : {}),
      ...(logoAsset?.url ? { logoUrl: logoAsset.url } : {}),
      ...(resolvedLogoAssetId
        ? {
            logoAsset: {
              assetId: resolvedLogoAssetId,
              role: 'logo' as const,
              ...(logoAsset?.alt ? { alt: logoAsset.alt.slice(0, 300) } : {}),
            },
          }
        : {}),
      navLinks,
      cta: primaryCta,
      ...(verifiedPhone ? { phone: verifiedPhone } : {}),
    },
  };
}

function createFooterSection(profile: BusinessProfile, navLinks: Array<{ label: string; slug: string }>, pageSlug: string): Section {
  const safeDescription = (
    profile.businessDescription?.trim() ||
    `${profile.businessName} provides ${profile.businessType}.`
  );
  const verifiedPhone = profile.contact?.phone?.trim() || undefined;
  const verifiedEmail = profile.contact?.email?.trim() || undefined;
  const verifiedAddress = profile.contact?.address?.trim() || undefined;

  return {
    id: `${pageSlug}-site-footer`,
    type: 'site-footer',
    version: 1,
    visible: true,
    props: {
      businessName: profile.businessName.slice(0, 80),
      tagline: safeDescription.slice(0, 140),
      copyrightYear: new Date().getFullYear(),
      links: navLinks,
      ...(verifiedPhone ? { phone: verifiedPhone } : {}),
      ...(verifiedEmail ? { email: verifiedEmail } : {}),
      ...(verifiedAddress ? { address: verifiedAddress } : {}),
      demoNotice: 'Static reusable-template website built from verified business details.',
    },
  };
}

/**
 * Assemble a complete, schema-valid, category-aware static website exclusively from verified
 * customer profile inputs and supplied assets. Zero fabricated reviews, credentials, prices, or contacts.
 * Zero customer credits charged.
 */
export function buildStaticFallbackWebsiteDocument(params: {
  projectId: string;
  businessProfileId?: string;
  profile: BusinessProfile;
  durationMs?: number;
}): WebsiteDocument {
  const { profile } = params;
  const { family, preset } = selectDesignFamily(profile);
  const safeDescription = (
    profile.businessDescription?.trim() ||
    `${profile.businessName} provides ${profile.businessType}.`
  );
  const { tokens } = getPresetForFamily(family, preset);
  const requiredSlugs = normalizeRequiredPagesFromProfile(profile);
  const navLinks = buildNavLinks(requiredSlugs);
  const primaryCta = buildVerifiedPrimaryCta(profile);
  const secondaryCta: SafeAction = {
    label: 'Explore Services',
    type: 'internal-link',
    target: 'services',
    style: 'outline',
  };

  const userPhotos = (profile.assets || []).filter((a) => a.kind === 'photo');
  const heroPhoto = userPhotos[0];

  const offerings = (profile.servicesOrProducts || []).map((item, idx) => ({
    id: item.id || `offering-${idx + 1}`,
    title: item.name.slice(0, 80),
    description: (
      item.description?.trim() ||
      `${item.name} tailored for ${profile.targetAudience || 'our customers'}.`
    ).slice(0, 250),
    ...(item.price ? { badge: item.price.slice(0, 40) } : {}),
    action: {
      label: 'Enquire',
      type: 'internal-link' as const,
      target: 'contact',
      style: 'outline' as const,
    },
  }));

  const verifiedBullets = [
    ...(profile.differentiators || []),
    ...(profile.proofPoints || []),
  ]
    .map((b) => b.trim())
    .filter((b) => b.length > 0)
    .slice(0, 6);

  const pages: Page[] = [];

  for (const slug of requiredSlugs) {
    const header = createHeaderSection(profile, navLinks, primaryCta, slug);
    const footer = createFooterSection(profile, navLinks, slug);

    if (slug === 'home') {
      const homeSections: Section[] = [
        header,
        {
          id: 'home-hero',
          type: 'hero-split',
          version: 1,
          visible: true,
          props: {
            eyebrow: profile.businessType.slice(0, 80),
            title: profile.businessName.slice(0, 140),
            lead: safeDescription.slice(0, 400),
            primaryCta,
            secondaryCta,
            ...(profile.location ? { badgeText: profile.location.slice(0, 60) } : {}),
            ...(heroPhoto?.url ? { mediaUrl: heroPhoto.url, mediaAlt: heroPhoto.alt || `${profile.businessName} overview` } : {}),
            ...(heroPhoto && isUuid(heroPhoto.assetId)
              ? {
                  mediaAsset: {
                    assetId: heroPhoto.assetId,
                    role: 'hero' as const,
                    alt: (heroPhoto.alt || `${profile.businessName} overview`).slice(0, 300),
                  },
                }
              : {}),
          },
        },
        {
          id: 'home-services',
          type: 'service-grid',
          version: 1,
          visible: true,
          props: {
            eyebrow: 'What We Offer',
            heading: `Core Offerings from ${profile.businessName}`.slice(0, 120),
            subheading: profile.targetAudience
              ? `Designed for ${profile.targetAudience}`.slice(0, 300)
              : undefined,
            services: offerings.slice(0, 6),
            columns: offerings.length >= 4 ? '2' : '3',
          },
        },
      ];

      if (userPhotos.length >= 2) {
        homeSections.push({
          id: 'home-gallery',
          type: 'gallery-grid',
          version: 1,
          visible: true,
          props: {
            eyebrow: 'Visual Showcase',
            heading: `${profile.businessName} Gallery`.slice(0, 120),
            items: userPhotos.slice(0, 6).map((asset, idx) => ({
              id: asset.id || `photo-${idx + 1}`,
              title: asset.alt?.slice(0, 60) || `${profile.businessName} Photo ${idx + 1}`,
              ...(asset.url ? { mediaUrl: asset.url } : {}),
              ...(isUuid(asset.assetId)
                ? {
                    mediaAsset: {
                      assetId: asset.assetId,
                      role: 'gallery' as const,
                      ...(asset.alt ? { alt: asset.alt.slice(0, 300) } : {}),
                    },
                  }
                : {}),
              aspectRatio: '4/3' as const,
            })),
          },
        });
      }

      homeSections.push({
        id: 'home-cta',
        type: 'call-to-action',
        version: 1,
        visible: true,
        props: {
          eyebrow: 'Ready to Connect',
          title: `Work with ${profile.businessName}`.slice(0, 120),
          description: `Reach out with your requirements for ${offerings[0]?.title || 'our services'} and our team will respond directly.`.slice(0, 350),
          primaryCta,
          secondaryCta: {
            label: 'Contact Page',
            type: 'internal-link',
            target: 'contact',
            style: 'outline',
          },
        },
      });

      homeSections.push(footer);

      pages.push({
        id: 'page-home',
        slug: 'home',
        title: 'Home',
        purpose: `Main overview for ${profile.businessName}`,
        seo: {
          title: `${profile.businessName} | Home`.slice(0, 100),
          description: safeDescription.slice(0, 200),
        },
        sections: homeSections,
      });
      continue;
    }

    if (slug === 'about') {
      const aboutSections: Section[] = [
        header,
        {
          id: 'about-hero',
          type: 'hero-centered',
          version: 1,
          visible: true,
          props: {
            eyebrow: 'About Us',
            title: `About ${profile.businessName}`.slice(0, 140),
            lead: safeDescription.slice(0, 400),
            primaryCta,
            backgroundVariant: 'surface',
          },
        },
        {
          id: 'about-story',
          type: 'feature-row',
          version: 1,
          visible: true,
          props: {
            eyebrow: 'Our Focus',
            title: `Serving ${profile.targetAudience || 'Customers'}`.slice(0, 120),
            description: (
              profile.location
                ? `${profile.businessName} operates in ${profile.location}, focused on delivering ${offerings.map((o) => o.title).join(', ')}.`
                : `${profile.businessName} is focused on delivering ${offerings.map((o) => o.title).join(', ')}.`
            ).slice(0, 500),
            ...(verifiedBullets.length > 0 ? { bullets: verifiedBullets } : {}),
            ...(userPhotos[1] ? { mediaUrl: userPhotos[1].url, mediaAlt: `${profile.businessName} details` } : {}),
            cta: {
              label: 'See Services',
              type: 'internal-link',
              target: 'services',
              style: 'primary',
            },
            mediaPosition: 'right',
          },
        },
        footer,
      ];

      pages.push({
        id: 'page-about',
        slug: 'about',
        title: 'About',
        purpose: `Background and focus of ${profile.businessName}`,
        seo: {
          title: `About ${profile.businessName}`.slice(0, 100),
          description: `Learn about ${profile.businessName} and ${profile.targetAudience || 'our approach'}.`.slice(0, 200),
        },
        sections: aboutSections,
      });
      continue;
    }

    if (slug === 'services') {
      pages.push({
        id: 'page-services',
        slug: 'services',
        title: 'Services',
        purpose: `Offerings provided by ${profile.businessName}`,
        seo: {
          title: `Services | ${profile.businessName}`.slice(0, 100),
          description: `Explore offerings from ${profile.businessName}: ${offerings.map((o) => o.title).join(', ')}`.slice(0, 200),
        },
        sections: [
          header,
          {
            id: 'services-hero',
            type: 'hero-centered',
            version: 1,
            visible: true,
            props: {
              eyebrow: 'Offerings',
              title: `${profile.businessName} Services`.slice(0, 140),
              lead: `Detailed overview of the services and solutions available through ${profile.businessName}.`.slice(0, 400),
              primaryCta,
              backgroundVariant: 'default',
            },
          },
          {
            id: 'services-grid',
            type: 'service-grid',
            version: 1,
            visible: true,
            props: {
              heading: 'Available Services & Products',
              services: offerings.slice(0, 12),
              columns: offerings.length >= 4 ? '2' : '3',
            },
          },
          {
            id: 'services-faq',
            type: 'faq-accordion',
            version: 1,
            visible: true,
            props: {
              heading: 'Frequently Asked Questions',
              items: [
                {
                  id: 'faq-1',
                  question: `How can I enquire about ${offerings[0]?.title || 'your services'}?`,
                  answer: 'Use our Contact page or available direct contact links to share what you need.',
                },
                {
                  id: 'faq-2',
                  question: 'Who are these offerings suited for?',
                  answer: `Our work is designed for ${profile.targetAudience || 'clients seeking reliable support'}.`,
                },
              ],
            },
          },
          footer,
        ],
      });
      continue;
    }

    if (slug === 'contact') {
      const contactSections: Section[] = [
        header,
        {
          id: 'contact-hero',
          type: 'hero-centered',
          version: 1,
          visible: true,
          props: {
            eyebrow: 'Contact',
            title: `Contact ${profile.businessName}`.slice(0, 140),
            lead: 'Send an enquiry or connect using the verified contact options below.',
            primaryCta,
            backgroundVariant: 'surface',
          },
        },
        {
          id: 'contact-form',
          type: 'contact-form',
          version: 1,
          visible: true,
          props: {
            heading: 'Send an Enquiry',
            subheading: `Share your message for ${profile.businessName}.`,
            fields: [
              { name: 'fullName', label: 'Your Name', type: 'text', required: true, placeholder: 'Enter your name' },
              { name: 'email', label: 'Email Address', type: 'email', required: true, placeholder: 'you@example.com' },
              { name: 'message', label: 'How can we help?', type: 'textarea', required: true, placeholder: 'Tell us what you need...' },
            ],
            submitButtonText: 'Send Enquiry',
            isDemoMode: true,
            successMessage: 'Thank you. Your enquiry preview has been recorded.',
          },
        },
      ];

      // Only include location-hours when verified address AND hours were explicitly provided.
      const address = profile.contact?.address?.trim();
      const hours = profile.contact?.hours?.trim();
      if (address && hours) {
        contactSections.push({
          id: 'contact-location-hours',
          type: 'location-hours',
          version: 1,
          visible: true,
          props: {
            heading: 'Location & Opening Hours',
            address: address.slice(0, 200),
            ...(profile.contact?.phone?.trim() ? { phone: profile.contact.phone.trim() } : {}),
            ...(profile.contact?.email?.trim() ? { email: profile.contact.email.trim() } : {}),
            schedule: [{ days: 'Hours', hours: hours.slice(0, 40) }],
            mapPlaceholderText: `Location: ${address.slice(0, 100)}`,
          },
        });
      }

      contactSections.push(footer);

      pages.push({
        id: 'page-contact',
        slug: 'contact',
        title: 'Contact',
        purpose: `Contact details and enquiry form for ${profile.businessName}`,
        seo: {
          title: `Contact | ${profile.businessName}`.slice(0, 100),
          description: `Get in touch with ${profile.businessName}.`.slice(0, 200),
        },
        sections: contactSections,
      });
      continue;
    }

    // Any additional customer-requested pages (e.g., faq, gallery, portfolio)
    pages.push({
      id: `page-${slug}`,
      slug,
      title: slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' '),
      purpose: `${slug} information for ${profile.businessName}`,
      seo: {
        title: `${slug.charAt(0).toUpperCase() + slug.slice(1)} | ${profile.businessName}`.slice(0, 100),
        description: `${profile.businessName} — ${safeDescription}`.slice(0, 200),
      },
      sections: [
        header,
        {
          id: `${slug}-hero`,
          type: 'hero-centered',
          version: 1,
          visible: true,
          props: {
            eyebrow: profile.businessName.slice(0, 80),
            title: slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' '),
            lead: safeDescription.slice(0, 400),
            primaryCta,
            backgroundVariant: 'default',
          },
        },
        {
          id: `${slug}-cta`,
          type: 'call-to-action',
          version: 1,
          visible: true,
          props: {
            title: `Connect with ${profile.businessName}`.slice(0, 120),
            description: 'Contact our team for details tailored to your goals.',
            primaryCta,
          },
        },
        footer,
      ],
    });
  }

  const now = new Date().toISOString();
  return WebsiteDocumentSchema.parse({
    schemaVersion: '1.0',
    projectId: params.projectId,
    businessProfileId: params.businessProfileId || `profile-${params.projectId}`,
    design: {
      family,
      preset,
      tokens,
    },
    pages,
    createdAt: now,
    updatedAt: now,
    generation: {
      model: 'static-template',
      promptVersion: GENERATION_PIPELINE_VERSION,
      estimatedCredits: 0,
      actualCredits: 0,
      ...(params.durationMs !== undefined ? { durationMs: params.durationMs } : {}),
      isMocked: false,
    },
  });
}
