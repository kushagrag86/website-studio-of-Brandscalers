import { NextRequest } from 'next/server';
import { ensureVerifiedCustomerAccount, requireAuthenticatedUser } from '@/lib/auth';
import { apiError, apiSuccess } from '@/lib/http';
import { getWorkspaceRepository } from '@/lib/persistence';
import { enforceUserRateLimit } from '@/lib/rate-limit';
import { parseCookieHeader } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser(req);
    await enforceUserRateLimit(user.id, 'project_read');

    const target = {
      getAllCookies: () => parseCookieHeader(req.headers.get('cookie')),
    };

    await ensureVerifiedCustomerAccount(user, target);
    const repo = await getWorkspaceRepository(target);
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

    return apiSuccess({
      balance: summary.account?.balance ?? 0,
      transactions: safeTransactions,
    });
  } catch (err) {
    return apiError(err, { route: '/api/credits' });
  }
}
