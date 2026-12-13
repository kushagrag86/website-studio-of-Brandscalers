import type {
  CommitCreditsInput,
  CommitCreditsResult,
  CreateProjectInput,
  CreateRevisionInput,
  CreditAccountRecord,
  CreditSummaryRecord,
  ProjectDetailRecord,
  ProjectRecord,
  RefundCreditsInput,
  RefundCreditsResult,
  ReserveCreditsInput,
  ReserveCreditsResult,
  UpdateProjectProfileInput,
  WebsiteRevisionRecord,
} from './types';

/**
 * Typed persistence abstraction separating customer projects, immutable revisions,
 * and atomic credit billing primitives from UI components and the AI generation engine.
 */
export interface WorkspaceRepository {
  listProjects(userId: string): Promise<ProjectRecord[]>;
  createProject(input: CreateProjectInput): Promise<ProjectRecord>;
  updateProjectProfile(input: UpdateProjectProfileInput): Promise<ProjectRecord>;
  getProjectDetail(userId: string, projectId: string): Promise<ProjectDetailRecord | null>;
  createRevision(input: CreateRevisionInput): Promise<WebsiteRevisionRecord>;
  provisionInitialCredits(userId: string): Promise<{ account: CreditAccountRecord; granted: boolean }>;
  getCreditSummary(userId: string): Promise<CreditSummaryRecord>;
  reserveCredits(input: ReserveCreditsInput): Promise<ReserveCreditsResult>;
  commitCreditReservation(input: CommitCreditsInput): Promise<CommitCreditsResult>;
  refundCreditReservation(input: RefundCreditsInput): Promise<RefundCreditsResult>;
}
