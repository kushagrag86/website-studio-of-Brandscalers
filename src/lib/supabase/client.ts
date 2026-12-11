'use client';

import { createBrowserClient } from '@supabase/ssr';
import { getAuthCookieOptions } from './cookie-options';

/**
 * Browser-safe Supabase SSR client helper using strictly NEXT_PUBLIC_* variables.
 * Never imports server-only secrets or service-role keys.
 *
 * Security note: Active Website Studio authentication is managed strictly via
 * same-origin server endpoints (/api/auth/*) using HttpOnly cookies. Browser JS
 * cannot read HttpOnly session cookies, so UI flows must use /api/auth/* routes
 * rather than calling createSupabaseBrowserClient().auth.getSession().
 */
export function createSupabaseBrowserClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error('Supabase public client is not configured.');
  }

  return createBrowserClient(url, anonKey, {
    cookieOptions: getAuthCookieOptions(process.env.NODE_ENV === 'production', { httpOnly: false }),
  });
}
