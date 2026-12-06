'use client';

import { createBrowserClient } from '@supabase/ssr';
import { getAuthCookieOptions } from './cookie-options';

/**
 * Browser-safe Supabase SSR client using strictly NEXT_PUBLIC_* variables.
 * Never imports server-only secrets or service-role keys.
 */
export function createSupabaseBrowserClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error('Supabase public client is not configured.');
  }

  return createBrowserClient(url, anonKey, {
    cookieOptions: getAuthCookieOptions(process.env.NODE_ENV === 'production'),
  });
}
