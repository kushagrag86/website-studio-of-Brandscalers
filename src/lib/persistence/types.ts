import { BusinessProfile } from '@/engine/schemas/business-profile';
import { WebsiteDocument } from '@/engine/schemas/website-document';

export type ProjectStatus = 'draft' | 'published';

export type RevisionChangeSource =
  | 'ai_build'
  | 'ai_edit'
  | 'manual_edit'
  | 'static_fallback'
  | 'restore';

export type CreditOperationType =
  | 'initial_grant'
  | 'ai_build'
  | 'ai_edit'
  | 'static_fallback'
  | 'refund'
  | 'admin_adjustment';

export type CreditTransactionStatus = 'reserved' | 'committed' | 'rolled_back';

export interface ProjectRecord {
  id: string;
  userId: string;
  name: string;
  slug: string;
  businessProfile: BusinessProfile | null;
  status: ProjectStatus;
  activeDraftRevisionId: string | null;
  publishedRevisionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebsiteRevisionRecord {
  id: string;
  projectId: string;
  userId: string;
  versionNumber: number;
  document: WebsiteDocument;
  changeSource: RevisionChangeSource;
  isPublishedSnapshot: boolean;
  createdAt: string;
}

export interface ProjectDetailRecord {
  project: ProjectRecord;
  activeRevision: WebsiteRevisionRecord | null;
  revisions: WebsiteRevisionRecord[];
}

export interface CreditAccountRecord {
  userId: string;
  balance: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreditTransactionRecord {
  id: string;
  userId: string;
  projectId: string | null;
  idempotencyKey: string;
  operationType: CreditOperationType;
  creditsDelta: number;
  status: CreditTransactionStatus;
  relatedTransactionId: string | null;
  createdAt: string;
}

export interface CreditSummaryRecord {
  account: CreditAccountRecord | null;
  transactions: CreditTransactionRecord[];
}

export interface CreateProjectInput {
  userId: string;
  name: string;
  slug?: string;
  businessProfile?: BusinessProfile | null;
}

export interface UpdateProjectProfileInput {
  userId: string;
  projectId: string;
  businessProfile: BusinessProfile;
  name?: string;
}

export interface CreateRevisionInput {
  userId: string;
  projectId: string;
  document: WebsiteDocument;
  changeSource: RevisionChangeSource;
  expectedActiveRevisionId?: string | null;
  businessProfile?: BusinessProfile | null;
}

export interface ReserveCreditsInput {
  userId: string;
  projectId?: string | null;
  operationType: 'ai_build' | 'ai_edit' | 'static_fallback';
  idempotencyKey: string;
}

export interface CommitCreditsInput {
  userId: string;
  transactionId: string;
}

export interface RefundCreditsInput {
  userId: string;
  transactionId: string;
  idempotencyKey: string;
}

export interface ReserveCreditsResult {
  transaction: CreditTransactionRecord;
  balance: number;
  replayed: boolean;
}

export interface CommitCreditsResult {
  transaction: CreditTransactionRecord;
  balance: number;
  replayed: boolean;
}

export interface RefundCreditsResult {
  refundTransaction: CreditTransactionRecord;
  balance: number;
  refundedCredits: number;
  replayed: boolean;
}

export const INITIAL_SIGNUP_CREDITS = 1000;

export const FIXED_OPERATION_CREDIT_COSTS = {
  ai_build: 250,
  ai_edit: 2,
  static_fallback: 0,
} as const;
