# Adaptive Question Catalog Audit & Filtering Rules

Every question in `QUESTION_CATALOG` satisfies:
- Unique deterministic string `id`
- `aiCallPolicy: 'never'`
- Explicit `placeholder` example (ZERO customer `defaultValue` prefills!)
- Category (`archetypes?: Archetype[]`) and operating-model (`operatingModels?: OperatingModelType[]`) applicability metadata

## Complete Reconciled Question Groups

- **Healthcare (`hc_*`):** `hc_treatments` (req), `hc_credentials` (opt), `hc_appointment_method` (req), `hc_emergency_disclaimer` (opt, conditional)
- **Restaurants (`rest_*`):** `rest_cuisine` (req), `rest_menu_highlights` (req), `rest_reservation_channel` (req), `rest_delivery_takeaway` (opt), `rest_dietary` (opt)
- **Physical Retail / Catalogue (`cat_*`):** `cat_product_categories` (req), `cat_featured_products` (opt), `cat_price_display` (opt)
- **Ecommerce (`ecom_*`):** `ecom_product_categories` (req), `ecom_checkout_provider` (opt), `ecom_catalogue_size` (opt), `ecom_shipping_coverage` (opt), `ecom_returns_policy` (opt), `ecom_store_url` (opt, url)
- **Local Services (`svc_*`):** `svc_primary_services` (req), `svc_service_radius` (req when service_area), `svc_emergency_availability` (opt), `svc_licensing_warranty` (opt)
- **Agency & Advisory (`agn_*`):** `agn_specialized_services` (req), `agn_target_industries` (opt), `agn_case_study_metrics` (opt)
- **Portfolio (`port_*`):** `port_creator_role` (req), `port_skills` (opt), `port_featured_projects` (req)
- **Education (`edu_*`):** `edu_courses_offered` (req), `edu_target_students` (opt), `edu_delivery_format` (opt), `edu_enrollment_goal` (opt)
- **Hospitality (`hosp_*`):** `hosp_property_type` (req), `hosp_amenities` (opt), `hosp_booking_channel` (req)
- **Event Venues (`venue_*`):** `venue_primary_events` (req), `venue_capacity_type` (opt)
- **Nonprofits (`np_*`):** `np_mission_focus` (req), `np_programs` (opt), `np_community_served` (opt), `np_contribution_channel` (opt)
- **Personal Brand (`pb_*`):** `pb_primary_discipline` (req), `pb_target_audience` (opt), `pb_key_topics` (req)
- **Mixed Disambiguation (`disambig_*`):** `disambig_business_model` (req when `mixed-other`), `disambig_offerings` (req when `mixed-other`)
- **Common Contact & Brand (`common_*`):** `common_location_area` (opt, required for storefront/local), `common_address` (opt, conditional storefront), `common_hours` (opt), `common_contact_phone` (conditional on `calls`/phone operating model), `common_contact_email` (opt/form email), `common_whatsapp` (conditional on WhatsApp model/goal), `common_website_url` (opt, url), `common_social_instagram` (opt, social url), `common_social_linkedin` (opt, social url), `common_proof_points` (opt), `common_style_direction` (neutral style choice), `common_additional_notes` (opt)
