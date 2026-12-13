import {
  AdaptiveQuestion,
  AdaptiveQuestionSchema,
  QuestionAnswerMap,
} from '../schemas/adaptive-question';
import type { ConversionObjective, OperatingModelType } from '../schemas/business-profile';
import type { Archetype, BusinessInference } from '../schemas/inference';

const RAW_QUESTION_CATALOG: AdaptiveQuestion[] = [
  // --- HEALTHCARE ---
  {
    id: 'hc_treatments',
    label: 'Treatments & Clinical Specialties (One per line)',
    explanation: 'List the medical, dental, or therapy services your practice offers.',
    placeholder: 'e.g.\nRoutine Checkups\nOrthodontic Assessments\nPhysiotherapy Sessions',
    type: 'textarea',
    required: true,
    whyNeeded: 'Populates verified treatment offerings on your Services page.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.treatments'],
    archetypes: ['healthcare'],
    aiCallPolicy: 'never',
  },
  {
    id: 'hc_credentials',
    label: 'Practitioner Credentials & Registrations (Optional)',
    explanation: 'Enter only verified practitioner registrations or board accreditations.',
    placeholder: 'e.g. State Dental Council Reg. #12345 (Leave blank if not applicable)',
    type: 'text',
    required: false,
    whyNeeded: 'Included only when genuinely provided; never invented.',
    affectedPlanFields: ['categorySpecifics.credentials', 'differentiators'],
    archetypes: ['healthcare'],
    aiCallPolicy: 'never',
  },
  {
    id: 'hc_appointment_method',
    label: 'Patient Appointment Method',
    explanation: 'How should patients request or book appointments?',
    type: 'radio',
    options: [
      { label: 'Direct Phone Call', value: 'calls' },
      { label: 'Online Enquiry / Appointment Request Form', value: 'enquiries' },
      { label: 'External Patient Booking Link', value: 'bookings_external' },
      { label: 'WhatsApp Appointment Desk', value: 'whatsapp' },
    ],
    required: true,
    whyNeeded: 'Configures the functional appointment action across header and hero CTAs.',
    affectedPlanFields: ['primaryGoal', 'contactMethod'],
    archetypes: ['healthcare'],
    aiCallPolicy: 'never',
  },
  {
    id: 'hc_emergency_disclaimer',
    label: 'Emergency Care Notice (Optional)',
    explanation: 'Clarify whether emergencies are handled or direct urgent cases elsewhere.',
    placeholder: 'e.g. By scheduled appointment only; call emergency services for acute trauma.',
    type: 'text',
    required: false,
    whyNeeded: 'Sets truthful urgent-care boundaries for clinical visitors.',
    affectedPlanFields: ['categorySpecifics.emergencyDisclaimer'],
    archetypes: ['healthcare'],
    aiCallPolicy: 'never',
  },

  // --- RESTAURANT / CAFE / FOOD ---
  {
    id: 'rest_cuisine',
    label: 'Culinary Concept & Cuisine Style',
    explanation: 'Describe your cuisine, food focus, or dining atmosphere.',
    placeholder: 'e.g. South Indian Vegetarian Kitchen, Sourdough Bakery & Coffee Roastery',
    type: 'text',
    required: true,
    whyNeeded: 'Defines accurate hero positioning and dining storytelling.',
    affectedPlanFields: ['categorySpecifics.cuisine'],
    archetypes: ['restaurant'],
    aiCallPolicy: 'never',
  },
  {
    id: 'rest_menu_highlights',
    label: 'Signature Menu Highlights (One per line)',
    explanation: 'List representative dishes, drinks, or bakery specialties.',
    placeholder: 'e.g.\nWood-Fired Margherita\nFilter Coffee\nSeasonal Tasting Plate',
    type: 'textarea',
    required: true,
    whyNeeded: 'Creates accurate menu offerings without fabricating dishes or prices.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.menuHighlights'],
    archetypes: ['restaurant'],
    aiCallPolicy: 'never',
  },
  {
    id: 'rest_reservation_channel',
    label: 'Reservations & Dining Flow',
    explanation: 'How should diners book tables or visit?',
    type: 'radio',
    options: [
      { label: 'Walk-ins & Counter Service', value: 'store_visit' },
      { label: 'External Reservation Link (OpenTable / Resy / etc.)', value: 'bookings_external' },
      { label: 'Phone Table Bookings', value: 'calls' },
      { label: 'WhatsApp Reservations / Pre-orders', value: 'whatsapp' },
    ],
    required: true,
    whyNeeded: 'Wires truthful table-booking or walk-in actions.',
    affectedPlanFields: ['primaryGoal', 'contactMethod'],
    archetypes: ['restaurant'],
    aiCallPolicy: 'never',
  },
  {
    id: 'rest_delivery_takeaway',
    label: 'Takeaway or Delivery Channels (Optional)',
    explanation: 'Mention takeaway collection or paste valid HTTPS ordering/delivery URLs if offered.',
    placeholder: 'e.g. Takeaway collection at counter (or https://order.yourbrand.com)',
    type: 'text',
    required: false,
    whyNeeded: 'Clarifies off-premise ordering options truthfully.',
    affectedPlanFields: ['categorySpecifics.orderFlow', 'categorySpecifics.deliveryLinks'],
    archetypes: ['restaurant'],
    aiCallPolicy: 'never',
  },
  {
    id: 'rest_dietary',
    label: 'Dietary Accommodations (Optional)',
    explanation: 'Specify verified dietary labels you prepare for.',
    placeholder: 'e.g. Vegetarian, Vegan options, Nut-free kitchen note',
    type: 'text',
    required: false,
    whyNeeded: 'Helps guests confirm dietary suitability without unverified assumptions.',
    affectedPlanFields: ['categorySpecifics.dietaryAccommodations', 'differentiators'],
    archetypes: ['restaurant'],
    aiCallPolicy: 'never',
  },

  // --- PHYSICAL RETAIL / CATALOGUE ---
  {
    id: 'cat_product_categories',
    label: 'Product Categories (One per line)',
    explanation: 'List the product collections visitors can browse.',
    placeholder: 'e.g.\nHandwoven Silk Sarees\nCotton Kurtas\nBridal Stoles',
    type: 'textarea',
    required: true,
    whyNeeded: 'Populates catalogue collections accurately without ecommerce checkout assumptions.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.catalogCategories'],
    archetypes: ['catalogue'],
    aiCallPolicy: 'never',
  },
  {
    id: 'cat_featured_products',
    label: 'Featured Products or Collections (Optional)',
    explanation: 'Highlight specific signature products or seasonal lines.',
    placeholder: 'e.g. Festive Linen Edit, Bespoke Gift Boxes',
    type: 'text',
    required: false,
    whyNeeded: 'Highlights curated merchandise in feature rows.',
    affectedPlanFields: ['categorySpecifics.featuredProducts'],
    archetypes: ['catalogue'],
    aiCallPolicy: 'never',
  },
  {
    id: 'cat_price_display',
    label: 'Price Display Preference',
    explanation: 'Should the site avoid prices unless provided, or indicate quote on request?',
    type: 'radio',
    options: [
      { label: 'Show price only for items where I provide a price', value: 'exact_when_supplied' },
      { label: 'Enquire for price / bespoke quote', value: 'inquiry' },
    ],
    required: false,
    whyNeeded: 'Prevents invented prices on physical retail catalogue pages.',
    affectedPlanFields: ['categorySpecifics.priceDisplayPreference'],
    archetypes: ['catalogue'],
    aiCallPolicy: 'never',
  },

  // --- ECOMMERCE ---
  {
    id: 'ecom_product_categories',
    label: 'Online Store Product Categories (One per line)',
    explanation: 'List the main product categories sold in your store.',
    placeholder: 'e.g.\nAthletic Leggings\nRunning Tops\nRecovery Accessories',
    type: 'textarea',
    required: true,
    whyNeeded: 'Structures your storefront product categories.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.catalogCategories'],
    archetypes: ['ecommerce'],
    operatingModels: ['online_store_checkout', 'hybrid_physical_online', 'online_only_service'],
    aiCallPolicy: 'never',
  },
  {
    id: 'ecom_checkout_provider',
    label: 'Online Checkout Platform (Optional)',
    explanation: 'Name the platform handling cart and checkout (e.g. Shopify, WooCommerce, Stripe).',
    placeholder: 'e.g. Shopify Checkout, Razorpay Payment Page',
    type: 'text',
    required: false,
    whyNeeded: 'Documents external checkout integration honestly without claiming built-in checkout.',
    affectedPlanFields: ['categorySpecifics.orderFlow', 'requiredIntegrations'],
    archetypes: ['ecommerce'],
    operatingModels: ['online_store_checkout', 'hybrid_physical_online'],
    aiCallPolicy: 'never',
  },
  {
    id: 'ecom_catalogue_size',
    label: 'Catalogue Scale (Optional)',
    explanation: 'Approximate number of products in your catalogue.',
    type: 'select',
    options: [
      { label: 'Not specified', value: '' },
      { label: 'Curated (1 – 15 items)', value: 'curated' },
      { label: 'Medium (16 – 100 items)', value: 'medium' },
      { label: 'Extensive (100+ items)', value: 'large' },
    ],
    required: false,
    whyNeeded: 'Guides grid layout density.',
    affectedPlanFields: ['categorySpecifics.catalogueSize'],
    archetypes: ['ecommerce'],
    operatingModels: ['online_store_checkout', 'hybrid_physical_online'],
    aiCallPolicy: 'never',
  },
  {
    id: 'ecom_shipping_coverage',
    label: 'Shipping Coverage (Optional)',
    explanation: 'Where do you ship customer orders?',
    placeholder: 'e.g. Pan-India shipping within 3–5 business days',
    type: 'text',
    required: false,
    whyNeeded: 'Displays only factual shipping scope provided by you.',
    affectedPlanFields: ['categorySpecifics.shippingCoverage', 'serviceArea'],
    archetypes: ['ecommerce'],
    operatingModels: ['online_store_checkout', 'hybrid_physical_online'],
    aiCallPolicy: 'never',
  },
  {
    id: 'ecom_returns_policy',
    label: 'Returns or Exchange Policy Summary (Optional)',
    explanation: 'Share verified return/exchange terms only if you offer them.',
    placeholder: 'e.g. 14-day unused return policy',
    type: 'text',
    required: false,
    whyNeeded: 'Avoids inventing return guarantees.',
    affectedPlanFields: ['categorySpecifics.returnsPolicy'],
    archetypes: ['ecommerce'],
    operatingModels: ['online_store_checkout', 'hybrid_physical_online'],
    aiCallPolicy: 'never',
  },
  {
    id: 'ecom_store_url',
    label: 'Existing Online Store URL (Optional)',
    explanation: 'Full HTTPS link to your checkout storefront if already live.',
    placeholder: 'https://shop.yourbusiness.com',
    type: 'url',
    required: false,
    whyNeeded: 'Validates external shop links strictly with URL safety.',
    affectedPlanFields: ['existingWebsiteUrl', 'categorySpecifics.storeUrl'],
    archetypes: ['ecommerce'],
    operatingModels: ['online_store_checkout', 'hybrid_physical_online'],
    aiCallPolicy: 'never',
  },

  // --- LOCAL SERVICES & ADVISORY LEAD-GEN ---
  {
    id: 'svc_primary_services',
    label: 'Core Services Offered (One per line)',
    explanation: 'List each practical service you provide.',
    placeholder: 'e.g.\nPipe Leak Repair\nBoiler Servicing\nDrainage Clearance',
    type: 'textarea',
    required: true,
    whyNeeded: 'Populates your service cards truthfully.',
    affectedPlanFields: ['servicesOrProducts'],
    archetypes: ['local-service', 'lead-gen'],
    aiCallPolicy: 'never',
  },
  {
    id: 'svc_service_radius',
    label: 'Service Areas / Operating Radius',
    explanation: 'Which towns, neighborhoods, or radius do you travel to?',
    placeholder: 'e.g. Greater Bristol & Bath (within 25 miles)',
    type: 'text',
    required: false,
    whyNeeded: 'Informs visitors whether you cover their location.',
    affectedPlanFields: ['serviceArea', 'categorySpecifics.serviceRadius'],
    archetypes: ['local-service', 'lead-gen'],
    operatingModels: ['service_area', 'hybrid_physical_online', 'direct_phone', 'appointment_based'],
    aiCallPolicy: 'never',
  },
  {
    id: 'svc_emergency_availability',
    label: 'Urgent Callout or Turnaround Hours (Optional)',
    explanation: 'State real availability windows only if offered.',
    placeholder: 'e.g. Same-day weekday callouts available',
    type: 'text',
    required: false,
    whyNeeded: 'Communicates true turnaround without fake 24/7 promises.',
    affectedPlanFields: ['categorySpecifics.emergencyAvailability', 'differentiators'],
    archetypes: ['local-service'],
    aiCallPolicy: 'never',
  },
  {
    id: 'svc_licensing_warranty',
    label: 'Licences, Certifications or Warranties (Optional)',
    explanation: 'Include only active licences, insurance, or written warranties.',
    placeholder: 'e.g. Gas Safe Registered #654321, 12-month workmanship warranty',
    type: 'text',
    required: false,
    whyNeeded: 'Ensures licences/warranties are never fabricated.',
    affectedPlanFields: ['categorySpecifics.licensingWarranty', 'differentiators'],
    archetypes: ['local-service', 'lead-gen'],
    aiCallPolicy: 'never',
  },

  // --- AGENCY & B2B ---
  {
    id: 'agn_specialized_services',
    label: 'Specialized Service Packages (One per line)',
    explanation: 'List your firm’s consulting or delivery offerings.',
    placeholder: 'e.g.\nBrand Strategy\nFull-Stack Web Engineering\nConversion Audits',
    type: 'textarea',
    required: true,
    whyNeeded: 'Populates the core agency capabilities matrix.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.specializedPackages'],
    archetypes: ['agency'],
    aiCallPolicy: 'never',
  },
  {
    id: 'agn_target_industries',
    label: 'Target Client Industries (Optional)',
    explanation: 'Who are your ideal clients or sectors?',
    placeholder: 'e.g. B2B SaaS startups, Healthcare organizations, Manufacturing SMEs',
    type: 'text',
    required: false,
    whyNeeded: 'Tailors homepage positioning to your actual buyer persona.',
    affectedPlanFields: ['targetAudience', 'categorySpecifics.targetIndustries'],
    archetypes: ['agency', 'lead-gen'],
    aiCallPolicy: 'never',
  },
  {
    id: 'agn_case_study_metrics',
    label: 'Verified Client Case Studies / Outcomes (Optional)',
    explanation: 'Share real, verifiable client results only (leave blank if confidential).',
    placeholder: 'e.g. Delivered migration to Next.js for regional healthcare network',
    type: 'text',
    required: false,
    whyNeeded: 'Used strictly as supplied; no synthetic metrics.',
    affectedPlanFields: ['categorySpecifics.caseStudies', 'proofPoints'],
    archetypes: ['agency', 'lead-gen'],
    aiCallPolicy: 'never',
  },

  // --- PORTFOLIO ---
  {
    id: 'port_creator_role',
    label: 'Professional Role & Creative Discipline',
    explanation: 'State your creative discipline or title.',
    placeholder: 'e.g. Architectural Photographer & Visual Storyteller',
    type: 'text',
    required: true,
    whyNeeded: 'Centers the portfolio introduction around your actual craft.',
    affectedPlanFields: ['categorySpecifics.creatorRole', 'differentiators'],
    archetypes: ['portfolio'],
    aiCallPolicy: 'never',
  },
  {
    id: 'port_skills',
    label: 'Core Skills & Mediums (Optional)',
    explanation: 'Highlight tools, mediums, or specialized techniques.',
    placeholder: 'e.g. Editorial lighting, Art direction, Retouching',
    type: 'text',
    required: false,
    whyNeeded: 'Enriches your About and Services pages cleanly.',
    affectedPlanFields: ['categorySpecifics.skills'],
    archetypes: ['portfolio'],
    aiCallPolicy: 'never',
  },
  {
    id: 'port_featured_projects',
    label: 'Featured Projects / Works (One per line)',
    explanation: 'List portfolio works or client commissions you want highlighted.',
    placeholder: 'e.g.\nCivic Museum Monograph\nNordic Ceramic Lookbook',
    type: 'textarea',
    required: true,
    whyNeeded: 'Populates your featured project showcase.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.featuredProjects'],
    archetypes: ['portfolio'],
    aiCallPolicy: 'never',
  },

  // --- EDUCATION & TRAINING ---
  {
    id: 'edu_courses_offered',
    label: 'Courses / Programs Offered (One per line)',
    explanation: 'List programs, workshops, or cohorts open to learners.',
    placeholder: 'e.g.\nIELTS Academic Prep\nSpoken English Cohort',
    type: 'textarea',
    required: true,
    whyNeeded: 'Populates curriculum and program offerings.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.coursesOffered'],
    archetypes: ['education'],
    aiCallPolicy: 'never',
  },
  {
    id: 'edu_target_students',
    label: 'Target Students / Age Group (Optional)',
    explanation: 'Specify who the courses are designed for.',
    placeholder: 'e.g. High school students & working professionals',
    type: 'text',
    required: false,
    whyNeeded: 'Clarifies learner fit accurately.',
    affectedPlanFields: ['targetAudience', 'categorySpecifics.targetAgeGroups'],
    archetypes: ['education'],
    aiCallPolicy: 'never',
  },
  {
    id: 'edu_delivery_format',
    label: 'Learning Delivery Format (Optional)',
    explanation: 'Select how learners attend sessions.',
    type: 'radio',
    options: [
      { label: 'Online live or self-paced', value: 'online' },
      { label: 'In-person classroom / studio', value: 'in_person' },
      { label: 'Hybrid (In-person + Online)', value: 'hybrid' },
    ],
    required: false,
    whyNeeded: 'Clarifies attendance expectations accurately.',
    affectedPlanFields: ['categorySpecifics.deliveryFormat'],
    archetypes: ['education'],
    aiCallPolicy: 'never',
  },
  {
    id: 'edu_enrollment_goal',
    label: 'Registration / Admission Method (Optional)',
    explanation: 'How should prospective learners enrol?',
    type: 'radio',
    options: [
      { label: 'Submit Course Enquiry Form', value: 'enquiries' },
      { label: 'External Registration Portal', value: 'bookings_external' },
      { label: 'Phone / Campus Admissions Desk', value: 'calls' },
    ],
    required: false,
    whyNeeded: 'Routes course CTAs truthfully.',
    affectedPlanFields: ['categorySpecifics.enrollmentMethod', 'contactMethod'],
    archetypes: ['education'],
    aiCallPolicy: 'never',
  },

  // --- HOSPITALITY & ACCOMMODATION ---
  {
    id: 'hosp_property_type',
    label: 'Property Type & Setting',
    explanation: 'Describe your accommodation type and setting.',
    placeholder: 'e.g. Boutique Heritage Homestay surrounded by coffee estates',
    type: 'text',
    required: true,
    whyNeeded: 'Shapes accurate hospitality hero & about descriptions.',
    affectedPlanFields: ['categorySpecifics.propertyType', 'differentiators'],
    archetypes: ['hospitality'],
    aiCallPolicy: 'never',
  },
  {
    id: 'hosp_amenities',
    label: 'Room Types or Key Amenities (One per line)',
    explanation: 'List accommodation options and verified on-site amenities.',
    placeholder: 'e.g.\nGarden Suite\nFamily Villa\nComplimentary Breakfast',
    type: 'textarea',
    required: false,
    whyNeeded: 'Populates rooms and stay highlights without invented luxuries.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.amenities'],
    archetypes: ['hospitality'],
    aiCallPolicy: 'never',
  },
  {
    id: 'hosp_booking_channel',
    label: 'Guest Booking Method',
    explanation: 'How should guests check availability or book a stay?',
    type: 'radio',
    options: [
      { label: 'Booking Enquiry Form', value: 'enquiries' },
      { label: 'External Reservation Engine Link', value: 'bookings_external' },
      { label: 'Direct Phone Desk', value: 'calls' },
      { label: 'WhatsApp Reservation Desk', value: 'whatsapp' },
    ],
    required: true,
    whyNeeded: 'Wires verified booking buttons on the stay pages.',
    affectedPlanFields: ['primaryGoal', 'contactMethod'],
    archetypes: ['hospitality'],
    aiCallPolicy: 'never',
  },

  // --- EVENT VENUES ---
  {
    id: 'venue_primary_events',
    label: 'Hosted Event Formats & Spaces (One per line)',
    explanation: 'List events your venue accommodates cleanly.',
    placeholder: 'e.g.\nWedding Receptions\nCorporate Offsites\nPrivate Lawn Dining',
    type: 'textarea',
    required: true,
    whyNeeded: 'Populates event capability cards.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.featuredEvents'],
    archetypes: ['event-venue'],
    aiCallPolicy: 'never',
  },
  {
    id: 'venue_capacity_type',
    label: 'Venue Capacity & Facilities (Optional)',
    explanation: 'Share factual guest capacity, parking, or hall features if applicable.',
    placeholder: 'e.g. Indoor Hall up to 250 seated guests; Outdoor courtyard',
    type: 'text',
    required: false,
    whyNeeded: 'Prevents guessing guest counts or spatial capacities.',
    affectedPlanFields: ['categorySpecifics.venueCapacity'],
    archetypes: ['event-venue'],
    aiCallPolicy: 'never',
  },

  // --- NONPROFIT & COMMUNITY ---
  {
    id: 'np_mission_focus',
    label: 'Core Mission & Cause',
    explanation: 'Summarize who you serve and your primary mission.',
    placeholder: 'e.g. Providing free after-school STEM mentorship for underserved youth.',
    type: 'textarea',
    required: true,
    whyNeeded: 'Grounds the homepage narrative in your true mission.',
    affectedPlanFields: ['businessDescription', 'categorySpecifics.missionFocus'],
    archetypes: ['nonprofit'],
    aiCallPolicy: 'never',
  },
  {
    id: 'np_programs',
    label: 'Community Programs & Initiatives (One per line)',
    explanation: 'List active community initiatives or aid programs.',
    placeholder: 'e.g.\nWeekend Reading Clubs\nYouth Digital Literacy Workshops',
    type: 'textarea',
    required: false,
    whyNeeded: 'Populates verified initiative cards on the Services/Programs page.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.programsOffered'],
    archetypes: ['nonprofit'],
    aiCallPolicy: 'never',
  },
  {
    id: 'np_community_served',
    label: 'Community Served (Optional)',
    explanation: 'Specify the neighborhoods or beneficiary groups served.',
    placeholder: 'e.g. Families and youth across South East London',
    type: 'text',
    required: false,
    whyNeeded: 'Clarifies your audience cleanly.',
    affectedPlanFields: ['targetAudience'],
    archetypes: ['nonprofit'],
    aiCallPolicy: 'never',
  },
  {
    id: 'np_contribution_channel',
    label: 'Volunteer & Support Method (Optional)',
    explanation: 'How can supporters get involved?',
    type: 'radio',
    options: [
      { label: 'Volunteer / Community Enquiry Form', value: 'enquiries' },
      { label: 'External Verified Donation / Partner Link', value: 'bookings_external' },
      { label: 'Email Community Coordinator', value: 'brand' },
    ],
    required: false,
    whyNeeded: 'Ensures support CTAs only point to verified channels.',
    affectedPlanFields: ['categorySpecifics.contributionChannel', 'primaryGoal'],
    archetypes: ['nonprofit'],
    aiCallPolicy: 'never',
  },

  // --- PERSONAL BRAND ---
  {
    id: 'pb_primary_discipline',
    label: 'Professional Identity & Focus',
    explanation: 'Describe your role (e.g. Executive Coach, Author, Technology Keynote Speaker).',
    placeholder: 'e.g. Leadership Coach & Supply Chain Advisor',
    type: 'text',
    required: true,
    whyNeeded: 'Anchors the hero section to your genuine role.',
    affectedPlanFields: ['categorySpecifics.creatorRole', 'differentiators'],
    archetypes: ['personal-brand'],
    aiCallPolicy: 'never',
  },
  {
    id: 'pb_target_audience',
    label: 'Audience You Serve (Optional)',
    explanation: 'Describe readers, founders, teams, or organizations you work with.',
    placeholder: 'e.g. Mid-stage engineering leaders and founders',
    type: 'text',
    required: false,
    whyNeeded: 'Refines audience alignment.',
    affectedPlanFields: ['targetAudience'],
    archetypes: ['personal-brand'],
    aiCallPolicy: 'never',
  },
  {
    id: 'pb_key_topics',
    label: 'Core Topics, Advisory or Speaking Services (One per line)',
    explanation: 'List talks, advisory services, or content pillars.',
    placeholder: 'e.g.\n1:1 Executive Coaching\nEngineering Leadership Keynotes',
    type: 'textarea',
    required: true,
    whyNeeded: 'Populates your Services/Offerings cards cleanly.',
    affectedPlanFields: ['servicesOrProducts', 'categorySpecifics.topicsAndServices'],
    archetypes: ['personal-brand'],
    aiCallPolicy: 'never',
  },

  // --- MIXED-OTHER DISAMBIGUATION ---
  {
    id: 'disambig_business_model',
    label: 'Primary Activity Clarifier',
    explanation: 'Because your business spans multiple areas, clarify your core customer focus.',
    type: 'radio',
    options: [
      { label: 'In-person or remote professional services', value: 'service' },
      { label: 'Curated products & studio goods', value: 'product' },
      { label: 'Community programs, training, or experiences', value: 'experience' },
    ],
    required: true,
    whyNeeded: 'Resolves mixed category ambiguity without guessing.',
    affectedPlanFields: ['categorySpecifics.primaryActivityModel'],
    archetypes: ['mixed-other'],
    aiCallPolicy: 'never',
  },
  {
    id: 'disambig_offerings',
    label: 'Key Products or Services Offered (One per line)',
    explanation: 'List each distinct offering cleanly.',
    placeholder: 'e.g.\nCustom Workshop Sessions\nPrivate Group Bookings',
    type: 'textarea',
    required: true,
    whyNeeded: 'Populates verified services cleanly for mixed businesses.',
    affectedPlanFields: ['servicesOrProducts'],
    archetypes: ['mixed-other'],
    aiCallPolicy: 'never',
  },

  // --- COMMON FACTUAL, CONTACT & DESIGN QUESTIONS (NEVER PREFILLED WITH FAKE VALUES) ---
  {
    id: 'common_location_area',
    label: 'City / Region Served (Optional)',
    explanation: 'Enter your city or region if location matters to your customers.',
    placeholder: 'e.g. Austin, TX (Leave blank if fully remote)',
    type: 'text',
    required: false,
    whyNeeded: 'Used for location copy only when supplied.',
    affectedPlanFields: ['location'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_address',
    label: 'Physical Street Address (Optional)',
    explanation: 'Enter your street address only if customers visit in person.',
    placeholder: 'e.g. 120 Market Street, Suite 4',
    type: 'text',
    required: false,
    whyNeeded: 'Enables truthful store-visit directions and Location section.',
    affectedPlanFields: ['contact.address'],
    operatingModels: ['physical_storefront', 'hybrid_physical_online', 'appointment_based'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_hours',
    label: 'Business Operating Hours (Optional)',
    explanation: 'Share opening days/hours only if fixed (never assumed).',
    placeholder: 'e.g. Tue–Sat: 10:00 AM – 7:00 PM',
    type: 'text',
    required: false,
    whyNeeded: 'Populates Location & Hours only when explicitly supplied.',
    affectedPlanFields: ['contact.hours'],
    operatingModels: ['physical_storefront', 'hybrid_physical_online', 'appointment_based', 'service_area'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_contact_phone',
    label: 'Business Phone Number (Optional unless phone calls selected)',
    explanation: 'Enter your real business phone number with country code.',
    placeholder: 'e.g. +1 512 555 0199',
    type: 'text',
    required: false,
    whyNeeded: 'Enables verified tel: call actions only when provided.',
    affectedPlanFields: ['contact.phone'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_contact_email',
    label: 'Business Contact Email (Optional)',
    explanation: 'Enter a real email address customers should reach.',
    placeholder: 'e.g. hello@yourbusiness.com',
    type: 'text',
    required: false,
    whyNeeded: 'Enables email contact details safely without fake addresses.',
    affectedPlanFields: ['contact.email'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_whatsapp',
    label: 'WhatsApp Business Number or Official Link (Optional)',
    explanation: 'Phone number with country code or verified https://wa.me/ link.',
    placeholder: 'e.g. +1 512 555 0199 or https://wa.me/15125550199',
    type: 'text',
    required: false,
    whyNeeded: 'Enables functional WhatsApp CTAs only when supplied.',
    affectedPlanFields: ['contact.whatsapp'],
    operatingModels: ['whatsapp_ordering', 'hybrid_physical_online', 'catalogue_without_checkout'],
    objectives: ['whatsapp'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_website_url',
    label: 'Existing Website or Booking URL (Optional)',
    explanation: 'Full HTTPS link to an existing website or external booking portal.',
    placeholder: 'https://yourbusiness.com',
    type: 'url',
    required: false,
    whyNeeded: 'Validates external links safely.',
    affectedPlanFields: ['existingWebsiteUrl', 'contact.website'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_social_instagram',
    label: 'Instagram Profile URL (Optional)',
    explanation: 'Full https://instagram.com/... link if active.',
    placeholder: 'https://instagram.com/yourhandle',
    type: 'url',
    required: false,
    whyNeeded: 'Adds social profile link only when configured.',
    affectedPlanFields: ['socialLinks.instagram'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_social_linkedin',
    label: 'LinkedIn Profile / Company URL (Optional)',
    explanation: 'Full https://linkedin.com/... link if active.',
    placeholder: 'https://linkedin.com/company/yourcompany',
    type: 'url',
    required: false,
    whyNeeded: 'Adds professional social profile link only when configured.',
    affectedPlanFields: ['socialLinks.linkedin'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_proof_points',
    label: 'Business-Provided Milestones or Proof Points (Optional)',
    explanation: 'Enter factual milestones provided by the business (e.g. Serving patients since 2015). Never fabricate reviews or awards.',
    placeholder: 'e.g. Family-owned studio operating since 2018 (Leave blank if none)',
    type: 'text',
    required: false,
    whyNeeded: 'Preserves factual accuracy; omitted if blank.',
    affectedPlanFields: ['proofPoints'],
    aiCallPolicy: 'never',
  },
  {
    id: 'common_style_direction',
    label: 'Visual Design Direction',
    explanation: 'Choose a visual family or let the engine match your category.',
    type: 'select',
    options: [
      { label: 'Recommended for Business Category', value: 'choose_for_me' },
      { label: 'Local Service (Clean, Trustworthy, Solid Actions)', value: 'local-service' },
      { label: 'Editorial (Refined Serif, Generous Spacing)', value: 'editorial' },
      { label: 'Modern (Crisp Cards, Structured Precision)', value: 'modern' },
      { label: 'Creative (Expressive Palette, Pill Accents)', value: 'creative' },
    ],
    required: false,
    whyNeeded: 'Selects BrandScalers design tokens cleanly without guessing.',
    affectedPlanFields: ['preferredDesignDirection'],
    aiCallPolicy: 'never',
    defaultValue: 'choose_for_me',
  },
  {
    id: 'common_additional_notes',
    label: 'Additional Website Notes (Optional)',
    explanation: 'Any special instructions, seasonal announcements, or constraints.',
    placeholder: 'e.g. Highlight weekend workshops clearly; keep tone understated.',
    type: 'textarea',
    required: false,
    whyNeeded: 'Carries nuance cleanly to Step 5 review and generation.',
    affectedPlanFields: ['additionalNotes'],
    aiCallPolicy: 'never',
  },
];

// Validate catalog definitions at load time
export const QUESTION_CATALOG: AdaptiveQuestion[] = RAW_QUESTION_CATALOG.map((q) =>
  AdaptiveQuestionSchema.parse(q)
);

const QUESTION_BY_ID = new Map(QUESTION_CATALOG.map((q) => [q.id, q]));

export function getQuestionById(id: string): AdaptiveQuestion | undefined {
  return QUESTION_BY_ID.get(id);
}

const NON_RETAIL_ARCHETYPES: ReadonlySet<Archetype> = new Set([
  'healthcare',
  'portfolio',
  'agency',
  'local-service',
  'restaurant',
  'education',
  'hospitality',
  'event-venue',
  'nonprofit',
  'personal-brand',
  'lead-gen',
]);

export interface QuestionFilterOptions {
  operatingModels?: OperatingModelType[];
  objectives?: ConversionObjective[];
}

/**
 * Deterministically filters the question catalog using archetype, operating models, and conversion objectives.
 * Never invokes AI and never returns irrelevant product/checkout/shipping prompts for service businesses.
 */
export function getAdaptiveQuestionsForInference(
  inference: BusinessInference,
  options?: QuestionFilterOptions
): AdaptiveQuestion[] {
  const models = new Set<OperatingModelType>(options?.operatingModels ?? []);
  const objectives = new Set<ConversionObjective>(options?.objectives ?? []);
  const recommended = new Set<string>(inference.recommendedQuestionIds);

  // Add context-relevant universal fields
  recommended.add('common_location_area');
  recommended.add('common_contact_email');
  recommended.add('common_contact_phone');
  recommended.add('common_proof_points');
  recommended.add('common_style_direction');
  recommended.add('common_website_url');
  recommended.add('common_social_instagram');
  recommended.add('common_social_linkedin');
  recommended.add('common_additional_notes');

  if (
    models.has('physical_storefront') ||
    models.has('hybrid_physical_online') ||
    models.has('appointment_based') ||
    objectives.has('store_visit')
  ) {
    recommended.add('common_address');
    recommended.add('common_hours');
  }

  if (models.has('service_area')) {
    recommended.add('common_hours');
  }

  if (models.has('whatsapp_ordering') || objectives.has('whatsapp')) {
    recommended.add('common_whatsapp');
  }

  // Filter every candidate deterministically
  const selected = QUESTION_CATALOG.filter((q) => {
    if (!recommended.has(q.id)) return false;

    if (NON_RETAIL_ARCHETYPES.has(inference.primaryArchetype)) {
      if (q.id.startsWith('ecom_') || q.id.startsWith('cat_')) {
        return false;
      }
    }

    if (q.archetypes && q.archetypes.length > 0 && !q.archetypes.includes(inference.primaryArchetype)) {
      return false;
    }

    // Check conditional operatingModels / objectives constraints when user explicitly picked models/objectives
    const hasModelFilter = q.operatingModels && q.operatingModels.length > 0;
    const hasObjFilter = q.objectives && q.objectives.length > 0;

    if ((hasModelFilter || hasObjFilter) && (models.size > 0 || objectives.size > 0)) {
      const modelMatch =
        hasModelFilter && q.operatingModels!.some((m) => models.has(m as OperatingModelType));
      const objMatch =
        hasObjFilter && q.objectives!.some((o) => objectives.has(o as ConversionObjective));
      // Allow universal contact_phone/address even if models only mildly match; enforce strictly on ecom_/whatsapp/address when online_only
      if (
        (q.id.startsWith('ecom_') || q.id === 'common_whatsapp' || q.id === 'common_address') &&
        !modelMatch &&
        !objMatch
      ) {
        return false;
      }
    }

    return true;
  });

  // Dynamically align required flags & labels based on explicit conversion objectives / channels
  const needsPhone =
    objectives.has('calls') || models.has('direct_phone');
  const needsWhatsapp =
    objectives.has('whatsapp') || models.has('whatsapp_ordering');
  const needsAddress = objectives.has('store_visit');

  return selected.map((q) => {
    if (q.id === 'common_contact_phone' && needsPhone) {
      return {
        ...q,
        label: 'Business Phone Number (Required for Direct Phone Calls)',
        required: true,
      };
    }
    if (q.id === 'common_whatsapp' && needsWhatsapp) {
      return {
        ...q,
        label: 'WhatsApp Number / Link (Required for WhatsApp Enquiries)',
        required: true,
      };
    }
    if (q.id === 'common_address' && needsAddress) {
      return {
        ...q,
        label: 'Physical Street Address (Required for Store Visits)',
        required: true,
      };
    }
    return q;
  });
}

/**
 * When a user changes category or operating model, keep universal answers (`common_*`)
 * and any answers whose question IDs remain active, dropping incompatible previous-category answers.
 */
export function retainCompatibleAnswers(
  previousAnswers: QuestionAnswerMap,
  nextQuestions: AdaptiveQuestion[]
): QuestionAnswerMap {
  const allowedIds = new Set(nextQuestions.map((q) => q.id));
  const retained: QuestionAnswerMap = {};
  for (const [key, val] of Object.entries(previousAnswers)) {
    if (key.startsWith('common_') || allowedIds.has(key)) {
      retained[key] = val;
    }
  }
  return retained;
}
