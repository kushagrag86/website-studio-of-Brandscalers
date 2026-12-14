export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const ASSET_CATEGORIES = [
  'logo',
  'photo',
  'hero',
  'gallery',
  'product',
  'service',
  'team',
  'background',
  'general',
] as const;

export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export type AssetProcessingStatus = 'pending' | 'processing' | 'ready' | 'failed';

export interface CustomerAssetRecord {
  id: string;
  ownerId: string;
  projectId: string | null;
  originalFilename: string;
  displayName: string;
  altText: string;
  storageBucket: string;
  storagePath: string;
  webStoragePath: string | null;
  thumbStoragePath: string | null;
  mimeType: AllowedImageMimeType;
  fileSizeBytes: number;
  webSizeBytes: number | null;
  thumbSizeBytes: number | null;
  totalStoredBytes: number;
  reservedBytes: number;
  width: number | null;
  height: number | null;
  assetCategory: AssetCategory;
  processingStatus: AssetProcessingStatus;
  contentHash: string | null;
  failureReason: string | null;
  quotaReleased: boolean;
  reservationExpiresAt: string;
  deletedAt: string | null;
  storageDeletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Customer-safe projection returned to browser clients (never leaks raw internal bucket/path internals).
 */
export interface PublicAssetSummary {
  id: string;
  projectId: string | null;
  originalFilename: string;
  displayName: string;
  altText: string;
  mimeType: AllowedImageMimeType;
  fileSizeBytes: number;
  totalStoredBytes: number;
  width: number | null;
  height: number | null;
  assetCategory: AssetCategory;
  processingStatus: AssetProcessingStatus;
  contentHash: string | null;
  failureReason: string | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  previewUrl?: string;
  thumbnailUrl?: string;
  previewExpiresAt?: string;
}

export interface CustomerStorageQuotaRecord {
  userId: string;
  quotaLimitBytes: number;
  usedBytes: number;
  reservedBytes: number;
  remainingBytes: number;
  updatedAt: string;
}

export interface ReserveAssetUploadInput {
  ownerId: string;
  projectId?: string | null;
  originalFilename: string;
  displayName?: string;
  mimeType: AllowedImageMimeType;
  fileSizeBytes: number;
  assetCategory?: AssetCategory;
  quotaLimitBytes?: number;
  maxFileBytes?: number;
}

export interface ReserveAssetUploadResult {
  asset: CustomerAssetRecord;
  quota: CustomerStorageQuotaRecord;
  signedUploadUrl: string;
  signedUploadToken: string;
}

export interface FinalizeAssetUploadResult {
  asset: CustomerAssetRecord;
  quota: CustomerStorageQuotaRecord;
  replayed: boolean;
  duplicateOfAssetId?: string;
}

export interface ListCustomerAssetsInput {
  ownerId: string;
  projectId?: string | null;
  scope?: 'all' | 'project' | 'unassigned';
  category?: AssetCategory | 'all';
  status?: AssetProcessingStatus | 'all';
  search?: string;
  sortBy?: 'newest' | 'oldest' | 'name_asc' | 'name_desc' | 'size_desc';
  page?: number;
  pageSize?: number;
  includeArchived?: boolean;
}

export interface ListCustomerAssetsResult {
  assets: PublicAssetSummary[];
  total: number;
  page: number;
  pageSize: number;
  quota: CustomerStorageQuotaRecord;
}

export interface UpdateAssetMetadataInput {
  ownerId: string;
  assetId: string;
  displayName?: string;
  altText?: string;
  assetCategory?: AssetCategory;
  projectId?: string | null;
}

export interface DeleteOrArchiveAssetResult {
  action: 'archived' | 'deleted';
  referenced: boolean;
  assetId: string;
  quota: CustomerStorageQuotaRecord;
}

const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isStrictAssetUuid(value: string): boolean {
  return STRICT_UUID_REGEX.test(value.trim());
}
