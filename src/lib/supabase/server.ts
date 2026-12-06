import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { getServerEnv } from '@/lib/env';
import { HttpRequestError } from '@/lib/http';
import { getAuthCookieOptions } from './cookie-options';

export interface CookieAdapterTarget {
  getAllCookies: () => Array<{ name: string; value: string }>;
  setCookie?: (name: string, value: string, options: CookieOptions) => void;
  setHeader?: (name: string, value: string) => void;
}

export function isSupabaseConfigured(): boolean {
  const env = getServerEnv();
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

function assertServerOnly(caller: string): void {
  if (typeof window !== 'undefined') {
    throw new Error(`${caller} must only execute on the server.`);
  }
}

export function parseCookieHeader(cookieHeader: string | null): Array<{ name: string; value: string }> {
  if (!cookieHeader) return [];
  return cookieHeader
    .split(';')
    .map((part) => {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) return null;
      const name = part.slice(0, eqIdx).trim();
      const rawVal = part.slice(eqIdx + 1).trim();
      if (!name) return null;
      try {
        return { name, value: decodeURIComponent(rawVal) };
      } catch {
        return { name, value: rawVal };
      }
    })
    .filter((entry): entry is { name: string; value: string } => entry !== null);
}

/**
 * Creates a request-scoped Supabase SSR client using verified environment settings.
 * Supports either an explicit HTTP request/response cookie target (Route Handlers / tests)
 * or Next.js App Router cookies() in Server Components.
 */
export async function createSupabaseServerClient(target?: CookieAdapterTarget) {
  assertServerOnly('createSupabaseServerClient');
  const env = getServerEnv();

  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    throw new HttpRequestError(
      503,
      'SUPABASE_UNAVAILABLE',
      'Authentication and database persistence are not configured on this server.'
    );
  }

  const cookieStore = target ? null : await cookies();
  const isProduction = env.NODE_ENV === 'production';

  return createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookieOptions: getAuthCookieOptions(isProduction),
    cookies: {
      getAll() {
        if (target) {
          return target.getAllCookies();
        }
        return cookieStore!.getAll().map((c) => ({ name: c.name, value: c.value }));
      },
      setAll(cookiesToSet, headers) {
        if (target) {
          if (target.setCookie) {
            for (const { name, value, options } of cookiesToSet) {
              target.setCookie(name, value, {
                ...getAuthCookieOptions(isProduction),
                ...options,
              });
            }
          }
          if (target.setHeader) {
            for (const [key, val] of Object.entries(headers)) {
              target.setHeader(key, val);
            }
          }
          return;
        }

        // Next.js Server Component contexts disallow mutating cookies; Middleware handles refresh there.
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore!.set(name, value, {
              ...getAuthCookieOptions(isProduction),
              ...options,
            });
          }
        } catch {
          // Ignore cookie write inside read-only Server Component render pass
        }
      },
    },
  });
}
