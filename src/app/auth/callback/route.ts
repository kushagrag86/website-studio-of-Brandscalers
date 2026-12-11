import { NextRequest, NextResponse } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { getServerEnv } from '@/lib/env';
import {
  applyLocalSessionCookie,
  createRequestCookieContext,
  ensureVerifiedCustomerAccount,
  getSharedLocalMemoryAuthStore,
  getTrustedAppOrigin,
} from '@/lib/auth';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import { createSupabaseServerClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { validateInternalTarget } from '@/lib/url-safety';

const ALLOWED_CALLBACK_PATHS = new Set(['/', '/reset-password']);

function sanitizeRedirectPath(rawNext: string | null): string {
  if (!rawNext) return '/';
  const validation = validateInternalTarget(rawNext);
  if (!validation.valid) return '/';
  const normalized = validation.normalized!;
  return ALLOWED_CALLBACK_PATHS.has(normalized) ? normalized : '/';
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const origin = getTrustedAppOrigin(req);
  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type') as EmailOtpType | null;
  const localToken = url.searchParams.get('local_token');
  const purpose = url.searchParams.get('purpose');
  const nextPath = sanitizeRedirectPath(
    type === 'recovery' || purpose === 'recovery' ? '/reset-password' : url.searchParams.get('next')
  );

  if (isSupabaseConfigured()) {
    const cookieContext = createRequestCookieContext(req);
    try {
      const supabase = await createSupabaseServerClient(cookieContext.target);

      let verifiedUser: {
        id: string;
        email?: string | null;
        email_confirmed_at?: string | null;
        confirmed_at?: string | null;
      } | null = null;

      if (code) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (!error && data.user) {
          verifiedUser = data.user;
        }
      } else if (tokenHash && type) {
        const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
        if (!error && data.user) {
          verifiedUser = data.user;
        }
      }

      if (!verifiedUser) {
        return cookieContext.applyToResponse(
          NextResponse.redirect(`${origin}/?authError=verification_failed`)
        );
      }

      await ensureVerifiedCustomerAccount(
        {
          id: verifiedUser.id,
          email: verifiedUser.email ?? '',
          emailVerified: Boolean(verifiedUser.email_confirmed_at || verifiedUser.confirmed_at),
        },
        cookieContext.target
      );

      return cookieContext.applyToResponse(NextResponse.redirect(`${origin}${nextPath}`));
    } catch {
      return cookieContext.applyToResponse(
        NextResponse.redirect(`${origin}/?authError=verification_failed`)
      );
    }
  }

  const env = getServerEnv();
  if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized() && localToken) {
    try {
      const authStore = getSharedLocalMemoryAuthStore();
      const { user, cookieValue } =
        purpose === 'recovery'
          ? authStore.consumePasswordResetToken(localToken)
          : authStore.confirmEmailByToken(localToken);
      await ensureVerifiedCustomerAccount(user);

      const response = NextResponse.redirect(`${origin}${nextPath}`);
      applyLocalSessionCookie(response, cookieValue);
      return response;
    } catch {
      return NextResponse.redirect(`${origin}/?authError=verification_failed`);
    }
  }

  return NextResponse.redirect(`${origin}/?authError=verification_failed`);
}
