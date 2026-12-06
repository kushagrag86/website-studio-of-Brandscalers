import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerEnv } from '@/lib/env';
import { apiError, apiSuccess, HttpRequestError, parseBoundedJson } from '@/lib/http';
import { validateEmailAddress } from '@/lib/url-safety';
import {
  applyCookieTargetToNextResponse,
  createCookieTargetForResponse,
  ensureVerifiedCustomerAccount,
  getSharedLocalMemoryAuthStore,
  getTrustedAppOrigin,
} from '@/lib/auth';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { enforceIpRateLimit } from '@/lib/rate-limit';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/supabase/server';

const SignupSchema = z
  .object({
    email: z.string().trim().min(3).max(254),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    await enforceIpRateLimit(req, 'auth_ip', 'signup');

    const body = await parseBoundedJson(req, SignupSchema);
    const emailValidation = validateEmailAddress(body.email);
    if (!emailValidation.valid) {
      throw new HttpRequestError(400, 'INVALID_EMAIL', 'Please enter a valid email address.');
    }

    const normalizedEmail = emailValidation.normalized!;
    const origin = getTrustedAppOrigin(req);

    if (isSupabaseConfigured()) {
      const cookieOut: { setCookies: Array<any>; headers: Record<string, string> } = {
        setCookies: [],
        headers: {},
      };
      const target = createCookieTargetForResponse(req, cookieOut);
      const supabase = await createSupabaseServerClient(target);

      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password: body.password,
        options: {
          emailRedirectTo: `${origin}/auth/callback`,
        },
      });

      if (error) {
        if (error.status === 429) {
          throw new HttpRequestError(
            429,
            'RATE_LIMIT_EXCEEDED',
            'Too many authentication attempts. Please try again later.'
          );
        }
        // Generic response prevents account enumeration
        return apiSuccess({
          requiresEmailConfirmation: true,
          message: 'If this email can be registered, a verification link has been sent to your inbox.',
        });
      }

      const requiresConfirmation = !data.session;
      if (!requiresConfirmation && data.user) {
        await ensureVerifiedCustomerAccount(
          {
            id: data.user.id,
            email: data.user.email ?? normalizedEmail,
            emailVerified: true,
          },
          target
        );
        const response = NextResponse.json({
          success: true,
          requiresEmailConfirmation: false,
          message: 'Account created and signed in.',
        });
        return applyCookieTargetToNextResponse(response, cookieOut);
      }

      return apiSuccess({
        requiresEmailConfirmation: true,
        message: 'If this email can be registered, a verification link has been sent to your inbox.',
      });
    }

    const env = getServerEnv();
    if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
      const authStore = getSharedLocalMemoryAuthStore();
      const result = await authStore.signup(normalizedEmail, body.password);

      return apiSuccess({
        requiresEmailConfirmation: result.requiresEmailConfirmation,
        message: 'If this email can be registered, a verification link has been sent to your inbox.',
        ...(result.verificationToken
          ? {
              localVerificationPath: `/auth/callback?local_token=${encodeURIComponent(
                result.verificationToken
              )}&purpose=verify`,
            }
          : {}),
      });
    }

    throw new HttpRequestError(503, 'AUTH_UNAVAILABLE', 'Authentication service is unavailable.');
  } catch (err) {
    return apiError(err, { route: '/api/auth/signup' });
  }
}
