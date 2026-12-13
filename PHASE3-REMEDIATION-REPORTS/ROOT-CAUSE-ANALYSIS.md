# Phase 3 Remediation — Root Cause Analysis

## 1. REM-P1-01: Non-Atomic Website Revision Persistence & Credit Settlement

- **Affected Files:** `src/engine/generation/phase3-pipeline.ts` (`runPhase3BuildGeneration`, `runPhase3AiEdit`), `src/lib/persistence/supabase-store.ts`, `src/lib/persistence/generation-store.ts`
- **Root Cause:** Settlement across AI build, AI edit, and static fallback performed three separate database roundtrips across separate PostgreSQL transactions:
  1. `workspaceRepo.createProject()` / `workspaceRepo.createRevision()` (appends row to `website_revisions` and advances `projects.active_draft_revision_id`)
  2. `workspaceRepo.commitCreditReservation()` (transitions `credit_transactions.status` from `'reserved'` to `'committed'`)
  3. `accountingRepo.transitionRunState()` (moves `generation_runs.state` to `'SUCCEEDED'` or `'STATIC_FALLBACK_SUCCEEDED'`)
  If step 2 or step 3 failed (or the Node process terminated mid-settlement), the `catch` block invoked `refundCreditReservation()`. Because `website_revisions` had already committed in PostgreSQL, the customer received both a permanent saved website revision AND a full credit refund (`250` or `2` credits restored), violating financial and data integrity.

## 2. REM-P1-02: Non-Atomic Generation State Transitions & Ignored Stage-Event Errors

- **Affected Files:** `src/lib/persistence/generation-store.ts` (`SupabaseGenerationAccountingStore.transitionRunState`, `LocalMemoryGenerationAccountingStore.transitionRunState`)
- **Root Cause:** `SupabaseGenerationAccountingStore.transitionRunState()` issued an `UPDATE` on `generation_runs` and then executed an unchecked `await admin.from('generation_stage_events').insert(...)` as a separate network call without reading `{ error }` or wrapping both mutations in one database transaction. Any constraint error, connection failure, or transient error on `generation_stage_events` left `generation_runs` permanently mutated with missing audit trail entries.

## 3. REM-P2-01: Inaccurate Model Benchmark Approval Metadata Under Environment Overrides

- **Affected Files:** `src/engine/generation/model-routing.ts` (`getModelRoutingConfiguration`)
- **Root Cause:** `getModelRoutingConfiguration()` resolved `GEMINI_STAGE1_MODEL`..`GEMINI_STAGE4_MODEL` overrides via `readConfiguredModelId()`, checked only whether the string existed in `APPROVED_GEMINI_MODELS` (`gemini-3.8-flash` or `gemini-3.5-flash-lite`), and unconditionally passed `'benchmarked_approved'` to `buildAssignment()`. Overriding `GEMINI_STAGE1_MODEL` to `gemini-3.5-flash-lite` (or `GEMINI_STAGE3_MODEL` to `gemini-3.8-flash`) falsely reported an unbenchmarked stage assignment as `'benchmarked_approved'`.

## 4. REM-P2-02: Incomplete Accounting Ledger DELETE & Cascade Deletion Protections

- **Affected Files:** `supabase/migrations/202612120001_phase3_generation_accounting.sql`
- **Root Cause:**
  1. `BEFORE UPDATE` triggers existed on `generation_stage_events`, `ai_usage_events`, and `ai_cost_events`, but NO `BEFORE DELETE` triggers existed on any accounting table, and `GRANT ALL ... TO service_role` granted `DELETE` and `TRUNCATE` privileges.
  2. `generation_runs.user_id` used `ON DELETE CASCADE`, and child tables (`generation_stage_events`, `ai_usage_events`, `ai_cost_events`, `generation_reconciliation_findings`) also used `ON DELETE CASCADE`. Deleting a user (`auth.users`) or a `generation_runs` row could silently cascade-delete historical AI usage, USD expenditure, and audit logs.
  3. `generation_reconciliation_findings` lacked immutable protections on core finding metadata.

## 5. REM-P2-03: Outdated Root `README.md` Documentation

- **Affected File:** `README.md`
- **Root Cause:** `README.md` remained on pre-Phase 2/3 vertical-slice copy referencing outdated Gemini model IDs (`gemini-3` / `gemini-3.1-flash-lite`), variable token credit claims, `"Zero mutation to existing databases"`, and demo-only workflows.
