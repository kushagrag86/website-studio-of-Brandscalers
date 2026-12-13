# Database Migration Review — `202612130001_phase3_integrity_remediation.sql`

**Migration File:** [`202612130001_phase3_integrity_remediation.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612130001_phase3_integrity_remediation.sql)  
**Applied Forward Via:** `npx supabase migration up` (non-destructive onto existing Phase 1, Phase 2, and Phase 3 schema)

## Summary of Schema, Constraint & Privilege Changes

1. **Foreign-Key & Cascade Hardening (`REM-P2-02`):**
   - `generation_runs.user_id` altered to nullable with `ON DELETE SET NULL`, and `generation_runs.credit_transaction_id` altered to `ON DELETE SET NULL`. Deleting a user account (`auth.users`) or historical user credit row pseudonymizes `generation_runs` (`user_id = NULL`, hidden from authenticated RLS `auth.uid() = user_id`) while preserving accounting history.
   - `generation_stage_events.generation_run_id`, `ai_usage_events.generation_run_id`, `ai_cost_events.generation_run_id`, `ai_cost_events.usage_event_id`, and `generation_reconciliation_findings.generation_run_id` hardened from `ON DELETE CASCADE` to `ON DELETE RESTRICT`.
2. **Append-Only DELETE Protection & Controlled Retention:**
   - Added `BEFORE DELETE` trigger `prevent_immutable_accounting_delete()` across `generation_runs`, `generation_stage_events`, `ai_usage_events`, `ai_cost_events`, `generation_reconciliation_findings`, and `accounting_retention_audit`.
   - Revoked `DELETE, TRUNCATE` on all 5 accounting tables from `PUBLIC, anon, authenticated, service_role`.
   - Protected immutable evidence columns on `generation_reconciliation_findings` via `prevent_reconciliation_finding_field_mutation()` while permitting status triage (`resolution_status`).
   - Added `purge_archived_accounting_before(p_cutoff, p_reason, p_operator)` revoked from `PUBLIC, anon, authenticated, service_role` (restricted to database maintenance role only, enforcing minimum 365-day cutoff and append-only audit entry in `accounting_retention_audit`).
3. **Atomic RPCs (`REM-P1-01`, `REM-P1-02`):**
   - `public.transition_generation_run_state(...)` validates state machine (`is_valid_generation_transition`), locks `generation_runs` `FOR UPDATE`, updates state/pointers, and inserts `generation_stage_events` in one PostgreSQL transaction (`service_role` only).
   - `public.finalize_generation_settlement(...)` executes project creation/lock, `website_revisions` insert + active pointer advance, uniform-lock credit commit (`credit_accounts -> credit_transactions`, validating `-250` for `ai_build`, `-2` for `ai_edit`, or `rolled_back`/null for `static_fallback`), `generation_runs` final transition, and `generation_stage_events` audit insert inside ONE PostgreSQL transaction (`service_role` only).

## Historical Migration Non-Regression
- Zero historical Phase 2 migrations (`202612070001`–`0005`) or initial Phase 3 migration (`202612120001`) were edited.
