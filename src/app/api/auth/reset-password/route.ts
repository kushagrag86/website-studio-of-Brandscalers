import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerEnv } from '@/lib/env';
import { apiError, HttpRequestError, parseBoundedJson } from '@/lib/http';
import {
  applyCookieTargetToNextResponse,
  createCookieTargetForResponse,
  getSharedLocalMemoryAuthStore,
  requireAuthenticatedUser,
} from '@/lib/auth';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { enforceIpRateLimit } from '@/lib/rate-limit';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/supabase/server';

const ResetPasswordSchema = z
  .object({
    password: z.string().min(8, 'New password must be at least 8 characters.').max(128),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    await enforceIpRateLimit(req, 'auth_ip', 'reset_password');

    const user = await requireAuthenticatedUser(req);
    const body = await parseBoundedJson(req, ResetPasswordSchema);

    if (isSupabaseConfigured()) {
      const cookieOut: { setCookies: Array<any>; headers: Record<string, string> } = {
        setCookies: [],
        headers: {},
      };
      const target = createCookieTargetForResponse(req, cookieOut);
      const supabase = await createSupabaseServerClient(target);

      const { error } = await supabase.auth.updateUser({ password: body.password });
      if (error) {
        throw new HttpRequestError(
          400,
          'PASSWORD_UPDATE_FAILED',
          'Unable to update password. Please request a fresh recovery link.'
        );
      }

      const response = NextResponse.json({
        success: true,
        message: 'Password updated successfully.',
      });
      return applyCookieTargetToNextResponse(response, cookieOut);
    }

    const env = getServerEnv();
    if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
      getSharedLocalMemoryAuthStore().updatePasswordForUser(user.id, body.password);
      return NextResponse.json({
        success: true,
        message: 'Password updated successfully.',
      });
    }

    throw new HttpRequestError(503, 'AUTH_UNAVAILABLE', 'Authentication service is unavailable.');
  } catch (err) {
    return apiError(err, { route: '/api/auth/reset-password' });
  }
}
