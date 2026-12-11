import type { CookieOptions } from '@supabase/ssr';

/**
 * Shared cookie options compatible with @supabase/ssr@0.12.7.
 * Server-managed auth cookies enforce HttpOnly, SameSite=Lax, Path=/,
 * and Secure in production HTTPS environments.
 */
export function getAuthCookieOptions(
  isProduction: boolean,
  overrides: { httpOnly?: boolean } = {}
): CookieOptions {
  return {
    path: '/',
    sameSite: 'lax',
    secure: isProduction,
    httpOnly: overrides.httpOnly ?? true,
    maxAge: 60 * 60 * 24 * 7, // 7 days refresh window; access token validity remains short-lived JWT
  };
}
