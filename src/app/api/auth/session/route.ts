import { NextRequest } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { apiError, apiSuccess } from '@/lib/http';
import { ensureVerifiedCustomerAccount, requireAuthenticatedUser } from '@/lib/auth';
import { getWorkspaceRepository, isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { isSupabaseConfigured, parseCookieHeader } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  try {
    const env = getServerEnv();
    const authConfigured = isSupabaseConfigured() || (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized());

    if (!authConfigured) {
      return apiSuccess({
        authenticated: false,
        authConfigured: false,
        user: null,
        credits: null,
      });
    }

    let user;
    try {
      user = await requireAuthenticatedUser(req);
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        return apiSuccess({
          authenticated: false,
          authConfigured: true,
          user: null,
          credits: null,
        });
      }
      throw err;
    }

    const target = {
      getAllCookies: () => parseCookieHeader(req.headers.get('cookie')),
    };

    await ensureVerifiedCustomerAccount(user, target);
    const repo = await getWorkspaceRepository(target);
    const creditSummary = await repo.getCreditSummary(user.id);

    return apiSuccess({
      authenticated: true,
      authConfigured: true,
      user,
      credits: creditSummary.account?.balance ?? 0,
    });
  } catch (err) {
    return apiError(err, { route: '/api/auth/session' });
  }
}
