# Phase 5 — Fresh AI Website Generation Report

**Date:** 2026-12-14  
**Test Spec:** [gemini-fresh-audit.live.spec.ts](file:///e:/website-builder-2.0/tests/integration/gemini-fresh-audit.live.spec.ts)  
**Evidence Artifact:** [generation-evidence.json](file:///e:/website-builder-2.0/PHASE5-REPORTS/visual-audit/fresh-generations/generation-evidence.json)  
**Audit-Only Model Override:** `gemini-3.5-flash-lite` for Stages 1, 2, 3, 4, and Repair (`temporaryAuditOnly: true`; production defaults in [model-routing.ts](file:///e:/website-builder-2.0/src/engine/generation/model-routing.ts) untouched).

---

## 1. Execution Summary

- **Builds Attempted:** 3 (`restaurant`, `clinic`, `ecommerce`)
- **Builds Succeeded:** **3 / 3** (`exit code 0`, `488.60s` total test duration)
- **Static Fallbacks Triggered:** **0** (`allowStaticFallback: false`)
- **Schema Validation Errors / Repair Calls:** **0** across all stages and all 69 generated sections
- **Transient Retries:** **25** total (`PROVIDER_UNAVAILABLE` HTTP 503 high-demand transient retries recovered cleanly via `retry-policy.ts`)
- **Customer Credit Settlement:** Initial balance `1,000` -> `250` charged per successful build (`750` total) -> ending balance `250` (`0` leaks, `3/3` committed `ai_build` ledger transactions)

---

## 2. Per-Website Generation & Accounting Telemetry

| Field | 1. Restaurant / Cafe | 2. Clinic / Healthcare | 3. Ecommerce / Retail |
|---|---|---|---|
| **Business Name** | Saffron & Crumb Hearth Kitchen | Harborview Orthopedic & Physio Clinic | Kestrel Outdoor Carry Co. |
| **Project ID** | `0b12e98c-d262-449e-9dc8-bd11c8576eb3` | `be2f089e-8533-4542-93fb-93cb577681b9` | `70d4e6b2-a9fa-4866-92b1-3c58dc2533fb` |
| **Generation Run ID** | `522bd14f-81c0-4a71-abbe-fd19f19aa890` | `4b8b7df0-b172-40f4-9ae8-1bec50560222` | `b0961ed3-40a0-4fd9-8905-447a7482f474` |
| **Revision ID** | `d5c08ea9-90aa-4f22-b2b8-4c35540865a0` | `552dc756-87cb-405d-a20d-af52b341ac32` | `1427ab67-bbe2-4534-a468-966d023e42f4` |
| **Run State** | `SUCCEEDED` | `SUCCEEDED` | `SUCCEEDED` |
| **Models Used (S1–S4)** | `gemini-3.5-flash-lite` (all 4) | `gemini-3.5-flash-lite` (all 4) | `gemini-3.5-flash-lite` (all 4) |
| **API Requests / Retries** | `44` / `19` (`PROVIDER_UNAVAILABLE`) | `28` / `3` (`PROVIDER_UNAVAILABLE`) | `31` / `3` (`PROVIDER_UNAVAILABLE`) |
| **Duration (`ms`)** | `244,749 ms` | `123,784 ms` | `119,959 ms` |
| **Tokens (In / Out / Think / Total)** | `35,615 / 8,605 / 0 / 44,220` | `34,115 / 8,350 / 0 / 42,465` | `40,110 / 9,415 / 0 / 49,525` |
| **Internal Provider Cost (USD)** | `$0.032197` | `$0.0311095` | `$0.0355705` |
| **Credits (Before / Charged / After)** | `1,000 / 250 / 750` | `750 / 250 / 500` | `500 / 250 / 250` |
| **Fallback Occurred** | `false` | `false` | `false` |
| **Completeness Gate** | `GO` (5 pages, 22 sections, 0 blockers) | `GO` (4 pages, 22 sections, 0 blockers) | `GO` (5 pages, 25 sections, 0 blockers) |
| **Design Family & Preset** | `editorial` / `Quiet luxury` (`cormorant-jost`, `#8a5d4e`) | `local-service` / `Warm clinic` (`figtree`, `#f58420`) | `modern` / `Corporate navy` (`montserrat-open`, `#1f4fd8`) |

**Aggregate Live Audit Expenditure (Internal Only):** `103` total API calls, `136,210` total tokens, `$0.098877` USD.

---

## 3. Technical Pipeline Findings Observed

1. **Schema-contract reliability:** Strict JSON contracts + Gemini `responseSchema` achieved a `100%` Stage 1–4 validation pass rate across all 69 generated sections without lowering `.strict()` enforcement or fabricating business facts.
2. **Per-page chrome drift (confirmed AI consistency gap):** Because Stage 4 generates `site-header` separately for every page, Gemini altered header `navLinks` labels on inner pages (switching `Home/About/Services` to full page titles on Restaurant `services`/`menu` and Clinic `services`) and reordered `Products` vs `Contact` on Ecommerce's `products` page.
3. **Production routing note (`gemini-3.8-flash`):** Earlier pre-remediation runs showed `models/gemini-3.8-flash` timing out at `~43.8s` (`504`/`503`) for Stages 1–2; production defaults in [model-routing.ts](file:///e:/website-builder-2.0/src/engine/generation/model-routing.ts) were NOT modified during this temporary override audit and require separate owner review before any model reallocation.
