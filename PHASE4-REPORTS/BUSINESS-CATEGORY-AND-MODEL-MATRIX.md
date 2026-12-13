# Business Category, Operating Model & Conversion Objective Matrix

Every business profile separates **Category (Industry)**, **Operating Model(s)**, and **Conversion Objective(s)**:

| Archetype ID | Business Category | Default Compatible Operating Models | Supported Conversion Objectives |
|---|---|---|---|
| `healthcare` | Healthcare & Medical Practice | `appointment_based`, `physical_storefront`, `direct_phone`, `website_enquiry_form`, `external_booking_platform`, `hybrid_physical_online` | `calls`, `enquiries`, `bookings_external`, `whatsapp`, `store_visit` |
| `restaurant` | Restaurants, Cafes & Food | `physical_storefront`, `external_booking_platform`, `whatsapp_ordering`, `direct_phone`, `hybrid_physical_online` | `bookings_external`, `store_visit`, `whatsapp`, `calls`, `online_orders` |
| `catalogue` | Physical Retail & Boutiques | `physical_storefront`, `catalogue_without_checkout`, `whatsapp_ordering`, `website_enquiry_form`, `hybrid_physical_online` | `catalogue`, `store_visit`, `whatsapp`, `calls`, `enquiries` |
| `ecommerce` | Ecommerce & Online Stores | `online_store_checkout`, `hybrid_physical_online`, `online_only_service`, `whatsapp_ordering` | `online_orders`, `catalogue`, `enquiries`, `whatsapp` |
| `local-service` | Local Services & Trades | `service_area`, `direct_phone`, `website_enquiry_form`, `appointment_based`, `whatsapp_ordering` | `calls`, `whatsapp`, `enquiries`, `bookings_external` |
| `agency` | Agencies & B2B Consulting | `online_only_service`, `appointment_based`, `website_enquiry_form`, `direct_phone` | `enquiries`, `calls`, `bookings_external`, `portfolio` |
| `portfolio` | Creative Portfolios & Studios | `online_only_service`, `website_enquiry_form`, `appointment_based` | `portfolio`, `enquiries`, `calls` |
| `education` | Education & Training | `online_only_service`, `physical_storefront`, `appointment_based`, `hybrid_physical_online`, `website_enquiry_form` | `course_registrations`, `enquiries`, `bookings_external`, `calls` |
| `hospitality` | Hospitality & Accommodation | `physical_storefront`, `external_booking_platform`, `direct_phone`, `website_enquiry_form` | `bookings_external`, `calls`, `enquiries`, `store_visit` |
| `event-venue` | Event Venues & Spaces | `physical_storefront`, `appointment_based`, `website_enquiry_form`, `direct_phone` | `enquiries`, `bookings_external`, `calls`, `store_visit` |
| `nonprofit` | Nonprofits & Community | `physical_storefront`, `online_only_service`, `website_enquiry_form`, `hybrid_physical_online` | `enquiries`, `brand`, `calls`, `bookings_external` |
| `personal-brand` | Personal Brands & Coaches | `online_only_service`, `appointment_based`, `website_enquiry_form` | `enquiries`, `bookings_external`, `brand`, `calls` |
| `lead-gen` | Professional Advisory & Finance | `appointment_based`, `website_enquiry_form`, `direct_phone`, `physical_storefront`, `online_only_service` | `enquiries`, `calls`, `bookings_external` |
| `mixed-other` | Mixed / Specialized Business | All operating models | All objectives |
