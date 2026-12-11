import { NextRequest, NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { apiError } from '@/lib/http';
import {
  createRequestCookieContext,
  ensureVerifiedCustomerAccount,
  requireAuthenticatedUser,
} from '@/lib/auth';
import { getWorkspaceRepository, isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { isSupabaseConfigured } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const env = getServerEnv();
    const authConfigured =
      isSupabaseConfigured() || (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized());

    if (!authConfigured) {
      return NextResponse.json({
        success: true,
        authenticated: false,
        authConfigured: false,
        user: null,
        credits: null,
      });
    }

    let user;
    try {
      user = await requireAuthenticatedUser(req, cookieContext.target);
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        return cookieContext.applyToResponse(
          NextResponse.json({
            success: true,
            authenticated: false,
            authConfigured: true,
            user: null,
            credits: null,
          })
        );
      }
      throw err;
    }

    await ensureVerifiedCustomerAccount(user, cookieContext.target);
    const repo = await getWorkspaceRepository(cookieContext.target);
    const creditSummary = await repo.getCreditSummary(user.id);

    return cookieContext.applyToResponse(
      NextResponse.json({
        success: true,
        authenticated: true,
        authConfigured: true,
        user,
        credits: creditSummary.account?.balance ?? 0,
      })
    );
  } catch (err) {
    return apiError(err, { route: '/api/auth/session', cookieContext });
  }
}
