import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerEnv } from '@/lib/env';
import { apiError, HttpRequestError, parseBoundedJson } from '@/lib/http';
import { validateEmailAddress } from '@/lib/url-safety';
import {
  applyLocalSessionCookie,
  createRequestCookieContext,
  ensureVerifiedCustomerAccount,
  getSharedLocalMemoryAuthStore,
} from '@/lib/auth';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { enforceIpRateLimit } from '@/lib/rate-limit';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/supabase/server';

const LoginSchema = z
  .object({
    email: z.string().trim().min(3).max(254),
    password: z.string().min(1).max(128),
  })
  .strict();

export async function POST(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    await enforceIpRateLimit(req, 'auth_ip', 'login');

    const body = await parseBoundedJson(req, LoginSchema);
    const emailValidation = validateEmailAddress(body.email);
    if (!emailValidation.valid) {
      return cookieContext.applyToResponse(
        NextResponse.json(
          { success: false, code: 'INVALID_CREDENTIALS', error: 'Invalid email or password.' },
          { status: 401 }
        )
      );
    }

    const normalizedEmail = emailValidation.normalized!;

    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient(cookieContext.target);

      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password: body.password,
      });

      // Return uniform 401 on sign-in failure without leaking account existence or unverified status
      if (error || !data.user) {
        return cookieContext.applyToResponse(
          NextResponse.json(
            {
              success: false,
              code: 'INVALID_CREDENTIALS',
              error: 'Invalid email or password.',
            },
            { status: 401 }
          )
        );
      }

      const emailVerified = Boolean(data.user.email_confirmed_at || data.user.confirmed_at);
      if (!emailVerified) {
        await supabase.auth.signOut({ scope: 'global' });
        return cookieContext.applyToResponse(
          NextResponse.json(
            {
              success: false,
              code: 'EMAIL_NOT_VERIFIED',
              error: 'Please verify your email address before signing in.',
            },
            { status: 403 }
          )
        );
      }

      // Live cookie jar now holds the verified session cookies for subsequent DB calls in this request
      const verifiedUser = { id: data.user.id, email: data.user.email ?? normalizedEmail, emailVerified: true };
      await ensureVerifiedCustomerAccount(verifiedUser, cookieContext.target);

      return cookieContext.applyToResponse(
        NextResponse.json({
          success: true,
          user: verifiedUser,
        })
      );
    }

    const env = getServerEnv();
    if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
      const authStore = getSharedLocalMemoryAuthStore();
      const { user, cookieValue } = authStore.login(normalizedEmail, body.password);
      await ensureVerifiedCustomerAccount(user);

      const response = NextResponse.json({
        success: true,
        user,
      });
      applyLocalSessionCookie(response, cookieValue);
      return response;
    }

    throw new HttpRequestError(503, 'AUTH_UNAVAILABLE', 'Authentication service is unavailable.');
  } catch (err) {
    return apiError(err, { route: '/api/auth/login', cookieContext });
  }
}
