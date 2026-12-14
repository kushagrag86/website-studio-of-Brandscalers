# Phase 5 — Schema-Contract & Rate-Limit Remediation Report

**Date:** 2026-12-14  
**Branch / Base Commit:** `main` @ `079ace0c10a513a3c855144302f267c925d92c1` (uncommitted remediation pass)  
**Scope:** Gemini Stage 1–4 / Repair / Edit JSON schema contracts, `@google/genai` `responseSchema` integration, strict validation preservation, and RPM 429 vs hard-quota classification.  

---

## 1. Root Cause Confirmed

Prior to this fix, all three fresh builds on `gemini-3.5-flash-lite` failed in `~1.75s` at `stage1_understanding` with `SCHEMA_VALIDATION_ERROR` (`HTTP 502`). Inspecting the existing pipeline revealed:

1. **Missing JSON contracts in prompts:** [phase3-pipeline.ts](file:///e:/website-builder-2.0/src/engine/generation/phase3-pipeline.ts) referenced internal TypeScript/Zod names (`BusinessUnderstandingSchema`, `GenerationBriefSchema`, `SitePlanSchema`, section props) without specifying exact key names, nested shapes, enum literals, `actionType` vs `type` field differences, or strict object boundaries.
2. **Missing structured output schema in transport:** [retry-policy.ts](file:///e:/website-builder-2.0/src/engine/generation/retry-policy.ts) passed `responseMimeType: 'application/json'` without passing `responseSchema` to `ai.models.generateContent(...)`.
3. **Envelope gap on Stage 4 / Repair:** Stage 4 previously fell back to treating raw JSON as `props` if `.props` wasn't present instead of strictly validating `{ sectionId, type, props }` with matching `sectionType`.
4. **RPM 429 misclassified as fatal quota exhaustion:** During live sequential multi-section generation (~18 calls within 42s), Google Gemini API's standard per-minute rate limit message (`429 RESOURCE_EXHAUSTED: You exceeded your current quota... GenerateRequestsPerMinute... Please retry in Xs`) matched `lower.includes('exceeded your current quota')` in `classifyGeminiProviderError()` and immediately terminated the run as non-retryable `PROVIDER_QUOTA_EXHAUSTED`.

---

## 2. Implemented Changes

1. **Added [schema-contracts.ts](file:///e:/website-builder-2.0/src/engine/generation/schema-contracts.ts):**
   - Built deterministic runtime Zod-to-Gemini `Schema` compiler (`zodToGeminiSchema`) supporting `ZodObject`, `ZodArray` (`minItems`/`maxItems`), `ZodEnum`, `ZodLiteral`, `ZodString` (bounds/regex/uuid/email notes), `ZodNumber` (`INTEGER`/`NUMBER`, `minimum`/`maximum`), `ZodBoolean`, `ZodUnion`/`ZodDiscriminatedUnion`, and recursive unwrapping of `ZodOptional`, `ZodDefault`, `ZodNullable`, `ZodEffects`, and `ZodReadonly`.
   - Excludes optional/defaulted fields from `responseSchema.required` and sets `nullable: false` on non-nullable fields so optional/omitted keys do not trigger `null` rejections.
   - Emits human-and-model-readable structural JSON contract summaries (`formatGeminiSchemaAsContractText`) directly synchronized with `responseSchema` + `.superRefine()` domain constraints (`SafeActionTarget`, `SafePhoneOptional`, `SafeEmailOptional`, `SafeImageUrl`, `GalleryGrid` media presence, `ContactForm` `isDemoMode: true`, `TestimonialList` `isDemoData: true`, `ServiceGrid.columns` string literal `'2'|'3'|'4'`).
   - Provides stage-level contracts (`stage1_understanding`, `stage2_prompt_synthesis`, `stage3_site_planning`), per-section Stage 4 / Repair envelope contracts (`getSectionSchemaContract`), and per-section partial Edit contracts (`getEditProposalSchemaContract`) avoiding empty `ZodRecord` objects.
2. **Updated [retry-policy.ts](file:///e:/website-builder-2.0/src/engine/generation/retry-policy.ts):**
   - Extended `GeminiStageRequest` and `executeStageWithRetry` with optional `responseSchema?: GenAiSchema`, forwarding it in `ai.models.generateContent({ config: { ..., responseSchema } })`.
   - Updated `classifyGeminiProviderError()` (`lines 302–339`) so temporary Gemini per-minute rate limits (`PerMinute` / `RequestsPerMinute` / `TokensPerMinute` / `retryAfterMs <= 180_000` without `PerDay`, `daily limit`, `limit: 0`, or `billing`) map to retryable `PROVIDER_RATE_LIMITED`, while genuine hard/daily/zero-limit quota failures still fail fast with `PROVIDER_QUOTA_EXHAUSTED`.
3. **Updated [phase3-pipeline.ts](file:///e:/website-builder-2.0/src/engine/generation/phase3-pipeline.ts):**
   - Updated `buildStage1Prompts`, `buildStage2Prompts`, `buildStage3Prompts`, `buildStage4SectionPrompts`, `buildRepairPrompt`, and `edit` prompt construction to embed explicit JSON contract specifications and attach `responseSchema` to every `executeStageWithRetry` call.
   - Added structural constraint in Stage 3 prompt prohibiting `gallery-grid` when customer `userAssets` is empty (preventing inevitable Stage 4 schema failure when `GalleryGridPropsSchema` requires `mediaUrl` or `mediaAsset`).
   - Enforced `GeneratedSectionOutputSchema.safeParse()` + `envelope.data.type === plannedSec.type` in Stage 4 and Repair parsers before `validateGeneratedSection(...)`, eliminating silent top-level key stripping or type mismatches.
   - Preserved `.strict()` Zod enforcement, anti-fabrication rules, customer credit accounting, internal cost separation, and production model defaults (`model-routing.ts` unchanged).
4. **Added Offline & Live Audit Tests:**
   - [schema-contracts.test.ts](file:///e:/website-builder-2.0/tests/phase3/schema-contracts.test.ts) covering Stage 1–3 contracts, all 12 section schemas, Repair & Edit contracts, missing fields, `.strict()` extra key rejection, invalid enums/types, null rejection, and end-to-end mock pipeline `responseSchema` forwarding.
   - [model-routing.test.ts](file:///e:/website-builder-2.0/tests/phase3/model-routing.test.ts) extended with Google RPM 429 (`PROVIDER_RATE_LIMITED` + `retryAfterMs`) vs PerDay (`PROVIDER_QUOTA_EXHAUSTED`) classification tests.
   - [gemini-fresh-audit.live.spec.ts](file:///e:/website-builder-2.0/tests/integration/gemini-fresh-audit.live.spec.ts) extended to assert `GEMINI_REPAIR_MODEL` and allow multi-minute bounded RPM retries during the 3-build live run.

---

## 3. Verification Summary

- `npx tsc --noEmit`: exit `0` (`0` errors).
- `npm test`: exit `0`, **28 / 28 test files, 168 / 168 tests passed**.
- `npm run build`: exit `0`, `19 / 19` routes built cleanly.
- Live 3-site generation under temporary `gemini-3.5-flash-lite` override across all stages: **3 / 3 succeeded**, `0` `SCHEMA_VALIDATION_ERROR`s across **103 live API calls** and **69 generated sections**, `0` repair invocations needed, `0` fallbacks.
