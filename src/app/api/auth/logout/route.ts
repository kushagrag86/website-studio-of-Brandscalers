import { NextRequest, NextResponse } from 'next/server';
import { getServerEnv } from '@/lib/env';
import { apiError } from '@/lib/http';
import {
  applyCookieTargetToNextResponse,
  clearLocalSessionCookie,
  createCookieTargetForResponse,
  getSharedLocalMemoryAuthStore,
  LOCAL_SESSION_COOKIE_NAME,
  readCookieValue,
} from '@/lib/auth';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/supabase/server';

export async function POST(req: NextRequest) {
  try {
    if (isSupabaseConfigured()) {
      const cookieOut: { setCookies: Array<any>; headers: Record<string, string> } = {
        setCookies: [],
        headers: {},
      };
      const target = createCookieTargetForResponse(req, cookieOut);
      const supabase = await createSupabaseServerClient(target);
      await supabase.auth.signOut();

      const response = NextResponse.json({ success: true, message: 'Signed out.' });
      return applyCookieTargetToNextResponse(response, cookieOut);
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
    return apiError(err, { route: '/api/auth/logout' });
  }
}
