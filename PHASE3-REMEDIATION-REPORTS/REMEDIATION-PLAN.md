# Phase 3 Remediation Plan

**Target Repository:** `e:\website-builder-2.0` (`main` @ `f68625d58a12ff39730bf483add3ece490121486`)  
**Scope:** Targeted integrity, atomicity, immutability, routing accuracy, and documentation remediation without redesigning the 5-stage pipeline or altering Phase 2 migrations.

---

## Findings Addressed

1. **REM-P1-01 (P1 — Atomic Settlement):** Revision creation, credit commit, and final run state transition run in separate transactions in `src/engine/generation/phase3-pipeline.ts`. A crash or failure after revision save causes `refundCreditReservation()` to refund credits while leaving the persisted revision active.
   - **Fix:** Add `public.finalize_generation_settlement(...)` SECURITY DEFINER RPC (strict `service_role` only) in additive migration `supabase/migrations/202612130001_phase3_integrity_remediation.sql` executing project creation/lock, immutable revision creation, credit reservation commit, `generation_runs` final transition (`SUCCEEDED` or `STATIC_FALLBACK_SUCCEEDED`), and `generation_stage_events` audit insertion inside ONE PostgreSQL transaction. Mirror the same atomic boundary + test-only rollback/failure-injection hooks in `WorkspaceRepository` / `GenerationAccountingRepository` local stores.
2. **REM-P1-02 (P1 — Atomic State & Audit Persistence):** `SupabaseGenerationAccountingStore.transitionRunState()` updates `generation_runs` and inserts `generation_stage_events` in two separate calls and does not check the `insert` result.
   - **Fix:** Add `public.transition_generation_run_state(...)` SECURITY DEFINER RPC executing state validation, row-level `FOR UPDATE` lock, concurrency check, `generation_runs` update, and `generation_stage_events` insertion in ONE PostgreSQL transaction. Add atomic rollback + failure-injection support in local stores.
3. **REM-P2-01 (P2 — Accurate Model Benchmark Status):** `getModelRoutingConfiguration()` in `src/engine/generation/model-routing.ts` hardcodes `'benchmarked_approved'` on Stages 1–4 even when environment variables override them to different Gemini models.
   - **Fix:** Compare each stage's effective model against the canonical benchmarked model table (`stage1: gemini-3.8-flash`, `stage2: gemini-3.8-flash`, `stage3: gemini-3.5-flash-lite`, `stage4: gemini-3.5-flash-lite`), emitting `'benchmarked_approved'` only when matched and `'unbenchmarked_override'` when overridden, while preserving `'deterministic'` for Stage 5 and `'unbenchmarked_configurable_default'` for edit/repair.
4. **REM-P2-02 (P2 — Accounting Ledger DELETE & Cascade Protections):** `202612120001_phase3_generation_accounting.sql` blocks `UPDATE` on telemetry tables only, retains `DELETE` grants on `service_role`, uses `ON DELETE CASCADE` on `auth.users -> generation_runs -> stage/usage/cost/reconciliation`, and leaves `generation_reconciliation_findings` unprotected.
   - **Fix:** Additive migration `202612130001_phase3_integrity_remediation.sql` sets `generation_runs.user_id` nullable with `ON DELETE SET NULL` (preserving accounting records on user closure without leaking via RLS), sets child accounting FKs to `ON DELETE RESTRICT`, revokes `DELETE`/`TRUNCATE` from `service_role` (and `anon`/`authenticated`/`PUBLIC`), adds `BEFORE DELETE` immutability triggers (`prevent_immutable_accounting_delete`), adds controlled `BEFORE UPDATE` protection on `generation_reconciliation_findings`, and adds an explicit audited administrative retention RPC (`purge_archived_accounting_before`) requiring minimum 365-day retention age.
5. **REM-P2-03 (P2 — Root `README.md` Accuracy):** Root `README.md` still reflects the pre-Phase 2/3 vertical slice (wrong model names, variable credit description, "Zero mutation to existing databases", outdated workflows).
   - **Fix:** Rewrite `README.md` to accurately describe Website Studio 2.0, Vercel + Supabase architecture, 5-stage pipeline, current model allocation, fixed credit policy (`1,000 / 250 / 2 / 0`), static fallback rules, confidential server-side accounting separation, local setup, and honest implementation status.

## Verification Strategy

- Offline failure-injection suite testing failure at every settlement/audit boundary (revision save, credit commit, state transition, stage event insert, reconciliation insert, refund failure, concurrent conflict, process crash recovery).
- Real local PostgreSQL integration suite (`tests/integration/supabase.local.spec.ts`) verifying both RPCs, rollback on failure, concurrent conflicts, DELETE/CASCADE blocking, user pseudonymization on `deleteUser()`, and Phase 1/2 regression parity.
- Full `tsc --noEmit`, `npm test`, `npm run build`, `git diff --check`, and independent final diff review.
