import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getServerEnv } from '@/lib/env';
import { HttpRequestError } from '@/lib/http';

function assertServerOnly(caller: string): void {
  if (typeof window !== 'undefined') {
    throw new Error(`${caller} must only run on the server and never be imported into client bundles.`);
  }
}

export function isSupabaseAdminConfigured(): boolean {
  assertServerOnly('isSupabaseAdminConfigured');
  const env = getServerEnv();
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Returns a strictly server-only Supabase admin client authenticated with SUPABASE_SERVICE_ROLE_KEY.
 * Use ONLY for narrowly scoped privileged operations (e.g., atomic credit RPCs, atomic rate limiting)
 * and NEVER for ordinary user queries where user-scoped RLS applies.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  assertServerOnly('createSupabaseAdminClient');
  const env = getServerEnv();

  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new HttpRequestError(
      503,
      'SUPABASE_ADMIN_UNAVAILABLE',
      'Privileged persistence service is not configured on this server.'
    );
  }

  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
