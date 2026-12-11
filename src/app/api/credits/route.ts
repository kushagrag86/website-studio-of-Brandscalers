import { NextRequest } from 'next/server';
import { authenticateRequest, createRequestCookieContext, ensureVerifiedCustomerAccount } from '@/lib/auth';
import { apiError, apiSuccess } from '@/lib/http';
import { getWorkspaceRepository } from '@/lib/persistence';
import { enforceUserRateLimit } from '@/lib/rate-limit';

export async function GET(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'project_read');

    await ensureVerifiedCustomerAccount(user, cookieContext.target);
    const repo = await getWorkspaceRepository(cookieContext.target);
    const summary = await repo.getCreditSummary(user.id);

    // Expose strictly customer-safe fields only (never model IDs, AI tokens, or USD expenditure)
    const safeTransactions = summary.transactions.map((tx) => ({
      id: tx.id,
      projectId: tx.projectId,
      operationType: tx.operationType,
      creditsDelta: tx.creditsDelta,
      status: tx.status,
      createdAt: tx.createdAt,
    }));

    return cookieContext.applyToResponse(
      apiSuccess({
        balance: summary.account?.balance ?? 0,
        transactions: safeTransactions,
      })
    );
  } catch (err) {
    return apiError(err, { route: '/api/credits', cookieContext });
  }
}
