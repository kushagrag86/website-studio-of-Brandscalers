import { getServerEnv } from '@/lib/env';
import { HttpRequestError } from '@/lib/http';
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
  type CookieAdapterTarget,
} from '@/lib/supabase/server';
import { LocalMemoryWorkspaceStore } from './local-memory-store';
import type { WorkspaceRepository } from './repository';
import { SupabaseWorkspaceStore } from './supabase-store';

export * from './types';
export type { WorkspaceRepository } from './repository';
export { LocalMemoryWorkspaceStore } from './local-memory-store';
export { SupabaseWorkspaceStore } from './supabase-store';

const globalForLocalWorkspace = globalThis as typeof globalThis & {
  __wsLocalWorkspaceStore?: LocalMemoryWorkspaceStore;
};

const sharedLocalMemoryStore =
  globalForLocalWorkspace.__wsLocalWorkspaceStore ??
  (globalForLocalWorkspace.__wsLocalWorkspaceStore = new LocalMemoryWorkspaceStore());
let injectedTestRepository: WorkspaceRepository | null = null;

export function isLocalMemoryPersistenceAuthorized(): boolean {
  const env = getServerEnv();
  if (env.NODE_ENV === 'production') {
    return false;
  }
  if (env.NODE_ENV === 'test') {
    return true;
  }
  return env.ALLOW_LOCAL_MEMORY_PERSISTENCE === true && !isSupabaseConfigured();
}

export function getSharedLocalMemoryWorkspaceStore(): LocalMemoryWorkspaceStore {
  if (!isLocalMemoryPersistenceAuthorized()) {
    throw new HttpRequestError(
      503,
      'PERSISTENCE_UNAVAILABLE',
      'In-memory persistence is not permitted outside authorized test or local development configurations.'
    );
  }
  return sharedLocalMemoryStore;
}

/**
 * Allows deterministic tests to swap in an isolated repository instance.
 * Blocked unconditionally in NODE_ENV=production.
 */
export function setTestWorkspaceRepository(repo: WorkspaceRepository | null): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Test repository injection is forbidden in production.');
  }
  injectedTestRepository = repo;
}

/**
 * Resolves the active server-side WorkspaceRepository.
 * In production, strictly requires Supabase and never falls back to memory.
 */
export async function getWorkspaceRepository(cookieTarget?: CookieAdapterTarget): Promise<WorkspaceRepository> {
  const env = getServerEnv();

  if (env.NODE_ENV !== 'production' && injectedTestRepository) {
    return injectedTestRepository;
  }

  if (isSupabaseConfigured()) {
    const userClient = await createSupabaseServerClient(cookieTarget);
    return new SupabaseWorkspaceStore(userClient);
  }

  if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
    return sharedLocalMemoryStore;
  }

  throw new HttpRequestError(
    503,
    'PERSISTENCE_UNAVAILABLE',
    'Persistent storage service is unavailable. Please configure Supabase before continuing.'
  );
}
