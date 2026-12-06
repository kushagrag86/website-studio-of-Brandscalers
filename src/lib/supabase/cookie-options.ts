import type { CookieOptions } from '@supabase/ssr';

/**
 * Shared cookie options compatible with @supabase/ssr@0.12.7.
 * Enforces HTTPS-only Secure cookies in production and Lax SameSite protection.
 */
export function getAuthCookieOptions(isProduction: boolean): CookieOptions {
  return {
    path: '/',
    sameSite: 'lax',
    secure: isProduction,
    maxAge: 60 * 60 * 24 * 7, // 7 days refresh window; access token validity remains short-lived JWT
  };
}
