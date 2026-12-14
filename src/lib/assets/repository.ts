import type {
  CustomerAssetRecord,
  CustomerStorageQuotaRecord,
  DeleteOrArchiveAssetResult,
  FinalizeAssetUploadResult,
  ListCustomerAssetsInput,
  ListCustomerAssetsResult,
  ReserveAssetUploadInput,
  ReserveAssetUploadResult,
  UpdateAssetMetadataInput,
} from './types';

export interface VerifyAssetReferenceOptions {
  /** Previously saved asset IDs already bound to the target project/revision that may stay retained while archived (not purged). */
  allowedArchivedIds?: Iterable<string>;
}

/**
 * Persistence and storage abstraction for customer-owned uploaded assets,
 * separating PostgreSQL metadata/quotas from private object storage and offline test mocks.
 */
export interface AssetRepository {
  getQuota(userId: string): Promise<CustomerStorageQuotaRecord>;
  reserveUpload(input: ReserveAssetUploadInput): Promise<ReserveAssetUploadResult>;
  finalizeUpload(ownerId: string, assetId: string): Promise<FinalizeAssetUploadResult>;
  releaseUploadReservation(
    ownerId: string,
    assetId: string,
    reason?: string
  ): Promise<CustomerAssetRecord>;
  listAssets(input: ListCustomerAssetsInput): Promise<ListCustomerAssetsResult>;
  getAssetById(ownerId: string, assetId: string): Promise<CustomerAssetRecord | null>;
  getSignedPreviewUrl(
    ownerId: string,
    assetId: string,
    variant?: 'web' | 'thumb' | 'original'
  ): Promise<{ url: string; expiresAt: string; asset: CustomerAssetRecord }>;
  downloadAssetVariantBytes(
    ownerId: string,
    assetId: string,
    variant?: 'web' | 'thumb' | 'original'
  ): Promise<{ buffer: Buffer; mimeType: string; asset: CustomerAssetRecord }>;
  updateMetadata(input: UpdateAssetMetadataInput): Promise<CustomerAssetRecord>;
  deleteOrArchiveAsset(ownerId: string, assetId: string): Promise<DeleteOrArchiveAssetResult>;
  verifyAssetsOwnedAndReady(
    ownerId: string,
    assetIds: string[],
    options?: VerifyAssetReferenceOptions
  ): Promise<Map<string, CustomerAssetRecord>>;
}
