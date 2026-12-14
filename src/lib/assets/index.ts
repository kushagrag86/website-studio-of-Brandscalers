import { getServerEnv } from '@/lib/env';
import { HttpRequestError } from '@/lib/http';
import { isLocalMemoryPersistenceAuthorized } from '@/lib/persistence';
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
  type CookieAdapterTarget,
} from '@/lib/supabase/server';
import { LocalMemoryAssetStore } from './local-memory-asset-store';
import type { AssetRepository } from './repository';
import { SupabaseAssetStore } from './supabase-asset-store';

export * from './types';
export type { AssetRepository } from './repository';
export { LocalMemoryAssetStore } from './local-memory-asset-store';
export { SupabaseAssetStore, toPublicAssetSummary } from './supabase-asset-store';

const globalForLocalAssets = globalThis as typeof globalThis & {
  __wsLocalAssetStore?: LocalMemoryAssetStore;
};

const sharedLocalMemoryAssetStore =
  globalForLocalAssets.__wsLocalAssetStore ??
  (globalForLocalAssets.__wsLocalAssetStore = new LocalMemoryAssetStore());

let injectedTestAssetRepository: AssetRepository | null = null;

export function getSharedLocalMemoryAssetStore(): LocalMemoryAssetStore {
  if (!isLocalMemoryPersistenceAuthorized()) {
    throw new HttpRequestError(
      503,
      'ASSET_STORAGE_UNAVAILABLE',
      'In-memory asset storage is not permitted outside authorized test or local configurations.'
    );
  }
  return sharedLocalMemoryAssetStore;
}

export function setTestAssetRepository(repo: AssetRepository | null): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Test asset repository injection is forbidden in production.');
  }
  injectedTestAssetRepository = repo;
}

export async function getAssetRepository(cookieTarget?: CookieAdapterTarget): Promise<AssetRepository> {
  const env = getServerEnv();

  if (env.NODE_ENV !== 'production' && injectedTestAssetRepository) {
    return injectedTestAssetRepository;
  }

  if (isSupabaseConfigured()) {
    const userClient = await createSupabaseServerClient(cookieTarget);
    return new SupabaseAssetStore(userClient);
  }

  if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
    return sharedLocalMemoryAssetStore;
  }

  throw new HttpRequestError(
    503,
    'ASSET_STORAGE_UNAVAILABLE',
    'Asset storage service is unavailable. Please configure Supabase before continuing.'
  );
}
