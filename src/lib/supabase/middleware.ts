import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { getServerEnv } from '@/lib/env';
import { getAuthCookieOptions } from './cookie-options';

/**
 * Refreshes active Supabase SSR session cookies on incoming requests and sets
 * CDN-safe Cache-Control headers whenever auth cookies are updated.
 * Note: Individual Route Handlers still enforce requireAuthenticatedUser() independently.
 */
export async function updateSupabaseSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const env = getServerEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return response;
  }

  const isProduction = env.NODE_ENV === 'production';

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookieOptions: getAuthCookieOptions(isProduction),
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, {
              ...getAuthCookieOptions(isProduction),
              ...options,
            });
          });
          for (const [key, val] of Object.entries(headers)) {
            response.headers.set(key, val);
          }
        },
      },
    }
  );

  // Refreshes session cleanly if access token expired and refresh token is valid.
  await supabase.auth.getUser();

  return response;
}
