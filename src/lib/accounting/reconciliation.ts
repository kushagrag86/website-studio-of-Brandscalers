import type { CreditTransactionRecord } from '@/lib/persistence/types';
import type {
  AiCostEventRecord,
  AiUsageEventRecord,
  GenerationRunRecord,
  ReconciliationFindingInput,
} from './types';

export interface ReconcileInput {
  runs: readonly GenerationRunRecord[];
  usageEvents: readonly AiUsageEventRecord[];
  costEvents: readonly AiCostEventRecord[];
  creditTransactions: readonly CreditTransactionRecord[];
  expectedProviderAttemptCountByRunId?: ReadonlyMap<string, number>;
}

/**
 * Pure cross-ledger audit detector comparing:
 * - Generation Runs lifecycle state
 * - System A (Customer Credit Ledger)
 * - System B (Actual AI Usage Events)
 * - System C (Actual AI Provider Cost Events)
 *
 * Never mutates historical ledger rows; emits immutable findings for internal inspection.
 */
export function detectReconciliationDiscrepancies(
  input: ReconcileInput
): ReconciliationFindingInput[] {
  const findings: ReconciliationFindingInput[] = [];
  const runById = new Map(input.runs.map((r) => [r.id, r]));

  // 1. Duplicate usage events per (logicalRequestId, attemptNumber)
  const seenAttemptKeys = new Set<string>();
  const usageById = new Map<string, AiUsageEventRecord>();
  const usageByRun = new Map<string, AiUsageEventRecord[]>();

  for (const u of input.usageEvents) {
    usageById.set(u.id, u);
    const attemptKey = `${u.logicalRequestId}:${u.attemptNumber}`;
    if (seenAttemptKeys.has(attemptKey)) {
      findings.push({
        generationRunId: u.generationRunId,
        usageEventId: u.id,
        findingCode: 'DUPLICATE_USAGE_EVENT',
        severity: 'P0',
        expectedState: 'Unique (logicalRequestId, attemptNumber) usage event',
        actualState: `Duplicate usage event for ${attemptKey}`,
      });
    }
    seenAttemptKeys.add(attemptKey);

    if (u.generationRunId) {
      const list = usageByRun.get(u.generationRunId) ?? [];
      list.push(u);
      usageByRun.set(u.generationRunId, list);
    }

    // Check missing token counts on succeeded provider requests
    if (u.outcome === 'succeeded' && u.usageAvailabilityStatus !== 'COMPLETE') {
      findings.push({
        generationRunId: u.generationRunId,
        usageEventId: u.id,
        findingCode: 'MISSING_OR_PARTIAL_TOKEN_COUNT',
        severity: 'P1',
        expectedState: 'COMPLETE token breakdown on succeeded attempt',
        actualState: `usageAvailabilityStatus=${u.usageAvailabilityStatus}`,
      });
    }

    // Check arithmetic consistency when all core fields exist
    if (
      u.promptTokens !== null &&
      u.candidatesTokens !== null &&
      u.totalTokens !== null
    ) {
      const expectedSum = u.promptTokens + u.candidatesTokens + (u.thoughtsTokens ?? 0);
      if (expectedSum > u.totalTokens) {
        findings.push({
          generationRunId: u.generationRunId,
          usageEventId: u.id,
          findingCode: 'INCONSISTENT_AGGREGATE_TOKENS',
          severity: 'P1',
          expectedState: `totalTokens >= sum(parts) (${expectedSum})`,
          actualState: `totalTokens=${u.totalTokens}`,
        });
      }
    }
  }

  // 2. Duplicate cost events & missing cost records for usage events
  const costByUsageId = new Map<string, AiCostEventRecord>();
  for (const c of input.costEvents) {
    if (costByUsageId.has(c.usageEventId)) {
      findings.push({
        generationRunId: c.generationRunId,
        usageEventId: c.usageEventId,
        costEventId: c.id,
        findingCode: 'DUPLICATE_COST_EVENT',
        severity: 'P0',
        expectedState: 'Single cost event per usageEventId',
        actualState: `Duplicate cost event for usageEventId=${c.usageEventId}`,
      });
    }
    costByUsageId.set(c.usageEventId, c);
  }

  for (const u of input.usageEvents) {
    if (!costByUsageId.has(u.id)) {
      findings.push({
        generationRunId: u.generationRunId,
        usageEventId: u.id,
        findingCode: 'USAGE_WITHOUT_COST_EVENT',
        severity: 'P0',
        expectedState: 'Matching ai_cost_events record for every ai_usage_events row',
        actualState: `No cost event found for usageEventId=${u.id}`,
      });
    }
  }

  // 3. Provider attempts without usage records (when expected count supplied)
  if (input.expectedProviderAttemptCountByRunId) {
    for (const [runId, expectedCount] of input.expectedProviderAttemptCountByRunId.entries()) {
      const recordedCount = (usageByRun.get(runId) ?? []).length;
      if (recordedCount !== expectedCount) {
        findings.push({
          generationRunId: runId,
          findingCode: 'PROVIDER_ATTEMPTS_MISSING_USAGE',
          severity: 'P0',
          expectedState: `${expectedCount} recorded ai_usage_events rows`,
          actualState: `${recordedCount} recorded rows`,
        });
      }
    }
  }

  // 4. Cross-check credit transactions vs generation runs
  const txById = new Map(input.creditTransactions.map((t) => [t.id, t]));
  const runByCreditTxId = new Map<string, GenerationRunRecord>();
  for (const run of input.runs) {
    if (run.creditTransactionId) {
      runByCreditTxId.set(run.creditTransactionId, run);
    }
  }

  for (const tx of input.creditTransactions) {
    if (
      (tx.operationType === 'ai_build' || tx.operationType === 'ai_edit' || tx.operationType === 'static_fallback') &&
      !runByCreditTxId.has(tx.id)
    ) {
      findings.push({
        creditTransactionId: tx.id,
        findingCode: 'CREDIT_TRANSACTION_WITHOUT_RUN',
        severity: 'P1',
        expectedState: 'Credit transaction linked to an operational generation_runs record',
        actualState: `No generation_runs record references creditTransactionId=${tx.id}`,
      });
    }
  }

  // 5. Generation Run vs Credit Billing Invariants
  for (const run of input.runs) {
    const linkedTx = run.creditTransactionId ? txById.get(run.creditTransactionId) : undefined;

    if (run.state === 'SUCCEEDED') {
      if (run.operationType === 'ai_build' && (!linkedTx || linkedTx.status !== 'committed' || linkedTx.creditsDelta !== -250)) {
        findings.push({
          generationRunId: run.id,
          creditTransactionId: run.creditTransactionId,
          findingCode: 'SUCCEEDED_BUILD_WITHOUT_COMMITTED_CHARGE',
          severity: 'P0',
          expectedState: 'Committed -250 credit transaction for SUCCEEDED ai_build',
          actualState: linkedTx ? `${linkedTx.status}:${linkedTx.creditsDelta}` : 'missing credit transaction',
        });
      }
      if (run.operationType === 'ai_edit' && (!linkedTx || linkedTx.status !== 'committed' || linkedTx.creditsDelta !== -2)) {
        findings.push({
          generationRunId: run.id,
          creditTransactionId: run.creditTransactionId,
          findingCode: 'SUCCEEDED_EDIT_WITHOUT_COMMITTED_CHARGE',
          severity: 'P0',
          expectedState: 'Committed -2 credit transaction for SUCCEEDED ai_edit',
          actualState: linkedTx ? `${linkedTx.status}:${linkedTx.creditsDelta}` : 'missing credit transaction',
        });
      }
    }

    if (run.state === 'FAILED' || run.state === 'CANCELLED' || run.state === 'REFUNDED') {
      if (linkedTx && linkedTx.status === 'committed' && linkedTx.creditsDelta < 0) {
        findings.push({
          generationRunId: run.id,
          creditTransactionId: linkedTx.id,
          findingCode: 'FAILED_RUN_WITH_RETAINED_CHARGE',
          severity: 'P0',
          expectedState: 'Rolled-back / zero charge for failed or cancelled run',
          actualState: `committed:${linkedTx.creditsDelta}`,
        });
      }
    }

    if (run.state === 'STATIC_FALLBACK_SUCCEEDED' || run.operationType === 'static_fallback') {
      if (linkedTx && linkedTx.status === 'committed' && linkedTx.creditsDelta !== 0) {
        findings.push({
          generationRunId: run.id,
          creditTransactionId: linkedTx.id,
          findingCode: 'STATIC_FALLBACK_WITH_NONZERO_CHARGE',
          severity: 'P0',
          expectedState: '0 customer credits for static fallback',
          actualState: `${linkedTx.status}:${linkedTx.creditsDelta}`,
        });
      }
    }

    if (!runById.has(run.id)) {
      findings.push({
        generationRunId: run.id,
        findingCode: 'RUN_INDEX_CORRUPTION',
        severity: 'P0',
        expectedState: 'Valid run',
        actualState: 'Missing run',
      });
    }
  }

  return findings;
}
