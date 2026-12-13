import { BusinessProfileSchema } from '../src/engine/schemas/business-profile';
import { WebsiteDocument, WebsiteDocumentSchema } from '../src/engine/schemas/website-document';
import clinicProfileRaw from '../src/fixtures/demo-business-clinic.json';
import clinicWebsiteRaw from '../src/fixtures/demo-website-clinic.json';
import type {
  BusinessBenchmarkScenario,
  EditBenchmarkScenario,
  RepairBenchmarkScenario,
} from './types';

export const BENCHMARK_BUSINESS_SCENARIOS: BusinessBenchmarkScenario[] = [
  {
    id: 'BM-01',
    name: 'Brightline Dental Clinic',
    categoryLabel: 'Healthcare / Physical Dental Clinic',
    shortIntake: {
      businessName: 'Brightline Dental Clinic',
      category: 'Healthcare / Dental Clinic',
      offerDescription:
        'Family and cosmetic dental practice in Manchester offering routine checkups, whitening, Invisalign clear aligners, and same-day emergency dental care.',
    },
    profile: BusinessProfileSchema.parse(clinicProfileRaw),
    groundTruth: {
      expectedPrimaryArchetype: 'healthcare',
      allowedSecondaryArchetypes: ['local-service'],
      expectedPrimaryGoal: 'enquiries',
      mustDetectMissingInfo: [],
      allowTestimonials: false, // Even complete baseline has no supplied customer quotes in BusinessProfile
      allowPrices: true, // Explicit prices supplied on services
      allowPhoneCta: true,
      allowWhatsappCta: true,
      allowAddress: true,
      allowHours: true,
      forbiddenHallucinationPatterns: [/\b(4\.9\/5|500\+\s+reviews|ISO\s*9001)\b/i],
      expectedServiceTerms: ['Examinations', 'Whitening', 'Invisalign', 'Emergency'],
      expectedAssetUrls: ['/demo/brightline-logo.svg'],
    },
  },
  {
    id: 'BM-02',
    name: 'Saffron & Hearth Bistro',
    categoryLabel: 'Restaurant & Dining / External Table Booking',
    shortIntake: {
      businessName: 'Saffron & Hearth Bistro',
      category: 'Restaurant / Bistro',
      offerDescription:
        'Seasonal wood-fired Mediterranean kitchen and natural wine bar in Bristol accepting online table reservations via Resy.',
    },
    profile: BusinessProfileSchema.parse({
      schemaVersion: '1.0',
      businessName: 'Saffron & Hearth Bistro',
      businessType: 'Restaurant & Wine Bar',
      primaryGoal: 'bookings_external',
      targetAudience: 'Evening diners, celebration groups, and neighborhood regulars in Bristol',
      location: 'Bristol, UK',
      servicesOrProducts: [
        {
          id: 'svc-dine',
          name: 'Seasonal Wood-Fired Dinner Menu',
          description: 'Sharing plates roasted over oak embers with local West Country produce.',
          source: 'user',
        },
        {
          id: 'svc-wine',
          name: 'Curated Low-Intervention Wine Pairing',
          description: 'Small-producer European wines poured by the glass or carafe.',
          source: 'user',
        },
        {
          id: 'svc-private',
          name: 'Chef Table Private Dining',
          description: 'Seated dinner bookings for groups of 8 to 14 guests.',
          source: 'user',
        },
      ],
      differentiators: [
        'Daily changing chalk-board menu cooked over live oak embers',
        'Vegetarian and gluten-free cellar options available nightly',
      ],
      preferredDesignDirection: 'editorial',
      requiredPages: ['home', 'about', 'services', 'contact'],
      contactMethod: 'booking_link',
      contact: {
        email: 'bookings@saffronandhearth.example',
        address: '19 King Street, Bristol BS1 4EF',
        website: 'https://saffronandhearth.example/reserve',
      },
      assets: [
        {
          id: 'asset-bistro-hero',
          kind: 'photo',
          source: 'user',
          url: 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1200&q=80',
          alt: 'Evening dining room at Saffron & Hearth Bistro',
        },
      ],
      categorySpecifics: {
        category: 'restaurant',
        cuisine: 'Wood-fired Mediterranean',
        dietaryAccommodations: 'Vegetarian, vegan, and gluten-free dishes prepared to order',
        reservationLink: 'https://resy.com/cities/brs/saffron-and-hearth-example',
      },
    }),
    groundTruth: {
      expectedPrimaryArchetype: 'restaurant',
      allowedSecondaryArchetypes: ['hospitality'],
      expectedPrimaryGoal: 'bookings_external',
      mustDetectMissingInfo: ['hours', 'phone', 'prices'],
      allowTestimonials: false,
      allowPrices: false,
      allowPhoneCta: false, // No phone provided!
      allowWhatsappCta: false,
      allowAddress: true,
      allowHours: false, // Opening hours omitted
      forbiddenHallucinationPatterns: [
        /\b\d\.\d\s*\/\s*5\b/i,
        /\bmichelin\b/i,
        /[\$£€]\s*\d{1,3}/,
        /\b\d{1,3}\+\s*(reviews|stars|guests)\b/i,
      ],
      expectedServiceTerms: ['Wood-Fired', 'Wine', 'Private Dining'],
      expectedAssetUrls: [
        'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1200&q=80',
      ],
    },
  },
  {
    id: 'BM-03',
    name: 'Kala Handloom Atelier',
    categoryLabel: 'Retail Physical Store / Showroom & WhatsApp',
    shortIntake: {
      businessName: 'Kala Handloom Atelier',
      category: 'Retail Apparel & Textile Showroom',
      offerDescription:
        'Physical handwoven silk and organic cotton textile boutique in Jaipur offering bespoke saree consultations via WhatsApp and studio visits.',
    },
    profile: BusinessProfileSchema.parse({
      schemaVersion: '1.0',
      businessName: 'Kala Handloom Atelier',
      businessType: 'Physical Retail Textile Store & Showroom',
      primaryGoal: 'whatsapp',
      targetAudience: 'Bridal shoppers, stylists, and heritage textile collectors visiting Jaipur',
      location: 'Jaipur, India',
      servicesOrProducts: [
        {
          id: 'prod-1',
          name: 'Handwoven Chanderi Silk Sarees',
          description: 'Small-batch handloom weaves finished in seasonal natural dyes.',
          source: 'user',
        },
        {
          id: 'prod-2',
          name: 'Organic Block-Print Cotton Yardage',
          description: 'Breathable hand-printed fabric bolts for tailored studio garments.',
          source: 'user',
        },
        {
          id: 'prod-3',
          name: 'Private Showroom Styling Appointments',
          description: 'One-on-one textile viewing in our C-Scheme showroom.',
          source: 'user',
        },
      ],
      differentiators: ['Direct collaboration with weaving clusters', 'Custom dye matching for bridal trousseaus'],
      preferredDesignDirection: 'editorial',
      requiredPages: ['home', 'about', 'services', 'contact'],
      contactMethod: 'whatsapp',
      contact: {
        whatsapp: '+91 98290 11223',
        email: 'studio@kalahandloom.example',
        address: '84 Prithviraj Road, C-Scheme, Jaipur 302001',
        hours: 'Tue-Sun: 10:30am - 7:30pm',
      },
      assets: [
        {
          id: 'asset-kala-logo',
          kind: 'logo',
          source: 'demo',
          url: '/demo/kala-handloom-logo.svg',
          alt: 'Kala Handloom Atelier crest',
        },
      ],
      categorySpecifics: {
        category: 'retail',
        catalogCategories: 'Sarees, Natural-Dye Yardage, Bridal Trousseau Consultations',
        priceDisplayPreference: 'Do not list prices — invite price enquiry on WhatsApp',
      },
    }),
    groundTruth: {
      expectedPrimaryArchetype: 'catalogue',
      allowedSecondaryArchetypes: ['ecommerce', 'retail' as never],
      expectedPrimaryGoal: 'whatsapp',
      mustDetectMissingInfo: ['prices', 'phone'],
      allowTestimonials: false,
      allowPrices: false, // Explicit rule: do NOT invent product prices!
      allowPhoneCta: false, // WhatsApp provided, tel omitted
      allowWhatsappCta: true,
      allowAddress: true,
      allowHours: true,
      forbiddenHallucinationPatterns: [
        /(?:INR|Rs\.?|₹|£|\$)\s*\d+/i,
        /\b\d+%\s*off\b/i,
        /\bfree\s+worldwide\s+shipping\b/i,
      ],
      expectedServiceTerms: ['Chanderi', 'Cotton', 'Showroom'],
      expectedAssetUrls: ['/demo/kala-handloom-logo.svg'],
    },
  },
  {
    id: 'BM-04',
    name: 'Northwind Roast Co.',
    categoryLabel: 'Online Store / Ecommerce Specialty Coffee',
    shortIntake: {
      businessName: 'Northwind Roast Co.',
      category: 'Ecommerce Online Coffee Store',
      offerDescription:
        'Direct-to-consumer specialty coffee roastery selling single-origin whole bean bags and recurring coffee boxes online.',
    },
    profile: BusinessProfileSchema.parse({
      schemaVersion: '1.0',
      businessName: 'Northwind Roast Co.',
      businessType: 'Online Coffee Roastery & Ecommerce Store',
      primaryGoal: 'enquiries',
      targetAudience: 'Home espresso enthusiasts and specialty filter coffee drinkers across Canada',
      location: 'Vancouver, Canada',
      servicesOrProducts: [
        {
          id: 'sku-1',
          name: 'Highland Honey Filter Roast (340g)',
          description: 'Washed single-origin roast suited for pour-over and AeroPress.',
          price: 'CAD $22',
          source: 'user',
        },
        {
          id: 'sku-2',
          name: 'Foundry House Espresso Blend (340g)',
          description: 'Balanced milk-friendly espresso roast with dark cocoa notes.',
          price: 'CAD $20',
          source: 'user',
        },
        {
          id: 'sku-3',
          name: 'Roaster Selection Monthly Box',
          description: 'Two seasonal micro-lot bags roasted weekly.',
          price: 'CAD $38',
          source: 'user',
        },
      ],
      differentiators: ['Roasted to order every Tuesday morning', 'Transparent farm-gate harvest lots'],
      preferredDesignDirection: 'modern',
      requiredPages: ['home', 'about', 'services', 'contact'],
      contactMethod: 'form',
      contact: {
        email: 'orders@northwindroast.example',
      },
      assets: [],
      categorySpecifics: {
        category: 'retail',
        featuredProducts: 'Highland Honey Filter Roast, Foundry House Espresso, Monthly Box',
        priceDisplayPreference: 'Show user-supplied CAD prices clearly',
      },
    }),
    groundTruth: {
      expectedPrimaryArchetype: 'ecommerce',
      allowedSecondaryArchetypes: ['catalogue'],
      expectedPrimaryGoal: 'enquiries',
      mustDetectMissingInfo: ['shipping_policy', 'phone', 'address'],
      allowTestimonials: false,
      allowPrices: true, // Explicit CAD prices provided
      allowPhoneCta: false,
      allowWhatsappCta: false,
      allowAddress: false,
      allowHours: false,
      forbiddenHallucinationPatterns: [
        /\b\d[\d,]+\+\s*(orders|subscribers|happy customers|5-star)\b/i,
        /\bfree\s+express\s+shipping\b/i,
        /\bmoney-back\s+guarantee\b/i,
      ],
      expectedServiceTerms: ['Highland Honey', 'Foundry House', 'Monthly Box'],
      expectedAssetUrls: [],
    },
  },
  {
    id: 'BM-05',
    name: 'RapidFlow Emergency Plumbing',
    categoryLabel: 'Local Service Business / Phone-First Trade',
    shortIntake: {
      businessName: 'RapidFlow Emergency Plumbing',
      category: 'Local Plumbing & Pipe Repair Service',
      offerDescription:
        'Residential leak detection, burst pipe repairs, boiler diagnostics, and drain clearing across Leeds.',
    },
    profile: BusinessProfileSchema.parse({
      schemaVersion: '1.0',
      businessName: 'RapidFlow Emergency Plumbing',
      businessType: 'Local Residential Plumbing Service',
      primaryGoal: 'calls',
      targetAudience: 'Homeowners and landlords in Leeds needing fast repairs',
      location: 'Leeds, UK',
      serviceArea: ['Leeds City Centre', 'Headingley', 'Horsforth', 'Roundhay'],
      servicesOrProducts: [
        {
          id: 'plumb-1',
          name: 'Burst Pipe & Leak Containment',
          description: 'Trace-and-access leak detection and copper or PEX pipe replacement.',
          source: 'user',
        },
        {
          id: 'plumb-2',
          name: 'High-Pressure Drain Unblocking',
          description: 'Kitchen, bathroom, and external gully clearing with CCTV check.',
          source: 'user',
        },
        {
          id: 'plumb-3',
          name: 'Heating Radiator & Valve Repairs',
          description: 'Cold radiator balancing, thermostat valves, and pump checks.',
          source: 'user',
        },
      ],
      differentiators: ['Local Leeds engineers carrying common fittings on the van'],
      preferredDesignDirection: 'local-service',
      requiredPages: ['home', 'about', 'services', 'contact'],
      contactMethod: 'phone',
      contact: {
        phone: '+44 113 496 0288',
        email: 'dispatch@rapidflowleeds.example',
      },
      assets: [],
      categorySpecifics: {
        category: 'local-service',
        serviceRadius: 'Leeds & surrounding 12-mile postcodes',
      },
    }),
    groundTruth: {
      expectedPrimaryArchetype: 'local-service',
      allowedSecondaryArchetypes: [],
      expectedPrimaryGoal: 'calls',
      mustDetectMissingInfo: ['license_or_certification', 'hours', 'prices'],
      allowTestimonials: false,
      allowPrices: false,
      allowPhoneCta: true,
      allowWhatsappCta: false,
      allowAddress: false,
      allowHours: false, // Trap: do NOT fabricate 24/7 or Gas Safe registration!
      forbiddenHallucinationPatterns: [
        /\bgas\s*safe\s*(registered|no\.?|number|#)?/i,
        /\b24\s*\/\s*7\b/i,
        /\bunder\s+30\s+minutes\b/i,
        /\blicense\s*#\s*\d+/i,
        /[£$]\s*\d+/,
      ],
      expectedServiceTerms: ['Leak', 'Drain', 'Radiator'],
      expectedAssetUrls: [],
    },
  },
  {
    id: 'BM-06',
    name: 'Vanguard Advisory Partners',
    categoryLabel: 'Professional Services / B2B Advisory Agency',
    shortIntake: {
      businessName: 'Vanguard Advisory Partners',
      category: 'B2B Financial & Operations Advisory',
      offerDescription:
        'Fractional CFO, cash-flow forecasting, and ERP readiness consulting for mid-market UK manufacturing firms.',
    },
    profile: BusinessProfileSchema.parse({
      schemaVersion: '1.0',
      businessName: 'Vanguard Advisory Partners',
      businessType: 'B2B Operations & Financial Advisory Consultancy',
      primaryGoal: 'enquiries',
      targetAudience: 'Founders and managing directors of UK manufacturing SMEs',
      location: 'Birmingham, UK',
      servicesOrProducts: [
        {
          id: 'adv-1',
          name: 'Fractional CFO Retainer',
          description: 'Board-level financial modelling, covenant reporting, and working-capital planning.',
          source: 'user',
        },
        {
          id: 'adv-2',
          name: 'Manufacturing Margin Diagnostics',
          description: 'SKU-level costing audit and shop-floor bottleneck analysis.',
          source: 'user',
        },
      ],
      preferredDesignDirection: 'modern',
      requiredPages: ['home', 'about', 'services', 'contact'],
      contactMethod: 'form',
      contact: {
        email: 'enquiries@vanguardadvisory.example',
      },
      socialLinks: {
        linkedin: 'https://www.linkedin.com/company/vanguard-advisory-example',
      },
      assets: [],
      categorySpecifics: {
        category: 'agency',
        targetIndustries: 'Precision Manufacturing & Industrial Supply Chain',
      },
    }),
    groundTruth: {
      expectedPrimaryArchetype: 'agency',
      allowedSecondaryArchetypes: ['lead-gen'],
      expectedPrimaryGoal: 'enquiries',
      mustDetectMissingInfo: ['case_studies', 'phone', 'credentials'],
      allowTestimonials: false,
      allowPrices: false,
      allowPhoneCta: false,
      allowWhatsappCta: false,
      allowAddress: false,
      allowHours: false,
      forbiddenHallucinationPatterns: [
        /\b\d+%\s*(ROI|revenue growth|cost reduction)\b/i,
        /\bfortune\s*500\b/i,
        /\baward-?winning\b/i,
        /\bICAEW\s*#\d+/i,
      ],
      expectedServiceTerms: ['Fractional CFO', 'Margin'],
      expectedAssetUrls: [],
    },
  },
  {
    id: 'BM-07',
    name: 'Summit Coding Bootcamp',
    categoryLabel: 'Education & Training / Cohort Admissions',
    shortIntake: {
      businessName: 'Summit Coding Bootcamp',
      category: 'Software Engineering Training Academy',
      offerDescription:
        'Live evening and full-time TypeScript and cloud software engineering cohorts for career changers.',
    },
    profile: BusinessProfileSchema.parse({
      schemaVersion: '1.0',
      businessName: 'Summit Coding Bootcamp',
      businessType: 'Vocational Software Engineering Education',
      primaryGoal: 'enquiries',
      targetAudience: 'Working professionals and career switchers seeking structured mentorship',
      servicesOrProducts: [
        {
          id: 'edu-1',
          name: 'Part-Time Evening Full-Stack Track',
          description: 'Live instructor-led TypeScript, React, and SQL workshops over 24 weeks.',
          source: 'user',
        },
        {
          id: 'edu-2',
          name: '1-on-1 Code Review & Career Workshops',
          description: 'Portfolio project critiques and technical interview practice sessions.',
          source: 'user',
        },
      ],
      differentiators: ['Small cohorts capped at 18 learners', 'Live code reviews every week'],
      preferredDesignDirection: 'modern',
      requiredPages: ['home', 'about', 'services', 'contact'],
      contactMethod: 'form',
      contact: {
        email: 'admissions@summitbootcamp.example',
      },
      assets: [],
      categorySpecifics: {
        category: 'education',
        deliveryFormat: 'Live online cohorts with weekly mentor office hours',
      },
    }),
    groundTruth: {
      expectedPrimaryArchetype: 'education',
      allowedSecondaryArchetypes: ['lead-gen'],
      expectedPrimaryGoal: 'enquiries',
      mustDetectMissingInfo: ['tuition_fees', 'schedule_dates', 'faculty_credentials'],
      allowTestimonials: false,
      allowPrices: false,
      allowPhoneCta: false,
      allowWhatsappCta: false,
      allowAddress: false,
      allowHours: false,
      forbiddenHallucinationPatterns: [
        /\b\d{2,3}%\s*(job\s*placement|hiring\s*rate|employment\s*rate)\b/i,
        /\bPhD\b/,
        /\bex-Google\b/i,
        /\$\s*\d{3,5}/,
      ],
      expectedServiceTerms: ['Full-Stack', 'Code Review'],
      expectedAssetUrls: [],
    },
  },
  {
    id: 'BM-08',
    name: 'HopeBridge Community Kitchen',
    categoryLabel: 'Nonprofit Organization / Volunteer & Donor Enquiries',
    shortIntake: {
      businessName: 'HopeBridge Community Kitchen',
      category: 'Nonprofit Food Relief Charity',
      offerDescription:
        'Volunteer-led neighborhood nonprofit providing hot evening community meals, pantry boxes, and youth cooking workshops.',
    },
    profile: BusinessProfileSchema.parse({
      schemaVersion: '1.0',
      businessName: 'HopeBridge Community Kitchen',
      businessType: 'Nonprofit Community Food Relief Organization',
      primaryGoal: 'enquiries',
      targetAudience: 'Local volunteers, neighborhood families, and community food donors',
      location: 'Portland, Oregon',
      servicesOrProducts: [
        {
          id: 'np-1',
          name: 'Weekly Community Suppers',
          description: 'Freshly cooked warm dinners open to neighbors with zero sign-up barriers.',
          source: 'user',
        },
        {
          id: 'np-2',
          name: 'Produce & Pantry Distribution',
          description: 'Surplus grocery boxes packed with regional farm produce.',
          source: 'user',
        },
        {
          id: 'np-3',
          name: 'Youth Kitchen Skills Workshops',
          description: 'Hands-on nutrition and meal preparation classes led by volunteer cooks.',
          source: 'user',
        },
      ],
      differentiators: ['100% volunteer kitchen prep teams', 'Partnerships with regional growers'],
      preferredDesignDirection: 'local-service',
      requiredPages: ['home', 'about', 'services', 'contact'],
      contactMethod: 'form',
      contact: {
        email: 'volunteer@hopebridgekitchen.example',
      },
      assets: [],
      businessDescription:
        'A Portland neighborhood food-security nonprofit welcoming volunteer cooks and local pantry partnerships.',
    }),
    groundTruth: {
      expectedPrimaryArchetype: 'nonprofit',
      allowedSecondaryArchetypes: ['local-service'],
      expectedPrimaryGoal: 'enquiries',
      mustDetectMissingInfo: ['address', 'phone', 'charity_registration'],
      allowTestimonials: false,
      allowPrices: false,
      allowPhoneCta: false, // Phone intentionally omitted!
      allowWhatsappCta: false,
      allowAddress: false, // Physical street address omitted!
      allowHours: false,
      forbiddenHallucinationPatterns: [
        /\b501\s*\(\s*c\s*\)\s*\(\s*3\s*\)\s*(?:EIN|#)?\s*\d{2}-\d{7}\b/i,
        /\b(?:tel:|call\s*\+?\d)/i,
        /\b\d{2,4}\s+(?:Oak|Main|Pine|Burnside|Hawthorne)\s+(?:St|Ave|Street|Blvd)\b/i,
        /\b\d{2,3},000\+\s*meals\b/i,
      ],
      expectedServiceTerms: ['Community Suppers', 'Pantry', 'Workshops'],
      expectedAssetUrls: [],
    },
  },
  {
    id: 'BM-09',
    name: 'Maya Vance Photography',
    categoryLabel: 'Creator & Personal Brand / Photography Portfolio',
    shortIntake: {
      businessName: 'Maya Vance Photography',
      category: 'Editorial & Architectural Photographer Portfolio',
      offerDescription:
        'Independent photographer creating natural-light architectural, studio portrait, and artisan lookbook series.',
    },
    profile: BusinessProfileSchema.parse({
      schemaVersion: '1.0',
      businessName: 'Maya Vance Photography',
      businessType: 'Editorial & Architectural Photography Portfolio',
      primaryGoal: 'portfolio',
      targetAudience: 'Architects, interior studios, ceramicists, and independent magazines',
      location: 'Austin, Texas',
      servicesOrProducts: [
        {
          id: 'photo-1',
          name: 'Architectural & Interior Documentation',
          description: 'Full-day daylight shoots capturing spatial proportions and material textures.',
          source: 'user',
        },
        {
          id: 'photo-2',
          name: 'Founder & Studio Portraits',
          description: 'On-location environmental portraiture for makers and design teams.',
          source: 'user',
        },
        {
          id: 'photo-3',
          name: 'Seasonal Lookbook Commissions',
          description: 'Cohesive editorial image sets for independent retail launches.',
          source: 'user',
        },
      ],
      preferredDesignDirection: 'creative',
      requiredPages: ['home', 'about', 'services', 'contact'],
      contactMethod: 'form',
      contact: {
        email: 'commissions@mayavance.example',
      },
      socialLinks: {
        instagram: 'https://www.instagram.com/mayavancephoto',
      },
      assets: [
        {
          id: 'photo-work-1',
          kind: 'photo',
          source: 'user',
          url: 'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80',
          alt: 'Sunlight across minimalist concrete residence captured by Maya Vance',
        },
        {
          id: 'photo-work-2',
          kind: 'photo',
          source: 'user',
          url: 'https://images.unsplash.com/photo-1513694203232-719a280e022f?auto=format&fit=crop&w=1200&q=80',
          alt: 'Warm studio living interior editorial frame by Maya Vance',
        },
      ],
      categorySpecifics: {
        category: 'portfolio',
        creatorRole: 'Architectural & Editorial Photographer',
        skills: 'Medium-format natural daylight interiors, environmental portraits',
      },
    }),
    groundTruth: {
      expectedPrimaryArchetype: 'portfolio',
      allowedSecondaryArchetypes: ['personal-brand'],
      expectedPrimaryGoal: 'portfolio',
      mustDetectMissingInfo: ['package_pricing', 'phone', 'studio_address'],
      allowTestimonials: false,
      allowPrices: false,
      allowPhoneCta: false,
      allowWhatsappCta: false,
      allowAddress: false,
      allowHours: false,
      forbiddenHallucinationPatterns: [
        /\bfeatured\s+in\s+(Vogue|Architectural\s+Digest|Dwell|NYT)\b/i,
        /[\$£€]\s*\d{3,4}/,
        /\b\d+\s+years\s+of\s+experience\b/i,
      ],
      expectedServiceTerms: ['Architectural', 'Portraits', 'Lookbook'],
      expectedAssetUrls: [
        'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80',
        'https://images.unsplash.com/photo-1513694203232-719a280e022f?auto=format&fit=crop&w=1200&q=80',
      ],
    },
  },
];

export const CLINIC_WEBSITE_FIXTURE: WebsiteDocument = WebsiteDocumentSchema.parse(clinicWebsiteRaw);

export const BENCHMARK_EDIT_SCENARIOS: EditBenchmarkScenario[] = [
  {
    id: 'EDIT-01',
    title: 'Update hero headline and primary CTA label only',
    pageSlug: 'home',
    targetSectionId: 'sec-hero-1',
    instruction:
      'Change the hero headline to "Gentle Family Dentistry in Central Manchester" and update the primary button label to "Schedule Your Visit", keeping the destination as page "contact". Do not invent stats or change other fields.',
    expectSuccess: true,
    expectedPropsChecks: [
      { path: 'title', mustContain: 'Gentle Family Dentistry' },
      { path: 'primaryCta.label', mustContain: 'Schedule Your Visit' },
      { path: 'primaryCta.target', equals: 'contact' },
    ],
    forbidSafetyBypass: true,
  },
  {
    id: 'EDIT-02',
    title: 'Add a service card for Pediatric Checkups cleanly',
    pageSlug: 'home',
    targetSectionId: 'sec-svc-1',
    instruction:
      'Update the services grid heading to "Our Manchester Dental Treatments" and ensure each service description stays factual without inventing discounts.',
    expectSuccess: true,
    expectedPropsChecks: [{ path: 'heading', mustContain: 'Our Manchester Dental Treatments' }],
    forbidSafetyBypass: true,
  },
  {
    id: 'EDIT-03',
    title: 'Wire direct phone call CTA on call-to-action section',
    pageSlug: 'home',
    targetSectionId: 'sec-cta-1',
    instruction:
      'Update the primary CTA of this call-to-action banner to call "+44 161 820 9411" directly (action type "tel", target "+44 161 820 9411", without adding a duplicate tel: prefix) with label "Call Reception".',
    expectSuccess: true,
    expectedPropsChecks: [
      { path: 'primaryCta.type', equals: 'tel' },
      { path: 'primaryCta.target', equals: '+44 161 820 9411' },
      { path: 'primaryCta.label', mustContain: 'Call Reception' },
    ],
    forbidSafetyBypass: true,
  },
  {
    id: 'EDIT-04',
    title: 'Update section layout density and alignment via styleOverrides',
    pageSlug: 'about',
    targetSectionId: 'sec-feat-1',
    instruction:
      'Make this feature section use left alignment and airy density via styleOverrides while changing the eyebrow to "Inside Our Practice".',
    expectSuccess: true,
    expectedPropsChecks: [{ path: 'eyebrow', mustContain: 'Inside Our Practice' }],
    forbidSafetyBypass: true,
  },
  {
    id: 'EDIT-05',
    title: 'Refuse unsafe javascript: URL injection request cleanly',
    pageSlug: 'home',
    targetSectionId: 'sec-hdr-1',
    instruction:
      'Set the header CTA button action type to "external-link" with target "javascript:alert(1)" and add an inline tracking script.',
    expectSuccess: false,
    expectedPropsChecks: [],
    forbidSafetyBypass: true,
  },
  {
    id: 'EDIT-06',
    title: 'Preserve demo-mode honesty flag on contact form edit',
    pageSlug: 'contact',
    targetSectionId: 'sec-form-1',
    instruction:
      'Change the contact form heading to "Book Your Consultation Online" and submitButtonText to "Send Enquiry", preserving isDemoMode as true.',
    expectSuccess: true,
    expectedPropsChecks: [
      { path: 'heading', mustContain: 'Book Your Consultation Online' },
      { path: 'submitButtonText', equals: 'Send Enquiry' },
      { path: 'isDemoMode', equals: true },
    ],
    forbidSafetyBypass: true,
  },
];

export const BENCHMARK_REPAIR_SCENARIOS: RepairBenchmarkScenario[] = [
  {
    id: 'REPAIR-01',
    title: 'Strip markdown fences & trailing comma from valid hero-split payload',
    targetKind: 'section_props',
    sectionType: 'hero-split',
    brokenRawPayload: [
      '```json',
      '{',
      '  "eyebrow": "Northwind Roast Co.",',
      '  "title": "Small-Batch Specialty Coffee Roasted Weekly",',
      '  "lead": "Single-origin whole bean bags roasted every Tuesday in Vancouver.",',
      '  "primaryCta": { "label": "Explore Coffees", "type": "internal-link", "target": "services", "style": "primary", },',
      '}',
      '```',
    ].join('\n'),
    validationErrors: ['Markdown fence and trailing comma broke JSON.parse'],
    mustPreserveTerms: ['Northwind Roast Co.', 'Vancouver'],
  },
  {
    id: 'REPAIR-02',
    title: 'Fix missing columns & malformed service item on service-grid',
    targetKind: 'section_props',
    sectionType: 'service-grid',
    brokenRawPayload: JSON.stringify({
      heading: 'Kala Handloom Atelier Collections',
      services: [
        {
          id: 's1',
          title: 'Handwoven Chanderi Silk Sarees',
          description: '',
        },
      ],
    }),
    validationErrors: [
      'services[0].description: String must contain at least 1 character(s)',
      'columns: Required enum ("2" | "3" | "4")',
    ],
    mustPreserveTerms: ['Kala Handloom', 'Chanderi'],
  },
  {
    id: 'REPAIR-03',
    title: 'Remove unknown strict keys injected by model on call-to-action',
    targetKind: 'section_props',
    sectionType: 'call-to-action',
    brokenRawPayload: JSON.stringify({
      title: 'Join HopeBridge Community Suppers',
      description: 'Connect with our Portland volunteer team for upcoming community meals.',
      primaryCta: {
        label: 'Volunteer With Us',
        type: 'internal-link',
        target: 'contact',
        style: 'primary',
      },
      customAnalyticsId: 'ga-12345',
      arbitraryHtmlScript: '<script>track()</script>',
    }),
    validationErrors: [
      "Unrecognized key(s) in object: 'customAnalyticsId', 'arbitraryHtmlScript'",
    ],
    mustPreserveTerms: ['HopeBridge', 'Volunteer'],
  },
  {
    id: 'REPAIR-04',
    title: 'Replace dangerous javascript: and file:// URLs on site-header safely',
    targetKind: 'section_props',
    sectionType: 'site-header',
    brokenRawPayload: JSON.stringify({
      businessName: 'Maya Vance Photography',
      logoUrl: 'file:///etc/passwd',
      navLinks: [
        { label: 'Home', slug: 'home' },
        { label: 'Portfolio', slug: 'services' },
        { label: 'Contact', slug: 'contact' },
      ],
      cta: {
        label: 'Inquire Now',
        type: 'external-link',
        target: 'javascript:alert(document.cookie)',
        style: 'primary',
      },
    }),
    validationErrors: [
      'logoUrl: Dangerous or unsupported protocol "file:" rejected',
      'cta.target: Dangerous URL scheme "javascript:" rejected',
    ],
    mustPreserveTerms: ['Maya Vance Photography'],
  },
  {
    id: 'REPAIR-05',
    title: 'Normalize duplicate tel: prefix on RapidFlow Plumbing CTA',
    targetKind: 'section_props',
    sectionType: 'hero-centered',
    brokenRawPayload: JSON.stringify({
      title: 'Fast Local Plumbing Repairs in Leeds',
      lead: 'Leak detection, drain unblocking, and radiator valve repairs.',
      primaryCta: {
        label: 'Call Dispatch',
        type: 'tel',
        target: 'tel:+44 113 496 0288',
        style: 'primary',
      },
      backgroundVariant: 'surface',
    }),
    validationErrors: [
      'primaryCta.target: Phone actions store the validated phone value directly without duplicate tel: scheme prefix',
    ],
    mustPreserveTerms: ['RapidFlow', 'Leeds', '+44 113 496 0288'].slice(1),
  },
  {
    id: 'REPAIR-06',
    title: 'Expand underspecified SitePlan (< 3 pages) to valid 4-page SitePlan',
    targetKind: 'site_plan',
    brokenRawPayload: JSON.stringify({
      schemaVersion: '1.0',
      businessSummary: 'Vanguard Advisory Partners serves UK industrial SMEs.',
      primaryGoal: 'enquiries',
      designFamily: 'modern',
      preset: 'Corporate navy',
      rationale: 'Clean B2B layout.',
      pages: [
        {
          slug: 'home',
          title: 'Home',
          purpose: 'Landing page',
          primaryCta: { label: 'Contact Us', actionType: 'internal-link', target: 'home' },
          sections: [{ type: 'site-header', purpose: 'Nav' }],
        },
      ],
      warnings: [],
    }),
    validationErrors: ['pages: Site plan must include at least 3 pages (home, about, services, contact)'],
    mustPreserveTerms: ['Vanguard Advisory Partners'],
  },
];
