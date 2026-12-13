# Phase 3 Remediation Security Review

## Security Invariants Verified

1. **Strict Customer vs. Internal Privilege Separation:**
   - New RPCs (`finalize_generation_settlement`, `transition_generation_run_state`, `is_valid_generation_transition`) and maintenance procedures (`purge_archived_accounting_before`) have `REVOKE ALL ... FROM PUBLIC, anon, authenticated`. Retention RPC is additionally revoked from `service_role`.
   - `accounting_retention_audit` has `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` and zero `anon`/`authenticated` grants or policies.
   - `generation_runs.user_id = NULL` (after user deletion pseudonymization) never matches `auth.uid() = user_id`, keeping pseudonymized runs inaccessible to any signed-in client.
2. **Test Failure-Injection Isolation:**
   - `setTestAccountingFailureHooks()` in [`generation-store.ts`](file:///e:/website-builder-2.0/src/lib/persistence/generation-store.ts) throws immediately if invoked in `NODE_ENV === 'production'` and is never exposed via any API route or request parameter.
   - Neither PostgreSQL RPC includes any test-failure simulation parameter.
3. **Customer API Confidentiality & Cross-Tenant Isolation:**
   - `tests/phase3/security-and-api.test.ts`, `tests/api-protection.test.ts`, and `tests/integration/supabase.local.spec.ts` re-verified zero exposure of model IDs, token counts, pricing versions, USD expenditures, or cross-tenant projects/revisions/runs.
4. **Controlled Server-Only Model Routing:**
   - Client model/provider overrides remain blocked (`400`), and overridden server stage models now report `unbenchmarked_override` accurately.
