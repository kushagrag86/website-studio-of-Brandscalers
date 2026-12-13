import crypto from 'crypto';
import { WebsiteDocumentSchema } from '@/engine/schemas/website-document';
import { BusinessProfileSchema } from '@/engine/schemas/business-profile';
import { HttpRequestError } from '@/lib/http';
import type { WorkspaceRepository } from './repository';
import {
  FIXED_OPERATION_CREDIT_COSTS,
  INITIAL_SIGNUP_CREDITS,
  type CommitCreditsInput,
  type CommitCreditsResult,
  type CreateProjectInput,
  type CreateRevisionInput,
  type CreditAccountRecord,
  type CreditSummaryRecord,
  type CreditTransactionRecord,
  type ProjectDetailRecord,
  type ProjectRecord,
  type RefundCreditsInput,
  type RefundCreditsResult,
  type ReserveCreditsInput,
  type ReserveCreditsResult,
  type UpdateProjectProfileInput,
  type WebsiteRevisionRecord,
} from './types';

function slugifyName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const safeBase = base.length >= 2 ? base : 'site';
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${safeBase}-${suffix}`;
}

/**
 * Deterministic in-memory repository for offline tests and explicit local development mode ONLY.
 * Mirrors PostgreSQL unique constraints, immutability rules, row-level ownership checks,
 * optimistic concurrency checks, and atomic credit reservation/commit/refund invariants.
 * Must never be selected in production.
 */
export class LocalMemoryWorkspaceStore implements WorkspaceRepository {
  private readonly projects = new Map<string, ProjectRecord>();
  private readonly revisions = new Map<string, WebsiteRevisionRecord>();
  private readonly creditAccounts = new Map<string, CreditAccountRecord>();
  private readonly creditTransactions = new Map<string, CreditTransactionRecord>();

  clear(): void {
    this.projects.clear();
    this.revisions.clear();
    this.creditAccounts.clear();
    this.creditTransactions.clear();
  }

  async listProjects(userId: string): Promise<ProjectRecord[]> {
    return Array.from(this.projects.values())
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((p) => structuredClone(p));
  }

  async createProject(input: CreateProjectInput): Promise<ProjectRecord> {
    const trimmedName = input.name.trim();
    if (!trimmedName || trimmedName.length > 120) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Project name must be between 1 and 120 characters.');
    }

    let profile = input.businessProfile ?? null;
    if (profile !== null) {
      profile = BusinessProfileSchema.parse(profile);
    }

    const desiredSlug = input.slug?.trim().toLowerCase() || slugifyName(trimmedName);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(desiredSlug) || desiredSlug.length < 2 || desiredSlug.length > 80) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Project slug must be lowercase alphanumeric with hyphens.');
    }

    for (const existing of this.projects.values()) {
      if (existing.slug === desiredSlug) {
        throw new HttpRequestError(409, 'SLUG_CONFLICT', 'A project with this slug already exists.');
      }
    }

    const now = new Date().toISOString();
    const record: ProjectRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      name: trimmedName,
      slug: desiredSlug,
      businessProfile: profile ? structuredClone(profile) : null,
      status: 'draft',
      activeDraftRevisionId: null,
      publishedRevisionId: null,
      createdAt: now,
      updatedAt: now,
    };

    this.projects.set(record.id, structuredClone(record));
    return structuredClone(record);
  }

  async updateProjectProfile(input: UpdateProjectProfileInput): Promise<ProjectRecord> {
    const project = this.projects.get(input.projectId);
    if (!project || project.userId !== input.userId) {
      throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }

    const validatedProfile = BusinessProfileSchema.parse(input.businessProfile);
    const trimmedName = input.name?.trim();
    if (trimmedName && trimmedName.length > 120) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Project name must be between 1 and 120 characters.');
    }

    project.businessProfile = structuredClone(validatedProfile);
    if (trimmedName) {
      project.name = trimmedName;
    }
    project.updatedAt = new Date().toISOString();
    this.projects.set(project.id, project);

    return structuredClone(project);
  }

  async getProjectDetail(userId: string, projectId: string): Promise<ProjectDetailRecord | null> {
    const project = this.projects.get(projectId);
    if (!project || project.userId !== userId) {
      return null;
    }

    const projectRevisions = Array.from(this.revisions.values())
      .filter((r) => r.projectId === projectId && r.userId === userId)
      .sort((a, b) => b.versionNumber - a.versionNumber)
      .map((r) => structuredClone(r));

    const activeRevision =
      (project.activeDraftRevisionId
        ? projectRevisions.find((r) => r.id === project.activeDraftRevisionId)
        : projectRevisions[0]) ?? null;

    return {
      project: structuredClone(project),
      activeRevision,
      revisions: projectRevisions,
    };
  }

  async createRevision(input: CreateRevisionInput): Promise<WebsiteRevisionRecord> {
    const project = this.projects.get(input.projectId);
    if (!project || project.userId !== input.userId) {
      throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }

    if (
      input.expectedActiveRevisionId !== undefined &&
      input.expectedActiveRevisionId !== null &&
      project.activeDraftRevisionId !== input.expectedActiveRevisionId
    ) {
      throw new HttpRequestError(
        409,
        'REVISION_CONFLICT',
        'A newer draft revision already exists. Reload the latest version before saving.'
      );
    }

    const validatedDoc = WebsiteDocumentSchema.parse(input.document);
    let validatedProfile = project.businessProfile;
    if (input.businessProfile !== undefined && input.businessProfile !== null) {
      validatedProfile = BusinessProfileSchema.parse(input.businessProfile);
    }

    const maxVersion = Array.from(this.revisions.values())
      .filter((r) => r.projectId === project.id)
      .reduce((max, r) => Math.max(max, r.versionNumber), 0);

    const now = new Date().toISOString();
    const revision: WebsiteRevisionRecord = {
      id: crypto.randomUUID(),
      projectId: project.id,
      userId: project.userId,
      versionNumber: maxVersion + 1,
      document: structuredClone(validatedDoc),
      changeSource: input.changeSource,
      isPublishedSnapshot: false,
      createdAt: now,
    };

    this.revisions.set(revision.id, structuredClone(revision));

    // Advance active draft pointer while preserving publishedRevisionId and status untouched
    project.activeDraftRevisionId = revision.id;
    project.businessProfile = validatedProfile ? structuredClone(validatedProfile) : null;
    project.updatedAt = now;
    this.projects.set(project.id, project);

    return structuredClone(revision);
  }

  async provisionInitialCredits(
    userId: string
  ): Promise<{ account: CreditAccountRecord; granted: boolean }> {
    const now = new Date().toISOString();
    let account = this.creditAccounts.get(userId);
    if (!account) {
      account = {
        userId,
        balance: 0,
        createdAt: now,
        updatedAt: now,
      };
      this.creditAccounts.set(userId, account);
    }

    const existingInitialGrant = Array.from(this.creditTransactions.values()).find(
      (tx) => tx.userId === userId && tx.operationType === 'initial_grant'
    );
    if (existingInitialGrant) {
      return { account: structuredClone(account), granted: false };
    }

    const tx: CreditTransactionRecord = {
      id: crypto.randomUUID(),
      userId,
      projectId: null,
      idempotencyKey: `initial_grant:${userId}`,
      operationType: 'initial_grant',
      creditsDelta: INITIAL_SIGNUP_CREDITS,
      status: 'committed',
      relatedTransactionId: null,
      createdAt: now,
    };

    this.creditTransactions.set(tx.id, tx);
    account.balance += INITIAL_SIGNUP_CREDITS;
    account.updatedAt = now;
    this.creditAccounts.set(userId, account);

    return { account: structuredClone(account), granted: true };
  }

  async getCreditSummary(userId: string): Promise<CreditSummaryRecord> {
    const account = this.creditAccounts.get(userId);
    const transactions = Array.from(this.creditTransactions.values())
      .filter((tx) => tx.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((tx) => structuredClone(tx));

    return {
      account: account ? structuredClone(account) : null,
      transactions,
    };
  }

  async reserveCredits(input: ReserveCreditsInput): Promise<ReserveCreditsResult> {
    const cost = FIXED_OPERATION_CREDIT_COSTS[input.operationType];
    if (cost === undefined) {
      throw new HttpRequestError(400, 'INVALID_OPERATION', 'Unsupported credit operation type.');
    }

    const trimmedKey = input.idempotencyKey.trim();
    if (!trimmedKey || trimmedKey.length > 160) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'A valid idempotency key is required.');
    }

    const account = this.creditAccounts.get(input.userId);
    if (!account) {
      throw new HttpRequestError(404, 'CREDIT_ACCOUNT_NOT_FOUND', 'Customer credit account not found.');
    }

    const existing = Array.from(this.creditTransactions.values()).find(
      (tx) => tx.userId === input.userId && tx.idempotencyKey === trimmedKey
    );
    if (existing) {
      if (existing.operationType !== input.operationType) {
        throw new HttpRequestError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key already used for a different operation.');
      }
      return {
        transaction: structuredClone(existing),
        balance: account.balance,
        replayed: true,
      };
    }

    if (input.projectId) {
      const proj = this.projects.get(input.projectId);
      if (!proj || proj.userId !== input.userId) {
        throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
    }

    if (account.balance < cost) {
      throw new HttpRequestError(402, 'INSUFFICIENT_CREDITS', 'Insufficient credits for this operation.');
    }

    const now = new Date().toISOString();
    account.balance -= cost;
    account.updatedAt = now;
    this.creditAccounts.set(input.userId, account);

    const tx: CreditTransactionRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      projectId: input.projectId ?? null,
      idempotencyKey: trimmedKey,
      operationType: input.operationType,
      creditsDelta: cost === 0 ? 0 : -cost,
      status: 'reserved',
      relatedTransactionId: null,
      createdAt: now,
    };
    this.creditTransactions.set(tx.id, tx);

    return {
      transaction: structuredClone(tx),
      balance: account.balance,
      replayed: false,
    };
  }

  async commitCreditReservation(input: CommitCreditsInput): Promise<CommitCreditsResult> {
    const account = this.creditAccounts.get(input.userId);
    const tx = this.creditTransactions.get(input.transactionId);
    if (!account || !tx || tx.userId !== input.userId) {
      throw new HttpRequestError(404, 'CREDIT_TRANSACTION_NOT_FOUND', 'Credit transaction not found.');
    }

    if (tx.status === 'committed') {
      return {
        transaction: structuredClone(tx),
        balance: account.balance,
        replayed: true,
      };
    }

    if (tx.status !== 'reserved') {
      throw new HttpRequestError(409, 'INVALID_TRANSACTION_STATE', 'Only reserved credit transactions can be committed.');
    }

    tx.status = 'committed';
    this.creditTransactions.set(tx.id, tx);

    return {
      transaction: structuredClone(tx),
      balance: account.balance,
      replayed: false,
    };
  }

  async refundCreditReservation(input: RefundCreditsInput): Promise<RefundCreditsResult> {
    const trimmedKey = input.idempotencyKey.trim();
    if (!trimmedKey || trimmedKey.length > 160) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'A valid refund idempotency key is required.');
    }

    const account = this.creditAccounts.get(input.userId);
    if (!account) {
      throw new HttpRequestError(404, 'CREDIT_ACCOUNT_NOT_FOUND', 'Customer credit account not found.');
    }

    const existingRefund = Array.from(this.creditTransactions.values()).find(
      (t) => t.userId === input.userId && t.idempotencyKey === trimmedKey
    );
    if (existingRefund) {
      if (existingRefund.operationType !== 'refund' || existingRefund.relatedTransactionId !== input.transactionId) {
        throw new HttpRequestError(409, 'IDEMPOTENCY_CONFLICT', 'Refund idempotency key mismatch.');
      }
      return {
        refundTransaction: structuredClone(existingRefund),
        balance: account.balance,
        refundedCredits: existingRefund.creditsDelta,
        replayed: true,
      };
    }

    const tx = this.creditTransactions.get(input.transactionId);
    if (!tx || tx.userId !== input.userId) {
      throw new HttpRequestError(404, 'CREDIT_TRANSACTION_NOT_FOUND', 'Credit reservation not found.');
    }

    if (
      (tx.operationType !== 'ai_build' && tx.operationType !== 'ai_edit') ||
      tx.creditsDelta >= 0 ||
      tx.status !== 'reserved'
    ) {
      throw new HttpRequestError(
        409,
        'INVALID_TRANSACTION_STATE',
        'Only active un-committed build or edit reservations can be refunded.'
      );
    }

    const duplicateRefund = Array.from(this.creditTransactions.values()).find(
      (t) => t.operationType === 'refund' && t.relatedTransactionId === tx.id
    );
    if (duplicateRefund) {
      throw new HttpRequestError(409, 'DOUBLE_REFUND', 'Reservation has already been refunded.');
    }

    const refundAmount = Math.abs(tx.creditsDelta);
    const now = new Date().toISOString();

    tx.status = 'rolled_back';
    this.creditTransactions.set(tx.id, tx);

    account.balance += refundAmount;
    account.updatedAt = now;
    this.creditAccounts.set(input.userId, account);

    const refundTx: CreditTransactionRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      projectId: tx.projectId,
      idempotencyKey: trimmedKey,
      operationType: 'refund',
      creditsDelta: refundAmount,
      status: 'committed',
      relatedTransactionId: tx.id,
      createdAt: now,
    };
    this.creditTransactions.set(refundTx.id, refundTx);

    return {
      refundTransaction: structuredClone(refundTx),
      balance: account.balance,
      refundedCredits: refundAmount,
      replayed: false,
    };
  }

  /**
   * Test/local transaction snapshot helper mirroring PostgreSQL ROLLBACK on atomic multi-entity failures.
   */
  exportTransactionSnapshot(): {
    projects: Array<[string, ProjectRecord]>;
    revisions: Array<[string, WebsiteRevisionRecord]>;
    creditAccounts: Array<[string, CreditAccountRecord]>;
    creditTransactions: Array<[string, CreditTransactionRecord]>;
  } {
    return {
      projects: Array.from(this.projects.entries()).map(([k, v]) => [k, structuredClone(v)]),
      revisions: Array.from(this.revisions.entries()).map(([k, v]) => [k, structuredClone(v)]),
      creditAccounts: Array.from(this.creditAccounts.entries()).map(([k, v]) => [k, structuredClone(v)]),
      creditTransactions: Array.from(this.creditTransactions.entries()).map(([k, v]) => [k, structuredClone(v)]),
    };
  }

  restoreTransactionSnapshot(snap: {
    projects: Array<[string, ProjectRecord]>;
    revisions: Array<[string, WebsiteRevisionRecord]>;
    creditAccounts: Array<[string, CreditAccountRecord]>;
    creditTransactions: Array<[string, CreditTransactionRecord]>;
  }): void {
    this.projects.clear();
    for (const [k, v] of snap.projects) this.projects.set(k, v);
    this.revisions.clear();
    for (const [k, v] of snap.revisions) this.revisions.set(k, v);
    this.creditAccounts.clear();
    for (const [k, v] of snap.creditAccounts) this.creditAccounts.set(k, v);
    this.creditTransactions.clear();
    for (const [k, v] of snap.creditTransactions) this.creditTransactions.set(k, v);
  }
}
