# Phase 3 Database Change Review

**Additive Migration:** [`202612120001_phase3_generation_accounting.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612120001_phase3_generation_accounting.sql)

## Phase 2 Integrity Preserved

All 5 Phase 2 migrations (`202612070001` through `202612070005`) remain completely unmodified. Phase 3 reuses `credit_accounts`, `credit_transactions`, `projects`, `website_revisions`, and the existing Phase 2 RPCs (`reserve_credits`, `commit_credit_reservation`, `refund_credit_reservation`, `create_website_revision`).

## Phase 3 Objects Added

1. `public.prevent_immutable_accounting_update()` — Trigger function raising `42501` if any `UPDATE` is attempted on immutable accounting tables (`generation_stage_events`, `ai_usage_events`, `ai_cost_events`).
2. `public.generation_runs` — Tracks durable 15-state lifecycle (`CREATED` -> `SUCCEEDED | STATIC_FALLBACK_SUCCEEDED | FAILED | CANCELLED | REFUNDED`), with `UNIQUE (user_id, operation_type, idempotency_key)` and `request_payload_hash`.
   - RLS enabled & forced (`generation_runs_select_own_safe` for `authenticated`).
   - Column-level `GRANT SELECT` exposes only safe customer status fields (`id`, `user_id`, `project_id`, `revision_id`, `operation_type`, `state`, `safe_error_message`, `started_at`, `completed_at`, `created_at`, `updated_at`), excluding `request_payload_hash`, `credit_transaction_id`, `model_config_version`, `error_code`.
3. `public.generation_stage_events` — Internal lifecycle transition audit log (`REVOKE ALL` from `PUBLIC, anon, authenticated`; `service_role` only).
4. `public.ai_usage_events` — System B attempt-level AI token telemetry (`UNIQUE (logical_request_id, attempt_number)`), explicitly allowing `NULL` when token breakdown is unavailable and distinguishing `0` vs `NULL`. Zero `anon`/`authenticated` grants or policies.
5. `public.ai_cost_events` — System C official Gemini USD expenditure ledger (`UNIQUE (usage_event_id)`), tracking pricing version/effective date and `cost_completeness` (`COMPLETE | PARTIAL | UNAVAILABLE`). Zero `anon`/`authenticated` grants or policies.
6. `public.generation_reconciliation_findings` — Cross-ledger audit anomalies (`P0`/`P1`/`P2`). Zero `anon`/`authenticated` grants or policies.

## Verification Status

- Static SQL, RLS, privilege-revocation, and Phase 2 separation checks: **PASSED** ([`tests/rls-sql-audit.test.ts`](file:///e:/website-builder-2.0/tests/rls-sql-audit.test.ts) & [`tests/phase3/security-and-api.test.ts`](file:///e:/website-builder-2.0/tests/phase3/security-and-api.test.ts)).
- Live PostgreSQL migration application (`npx supabase db reset --local`) and live integration suite (`tests/integration/supabase.local.spec.ts`): **PASSED (`6/6` tests passed)** — verified anonymous/authenticated block on all 4 internal tables, column-restricted `generation_runs` grants, immutable triggers on `ai_usage_events`/`ai_cost_events`, cross-tenant isolation, and real Postgres build (`-250`) / edit (`-2`) credit & accounting roundtrips ([`live-supabase-integration.txt`](file:///e:/website-builder-2.0/PHASE3-REPORTS/evidence/database/live-supabase-integration.txt)).
