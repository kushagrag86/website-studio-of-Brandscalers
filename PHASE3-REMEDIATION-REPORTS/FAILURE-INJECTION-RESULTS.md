# Failure Injection & Recovery Results

Executed in [`tests/phase3/remediation-integrity.test.ts`](file:///e:/website-builder-2.0/tests/phase3/remediation-integrity.test.ts) (`6/6` passed) and [`tests/integration/supabase.local.spec.ts`](file:///e:/website-builder-2.0/tests/integration/supabase.local.spec.ts) (`7/7` passed against live local PostgreSQL):

| Case | Injected Fault | Expected State | Observed State | Result |
|---|---|---|---|---|
| 1 | Revision persistence / pre-revision fault in settlement | Zero project/revision created; 250 refunded (`1000` balance); `REFUNDED` run | Matches expected invariant | **PASS** |
| 2 | Credit commit crash after revision creation (`beforeCreditCommitInSettlement` & Postgres missing tx) | Atomic rollback removes revision/project; 250 refunded (`1000` balance); zero committed charge | Matches expected invariant (verified in-memory AND live Postgres) | **PASS** |
| 3 | Generation run finalization crash (`beforeRunFinalizeInSettlement`) | Revision + credit commit rolled back; 250 refunded (`1000` balance); run `REFUNDED` | Matches expected invariant | **PASS** |
| 4 | Stage-event insert crash in `transitionRunState` & settlement (`beforeStageEventInsert`, Postgres `check` constraint error) | State update rolled back cleanly; stage event count unchanged | Matches expected invariant (verified in-memory AND live Postgres) | **PASS** |
| 5 | Reconciliation persistence failure (`beforeReconciliationInsert`) post-settlement | Settled revision & committed 250-credit charge preserved (`750` balance); internal warning added | Matches expected invariant | **PASS** |
| 6 | Refund outage after AI edit failure | Run transitions to `FAILED` (`CREDIT_SETTLEMENT_ERROR`), reservation preserved `reserved` (`996` after prior edit), zero false `REFUNDED` | Matches expected invariant | **PASS** |
| 7 | Concurrent edit race on same active revision | Winner saves `v2` & commits `-2` (`998`); loser throws conflict, rolls back revision, refunds `2` (`998` intact) | Matches expected invariant | **PASS** |
| 8 | Mid-flight process crash (`SECTION_GENERATION` + reserved 250 credits) | `recoverAbandonedGenerationRun()` refunds `250` (`1000`), transitions `REFUNDED`, repeats idempotently | Matches expected invariant | **PASS** |
| 9 | Direct & cascading DELETE attempts (`user`, `anon`, `service_role`, project delete, `deleteUser`) | Direct deletes rejected (`42501`/permission denied); project/user delete preserves accounting rows with pseudonymized `user_id = NULL` | Verified against live local Postgres | **PASS** |
