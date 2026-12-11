import { NextRequest, NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { apiError } from '@/lib/http';
import {
  clearLocalSessionCookie,
  createRequestCookieContext,
  getSharedLocalMemoryAuthStore,
  LOCAL_SESSION_COOKIE_NAME,
  readCookieValue,
} from '@/lib/auth';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/supabase/server';

export async function POST(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient(cookieContext.target);
      await supabase.auth.signOut({ scope: 'global' });

      return cookieContext.applyToResponse(
        NextResponse.json({ success: true, message: 'Signed out.' })
      );
    }

    const env = getServerEnv();
    if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
      const cookieVal = await readCookieValue(req, LOCAL_SESSION_COOKIE_NAME);
      getSharedLocalMemoryAuthStore().logoutCookie(cookieVal);

      const response = NextResponse.json({ success: true, message: 'Signed out.' });
      clearLocalSessionCookie(response);
      return response;
    }

    const response = NextResponse.json({ success: true, message: 'Signed out.' });
    clearLocalSessionCookie(response);
    return response;
  } catch (err) {
    return apiError(err, { route: '/api/auth/logout', cookieContext });
  }
}
