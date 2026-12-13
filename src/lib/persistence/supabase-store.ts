import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { WebsiteDocumentSchema } from '@/engine/schemas/website-document';
import { BusinessProfileSchema } from '@/engine/schemas/business-profile';
import { HttpRequestError } from '@/lib/http';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import type { WorkspaceRepository } from './repository';
import type {
  CommitCreditsInput,
  CommitCreditsResult,
  CreateProjectInput,
  CreateRevisionInput,
  CreditAccountRecord,
  CreditSummaryRecord,
  CreditTransactionRecord,
  ProjectDetailRecord,
  ProjectRecord,
  RefundCreditsInput,
  RefundCreditsResult,
  ReserveCreditsInput,
  ReserveCreditsResult,
  UpdateProjectProfileInput,
  WebsiteRevisionRecord,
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

function mapProjectRow(row: Record<string, unknown>): ProjectRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    slug: String(row.slug),
    businessProfile: (row.business_profile_json as ProjectRecord['businessProfile']) ?? null,
    status: row.status === 'published' ? 'published' : 'draft',
    activeDraftRevisionId: row.active_draft_revision_id ? String(row.active_draft_revision_id) : null,
    publishedRevisionId: row.published_revision_id ? String(row.published_revision_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapRevisionRow(row: Record<string, unknown>): WebsiteRevisionRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    userId: String(row.user_id),
    versionNumber: Number(row.version_number),
    document: WebsiteDocumentSchema.parse(row.document_json),
    changeSource: String(row.change_source) as WebsiteRevisionRecord['changeSource'],
    isPublishedSnapshot: Boolean(row.is_published_snapshot),
    createdAt: String(row.created_at),
  };
}

function mapCreditAccountRow(row: Record<string, unknown>): CreditAccountRecord {
  return {
    userId: String(row.user_id),
    balance: Number(row.balance),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapCreditTransactionRow(row: Record<string, unknown>): CreditTransactionRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    projectId: row.project_id ? String(row.project_id) : null,
    idempotencyKey: String(row.idempotency_key),
    operationType: String(row.operation_type) as CreditTransactionRecord['operationType'],
    creditsDelta: Number(row.credits_delta),
    status: String(row.status) as CreditTransactionRecord['status'],
    relatedTransactionId: row.related_transaction_id ? String(row.related_transaction_id) : null,
    createdAt: String(row.created_at),
  };
}

/**
 * Supabase Postgres persistence store.
 * Ordinary project/revision/credit reads run via the user-scoped SSR client so Postgres RLS
 * and explicit user_id ownership filters enforce defense-in-depth.
 * Privileged credit mutations run strictly server-side via the service-role client.
 */
export class SupabaseWorkspaceStore implements WorkspaceRepository {
  constructor(
    private readonly userClient: SupabaseClient,
    private readonly adminClientFactory: () => SupabaseClient = createSupabaseAdminClient
  ) {}

  async listProjects(userId: string): Promise<ProjectRecord[]> {
    const { data, error } = await this.userClient
      .from('projects')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) {
      throw new HttpRequestError(503, 'PERSISTENCE_UNAVAILABLE', 'Unable to load projects from database.');
    }

    return (data ?? []).map((row) => mapProjectRow(row as Record<string, unknown>));
  }

  async createProject(input: CreateProjectInput): Promise<ProjectRecord> {
    const trimmedName = input.name.trim();
    if (!trimmedName || trimmedName.length > 120) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Project name must be between 1 and 120 characters.');
    }

    const validatedProfile =
      input.businessProfile !== undefined && input.businessProfile !== null
        ? BusinessProfileSchema.parse(input.businessProfile)
        : null;

    const slug = input.slug?.trim().toLowerCase() || slugifyName(trimmedName);

    const { data, error } = await this.userClient
      .from('projects')
      .insert({
        user_id: input.userId,
        name: trimmedName,
        slug,
        business_profile_json: validatedProfile,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new HttpRequestError(409, 'SLUG_CONFLICT', 'A project with this slug already exists.');
      }
      throw new HttpRequestError(503, 'PERSISTENCE_UNAVAILABLE', 'Unable to create project.');
    }

    return mapProjectRow(data as Record<string, unknown>);
  }

  async updateProjectProfile(input: UpdateProjectProfileInput): Promise<ProjectRecord> {
    const validatedProfile = BusinessProfileSchema.parse(input.businessProfile);
    const trimmedName = input.name?.trim();
    if (trimmedName && trimmedName.length > 120) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Project name must be between 1 and 120 characters.');
    }

    const updatePayload: Record<string, unknown> = {
      business_profile_json: validatedProfile,
      updated_at: new Date().toISOString(),
    };
    if (trimmedName) {
      updatePayload.name = trimmedName;
    }

    const { data, error } = await this.userClient
      .from('projects')
      .update(updatePayload)
      .eq('id', input.projectId)
      .eq('user_id', input.userId)
      .select('*')
      .maybeSingle();

    if (error) {
      throw new HttpRequestError(503, 'PERSISTENCE_UNAVAILABLE', 'Unable to update project profile.');
    }
    if (!data) {
      throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }

    return mapProjectRow(data as Record<string, unknown>);
  }

  async getProjectDetail(userId: string, projectId: string): Promise<ProjectDetailRecord | null> {
    const { data: projectRow, error: projectErr } = await this.userClient
      .from('projects')
      .select('*')
      .eq('id', projectId)
      .eq('user_id', userId)
      .maybeSingle();

    if (projectErr) {
      throw new HttpRequestError(503, 'PERSISTENCE_UNAVAILABLE', 'Unable to load project.');
    }
    if (!projectRow) {
      return null;
    }

    const { data: revisionRows, error: revErr } = await this.userClient
      .from('website_revisions')
      .select('*')
      .eq('project_id', projectId)
      .eq('user_id', userId)
      .order('version_number', { ascending: false });

    if (revErr) {
      throw new HttpRequestError(503, 'PERSISTENCE_UNAVAILABLE', 'Unable to load project revisions.');
    }

    const project = mapProjectRow(projectRow as Record<string, unknown>);
    const revisions = (revisionRows ?? []).map((r) => mapRevisionRow(r as Record<string, unknown>));
    const activeRevision =
      (project.activeDraftRevisionId
        ? revisions.find((r) => r.id === project.activeDraftRevisionId)
        : revisions[0]) ?? null;

    return {
      project,
      activeRevision,
      revisions,
    };
  }

  async createRevision(input: CreateRevisionInput): Promise<WebsiteRevisionRecord> {
    const validatedDoc = WebsiteDocumentSchema.parse(input.document);
    const validatedProfile =
      input.businessProfile !== undefined && input.businessProfile !== null
        ? BusinessProfileSchema.parse(input.businessProfile)
        : null;

    const { data, error } = await this.userClient.rpc('create_website_revision', {
      p_project_id: input.projectId,
      p_document_json: validatedDoc,
      p_change_source: input.changeSource,
      p_expected_active_revision_id: input.expectedActiveRevisionId ?? null,
      p_business_profile_json: validatedProfile,
    });

    if (error) {
      if (error.code === '40001') {
        throw new HttpRequestError(
          409,
          'REVISION_CONFLICT',
          'A newer draft revision already exists. Reload the latest version before saving.'
        );
      }
      if (error.code === 'P0002' || error.code === '42501') {
        throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
      throw new HttpRequestError(503, 'PERSISTENCE_UNAVAILABLE', 'Failed to save revision.');
    }

    return mapRevisionRow(data as Record<string, unknown>);
  }

  async provisionInitialCredits(
    userId: string
  ): Promise<{ account: CreditAccountRecord; granted: boolean }> {
    const admin = this.adminClientFactory();
    const { data, error } = await admin.rpc('provision_initial_credits', {
      p_user_id: userId,
    });

    if (error || !data || !Array.isArray(data) || data.length === 0) {
      throw new HttpRequestError(503, 'CREDIT_SERVICE_UNAVAILABLE', 'Unable to provision credit account.');
    }

    const row = data[0] as { user_id: string; balance: number; granted: boolean };
    const summary = await this.getCreditSummary(userId);
    const account = summary.account ?? {
      userId: String(row.user_id),
      balance: Number(row.balance),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    return {
      account,
      granted: Boolean(row.granted),
    };
  }

  async getCreditSummary(userId: string): Promise<CreditSummaryRecord> {
    const [{ data: accountRow, error: accountErr }, { data: txRows, error: txErr }] =
      await Promise.all([
        this.userClient.from('credit_accounts').select('*').eq('user_id', userId).maybeSingle(),
        this.userClient
          .from('credit_transactions')
          .select('id, user_id, project_id, idempotency_key, operation_type, credits_delta, status, related_transaction_id, created_at')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(50),
      ]);

    if (accountErr || txErr) {
      throw new HttpRequestError(503, 'CREDIT_SERVICE_UNAVAILABLE', 'Unable to retrieve credit balance.');
    }

    return {
      account: accountRow ? mapCreditAccountRow(accountRow as Record<string, unknown>) : null,
      transactions: (txRows ?? []).map((row) => mapCreditTransactionRow(row as Record<string, unknown>)),
    };
  }

  async reserveCredits(input: ReserveCreditsInput): Promise<ReserveCreditsResult> {
    const admin = this.adminClientFactory();
    const { data, error } = await admin.rpc('reserve_credits', {
      p_user_id: input.userId,
      p_project_id: input.projectId ?? null,
      p_operation_type: input.operationType,
      p_idempotency_key: input.idempotencyKey,
    });

    if (error || !data || !Array.isArray(data) || data.length === 0) {
      if (error?.code === 'P0001' || error?.message?.includes('INSUFFICIENT_CREDITS')) {
        throw new HttpRequestError(402, 'INSUFFICIENT_CREDITS', 'Insufficient credits for this operation.');
      }
      if (error?.code === 'P0002') {
        throw new HttpRequestError(404, 'RESOURCE_NOT_FOUND', 'Credit account or project not found.');
      }
      if (error?.code === '23505') {
        throw new HttpRequestError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key already used for a different operation.');
      }
      throw new HttpRequestError(503, 'CREDIT_SERVICE_UNAVAILABLE', 'Unable to reserve credits.');
    }

    const row = data[0] as {
      transaction_id: string;
      balance: number;
      credits_delta: number;
      status: CreditTransactionRecord['status'];
      replayed: boolean;
    };

    return {
      transaction: {
        id: String(row.transaction_id),
        userId: input.userId,
        projectId: input.projectId ?? null,
        idempotencyKey: input.idempotencyKey,
        operationType: input.operationType,
        creditsDelta: Number(row.credits_delta),
        status: row.status,
        relatedTransactionId: null,
        createdAt: new Date().toISOString(),
      },
      balance: Number(row.balance),
      replayed: Boolean(row.replayed),
    };
  }

  async commitCreditReservation(input: CommitCreditsInput): Promise<CommitCreditsResult> {
    const admin = this.adminClientFactory();
    const { data, error } = await admin.rpc('commit_credit_reservation', {
      p_transaction_id: input.transactionId,
      p_user_id: input.userId,
    });

    if (error || !data || !Array.isArray(data) || data.length === 0) {
      if (error?.code === 'P0002') {
        throw new HttpRequestError(404, 'CREDIT_TRANSACTION_NOT_FOUND', 'Credit reservation not found.');
      }
      if (error?.code === '22023') {
        throw new HttpRequestError(409, 'INVALID_TRANSACTION_STATE', 'Transaction cannot be committed.');
      }
      throw new HttpRequestError(503, 'CREDIT_SERVICE_UNAVAILABLE', 'Unable to commit credit reservation.');
    }

    const row = data[0] as {
      transaction_id: string;
      balance: number;
      status: CreditTransactionRecord['status'];
      replayed: boolean;
    };

    return {
      transaction: {
        id: String(row.transaction_id),
        userId: input.userId,
        projectId: null,
        idempotencyKey: '',
        operationType: 'ai_build',
        creditsDelta: 0,
        status: row.status,
        relatedTransactionId: null,
        createdAt: new Date().toISOString(),
      },
      balance: Number(row.balance),
      replayed: Boolean(row.replayed),
    };
  }

  async refundCreditReservation(input: RefundCreditsInput): Promise<RefundCreditsResult> {
    const admin = this.adminClientFactory();
    const { data, error } = await admin.rpc('refund_credit_reservation', {
      p_transaction_id: input.transactionId,
      p_user_id: input.userId,
      p_idempotency_key: input.idempotencyKey,
    });

    if (error || !data || !Array.isArray(data) || data.length === 0) {
      if (error?.code === 'P0002') {
        throw new HttpRequestError(404, 'CREDIT_TRANSACTION_NOT_FOUND', 'Credit reservation not found.');
      }
      if (error?.code === '22023') {
        throw new HttpRequestError(409, 'INVALID_TRANSACTION_STATE', 'Only active reservations can be refunded.');
      }
      if (error?.code === '23505') {
        throw new HttpRequestError(409, 'DOUBLE_REFUND', 'Reservation has already been refunded.');
      }
      throw new HttpRequestError(503, 'CREDIT_SERVICE_UNAVAILABLE', 'Unable to refund credit reservation.');
    }

    const row = data[0] as {
      refund_transaction_id: string;
      balance: number;
      refunded_credits: number;
      replayed: boolean;
    };

    return {
      refundTransaction: {
        id: String(row.refund_transaction_id),
        userId: input.userId,
        projectId: null,
        idempotencyKey: input.idempotencyKey,
        operationType: 'refund',
        creditsDelta: Number(row.refunded_credits),
        status: 'committed',
        relatedTransactionId: input.transactionId,
        createdAt: new Date().toISOString(),
      },
      balance: Number(row.balance),
      refundedCredits: Number(row.refunded_credits),
      replayed: Boolean(row.replayed),
    };
  }
}
