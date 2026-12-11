import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerEnv } from '@/lib/env';
import { apiError, HttpRequestError, parseBoundedJson } from '@/lib/http';
import {
  applyLocalSessionCookie,
  authenticateRequest,
  createRequestCookieContext,
  getSharedLocalMemoryAuthStore,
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
  const cookieContext = createRequestCookieContext(req);
  try {
    await enforceIpRateLimit(req, 'auth_ip', 'reset_password');

    const { user } = await authenticateRequest(req, cookieContext);
    const body = await parseBoundedJson(req, ResetPasswordSchema);

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient(cookieContext.target);

      const { error } = await supabase.auth.updateUser({ password: body.password });
      if (error) {
        throw new HttpRequestError(
          400,
          'PASSWORD_UPDATE_FAILED',
          'Unable to update password. Please request a fresh recovery link.'
        );
      }

      // Invalidate pre-existing sessions on other devices/tokens after password reset
      await supabase.auth.signOut({ scope: 'others' });

      return cookieContext.applyToResponse(
        NextResponse.json({
          success: true,
          message: 'Password updated successfully.',
        })
      );
    }

    const env = getServerEnv();
    if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
      const rotated = getSharedLocalMemoryAuthStore().updatePasswordForUser(user.id, body.password);
      const response = NextResponse.json({
        success: true,
        message: 'Password updated successfully.',
      });
      applyLocalSessionCookie(response, rotated.cookieValue);
      return response;
    }

    throw new HttpRequestError(503, 'AUTH_UNAVAILABLE', 'Authentication service is unavailable.');
  } catch (err) {
    return apiError(err, { route: '/api/auth/reset-password', cookieContext });
  }
}
