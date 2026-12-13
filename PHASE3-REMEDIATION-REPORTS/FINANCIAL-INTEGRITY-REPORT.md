# Financial Integrity Report — Phase 3 Remediation

## Approved Billing Policy (Unchanged)
| Operation | Customer Credits |
|---|---:|
| New verified account | `+1,000` |
| Successful AI website build | `250` |
| Successful AI edit | `2` |
| Static reusable-template build | `0` |
| Failed AI build or edit | `0` (reserved credits refunded automatically) |

## Atomicity & Settlement Guarantees

1. **AI Build Settlement (`ai_build`):**
   - Reserves `250` credits up front via Phase 2 `reserve_credits`.
   - After 5-stage generation and completeness gate pass, `finalizeSettlement()` atomically creates/updates project, appends `website_revisions` (`vN`), commits the `250`-credit reservation (`reserved -> committed`), sets `generation_runs.state = 'SUCCEEDED'`, and inserts `generation_stage_events`.
   - Any failure before or inside atomic settlement rolls back any provisional project/revision and refunds `250` credits via idempotent `refund_credit_reservation`.
2. **AI Edit Settlement (`ai_edit`):**
   - Reserves `2` credits, edits the single target section, validates completeness, and commits revision + `2` credits + `SUCCEEDED` + stage event atomically.
   - Concurrent conflicting edits trigger `409 REVISION_CONFLICT` inside settlement, roll back the losing revision completely, refund the loser's `2` credits, and preserve the winner's balance cleanly.
   - Refund failures transition `generation_runs` to `FAILED` (`CREDIT_SETTLEMENT_ERROR`) without forging a committed or refunded status.
3. **Static Fallback & Process Interruption Recovery:**
   - Direct static fallback creates zero negative charge (`0` credits); fallback recovery after AI failure verifies the prior reservation is `rolled_back` (`net 0`) inside the settlement RPC.
   - `recoverAbandonedGenerationRun()` deterministically refunds un-settled reservations and marks `REFUNDED`/`CANCELLED` idempotently if a process crashes mid-flight before settlement.
   - Reconciliation errors after settlement emit internal warnings without corrupting or rolling back already settled transactions.
