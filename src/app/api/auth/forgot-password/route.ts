import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getServerEnv } from '@/lib/env';
import { apiError, apiSuccess, HttpRequestError, parseBoundedJson } from '@/lib/http';
import { validateEmailAddress } from '@/lib/url-safety';
import {
  createCookieTargetForResponse,
  getSharedLocalMemoryAuthStore,
  getTrustedAppOrigin,
} from '@/lib/auth';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { enforceIpRateLimit } from '@/lib/rate-limit';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/supabase/server';

const ForgotPasswordSchema = z
  .object({
    email: z.string().trim().min(3).max(254),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    await enforceIpRateLimit(req, 'auth_ip', 'forgot_password');

    const body = await parseBoundedJson(req, ForgotPasswordSchema);
    const emailValidation = validateEmailAddress(body.email);
    const genericMessage =
      'If an account exists for that email address, password recovery instructions have been sent.';

    if (!emailValidation.valid) {
      return apiSuccess({ message: genericMessage });
    }

    const normalizedEmail = emailValidation.normalized!;
    const origin = getTrustedAppOrigin(req);

    if (isSupabaseConfigured()) {
      const cookieOut = { setCookies: [], headers: {} };
      const target = createCookieTargetForResponse(req, cookieOut);
      const supabase = await createSupabaseServerClient(target);

      await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: `${origin}/auth/callback?next=/reset-password`,
      });

      return apiSuccess({ message: genericMessage });
    }

    const env = getServerEnv();
    if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
      const { resetToken } = getSharedLocalMemoryAuthStore().requestPasswordReset(normalizedEmail);
      return apiSuccess({
        message: genericMessage,
        ...(resetToken
          ? {
              localRecoveryPath: `/auth/callback?local_token=${encodeURIComponent(
                resetToken
              )}&purpose=recovery&next=/reset-password`,
            }
          : {}),
      });
    }

    throw new HttpRequestError(503, 'AUTH_UNAVAILABLE', 'Authentication service is unavailable.');
  } catch (err) {
    return apiError(err, { route: '/api/auth/forgot-password' });
  }
}
