import crypto from 'crypto';
import { HttpRequestError } from '@/lib/http';
import { getSharedLocalMemoryWorkspaceStore } from '@/lib/persistence';
import type { AssetRepository, VerifyAssetReferenceOptions } from './repository';
import { toPublicAssetSummary } from './supabase-asset-store';
import {
  isStrictAssetUuid,
  type AllowedImageMimeType,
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
import {
  deriveDisplayName,
  getAssetServerLimits,
  normalizeOriginalFilename,
  validateAndProcessUploadedImage,
} from './validation';

function containsAssetIdInJson(val: unknown, targetId: string): boolean {
  if (!val || typeof val !== 'object') return false;
  if (Array.isArray(val)) {
    return val.some((item) => containsAssetIdInJson(item, targetId));
  }
  const obj = val as Record<string, unknown>;
  if (obj.assetId === targetId || obj.id === targetId || obj.logoAssetId === targetId) {
    return true;
  }
  return Object.values(obj).some((child) => containsAssetIdInJson(child, targetId));
}

export class LocalMemoryAssetStore implements AssetRepository {
  private readonly assets = new Map<string, CustomerAssetRecord>();
  private readonly quotas = new Map<string, { quotaLimitBytes: number; usedBytes: number; reservedBytes: number; updatedAt: string }>();
  private readonly objects = new Map<string, { buffer: Buffer; mimeType: string }>();
  private readonly signedUploadTokens = new Map<string, { ownerId: string; assetId: string; path: string; expiresAtMs: number; consumed: boolean }>();

  clear(): void {
    this.assets.clear();
    this.quotas.clear();
    this.objects.clear();
    this.signedUploadTokens.clear();
  }

  /**
   * Simulates browser direct PUT to Supabase Storage signedUploadUrl in offline integration tests.
   */
  putSignedUploadObjectForTest(token: string, buffer: Buffer, mimeType = 'application/octet-stream'): void {
    const auth = this.signedUploadTokens.get(token);
    if (!auth) {
      throw new HttpRequestError(403, 'INVALID_UPLOAD_TOKEN', 'Signed upload authorization is invalid.');
    }
    if (auth.expiresAtMs <= Date.now()) {
      throw new HttpRequestError(410, 'UPLOAD_AUTHORIZATION_EXPIRED', 'Signed upload authorization expired.');
    }
    if (auth.consumed) {
      throw new HttpRequestError(409, 'UPLOAD_OBJECT_EXISTS', 'Object already uploaded for this signed authorization.');
    }
    auth.consumed = true;
    this.objects.set(auth.path, { buffer: Buffer.from(buffer), mimeType });
  }

  expireReservationForTest(assetId: string): void {
    const asset = this.assets.get(assetId);
    if (asset) {
      asset.reservationExpiresAt = new Date(Date.now() - 1000).toISOString();
      this.assets.set(assetId, asset);
    }
  }

  hasStorageObjectForTest(path: string): boolean {
    return this.objects.has(path);
  }

  private reconcileExpired(userId: string): void {
    const quota = this.quotas.get(userId);
    if (!quota) return;
    const nowMs = Date.now();
    let released = 0;

    for (const asset of this.assets.values()) {
      if (
        asset.ownerId === userId &&
        !asset.quotaReleased &&
        (asset.processingStatus === 'pending' || asset.processingStatus === 'processing') &&
        new Date(asset.reservationExpiresAt).getTime() <= nowMs
      ) {
        released += asset.reservedBytes;
        asset.processingStatus = 'failed';
        asset.failureReason = asset.failureReason || 'Upload authorization expired before finalization.';
        asset.reservedBytes = 0;
        asset.quotaReleased = true;
        asset.updatedAt = new Date().toISOString();
      }
    }

    if (released > 0) {
      quota.reservedBytes = Math.max(0, quota.reservedBytes - released);
      quota.updatedAt = new Date().toISOString();
    }
  }

  async getQuota(userId: string): Promise<CustomerStorageQuotaRecord> {
    this.reconcileExpired(userId);
    const defaultLimit = getAssetServerLimits().customerQuotaBytes;
    const row = this.quotas.get(userId);
    if (!row) {
      return {
        userId,
        quotaLimitBytes: defaultLimit,
        usedBytes: 0,
        reservedBytes: 0,
        remainingBytes: defaultLimit,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      userId,
      quotaLimitBytes: row.quotaLimitBytes,
      usedBytes: row.usedBytes,
      reservedBytes: row.reservedBytes,
      remainingBytes: Math.max(0, row.quotaLimitBytes - row.usedBytes - row.reservedBytes),
      updatedAt: row.updatedAt,
    };
  }

  async reserveUpload(input: ReserveAssetUploadInput): Promise<ReserveAssetUploadResult> {
    const limits = getAssetServerLimits();
    const maxFileBytes = input.maxFileBytes ?? limits.maxFileBytes;
    const quotaLimitBytes = input.quotaLimitBytes ?? limits.customerQuotaBytes;

    if (!Number.isFinite(input.fileSizeBytes) || input.fileSizeBytes <= 0 || input.fileSizeBytes > maxFileBytes) {
      throw new HttpRequestError(
        413,
        'ASSET_FILE_TOO_LARGE',
        `Image size must be between 1 byte and ${Math.round(maxFileBytes / (1024 * 1024))} MB.`
      );
    }

    if (input.projectId) {
      const workspaceRepo = getSharedLocalMemoryWorkspaceStore();
      const detail = await workspaceRepo.getProjectDetail(input.ownerId, input.projectId);
      if (!detail) {
        throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Target project was not found.');
      }
    }

    if (!this.quotas.has(input.ownerId)) {
      this.quotas.set(input.ownerId, {
        quotaLimitBytes,
        usedBytes: 0,
        reservedBytes: 0,
        updatedAt: new Date().toISOString(),
      });
    }

    this.reconcileExpired(input.ownerId);
    const quota = this.quotas.get(input.ownerId)!;
    quota.quotaLimitBytes = quotaLimitBytes;

    if (quota.usedBytes + quota.reservedBytes + input.fileSizeBytes > quota.quotaLimitBytes) {
      throw new HttpRequestError(
        409,
        'STORAGE_QUOTA_EXCEEDED',
        'Your 100 MB customer storage quota is full. Delete unused images before uploading new ones.'
      );
    }

    quota.reservedBytes += input.fileSizeBytes;
    quota.updatedAt = new Date().toISOString();

    const assetId = crypto.randomUUID();
    const now = new Date().toISOString();
    const safeFilename = normalizeOriginalFilename(input.originalFilename);
    const displayName = input.displayName?.trim().slice(0, 120) || deriveDisplayName(safeFilename);
    const storagePath = `${input.ownerId}/${assetId}/original`;

    const record: CustomerAssetRecord = {
      id: assetId,
      ownerId: input.ownerId,
      projectId: input.projectId ?? null,
      originalFilename: safeFilename,
      displayName,
      altText: '',
      storageBucket: 'customer-assets',
      storagePath,
      webStoragePath: null,
      thumbStoragePath: null,
      mimeType: input.mimeType,
      fileSizeBytes: input.fileSizeBytes,
      webSizeBytes: null,
      thumbSizeBytes: null,
      totalStoredBytes: 0,
      reservedBytes: input.fileSizeBytes,
      width: null,
      height: null,
      assetCategory: input.assetCategory ?? 'photo',
      processingStatus: 'pending',
      contentHash: null,
      failureReason: null,
      quotaReleased: false,
      reservationExpiresAt: new Date(Date.now() + 900_000).toISOString(),
      deletedAt: null,
      storageDeletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    this.assets.set(assetId, structuredClone(record));

    const token = crypto.randomBytes(24).toString('hex');
    this.signedUploadTokens.set(token, {
      ownerId: input.ownerId,
      assetId,
      path: storagePath,
      expiresAtMs: Date.now() + 900_000,
      consumed: false,
    });

    return {
      asset: structuredClone(record),
      quota: await this.getQuota(input.ownerId),
      signedUploadUrl: `http://127.0.0.1:54321/storage/v1/object/upload/sign/customer-assets/${storagePath}?token=${token}`,
      signedUploadToken: token,
    };
  }

  async finalizeUpload(ownerId: string, assetId: string): Promise<FinalizeAssetUploadResult> {
    const asset = this.assets.get(assetId);
    if (!asset || asset.ownerId !== ownerId || asset.deletedAt !== null) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    if (asset.processingStatus === 'ready') {
      return {
        asset: structuredClone(asset),
        quota: await this.getQuota(ownerId),
        replayed: true,
      };
    }

    if (asset.processingStatus === 'failed') {
      throw new HttpRequestError(
        409,
        'ASSET_UPLOAD_FAILED',
        asset.failureReason || 'This upload already failed validation and cannot be finalized.'
      );
    }

    if (new Date(asset.reservationExpiresAt).getTime() <= Date.now()) {
      await this.releaseUploadReservation(ownerId, assetId, 'Upload authorization expired before finalization.');
      throw new HttpRequestError(
        410,
        'UPLOAD_AUTHORIZATION_EXPIRED',
        'Upload authorization expired. Please upload the image again.'
      );
    }

    const stored = this.objects.get(asset.storagePath);
    if (!stored) {
      await this.releaseUploadReservation(ownerId, assetId, 'Uploaded file was not found in storage.');
      throw new HttpRequestError(
        400,
        'UPLOAD_BINARY_MISSING',
        'Uploaded file was not received by storage before finalization.'
      );
    }

    let processed;
    try {
      processed = await validateAndProcessUploadedImage({
        buffer: stored.buffer,
        expectedMimeType: asset.mimeType,
      });
    } catch (err: unknown) {
      const reason = err instanceof HttpRequestError ? err.safeMessage : 'Invalid or corrupt image payload.';
      this.objects.delete(asset.storagePath);
      await this.releaseUploadReservation(ownerId, assetId, reason);
      throw err instanceof HttpRequestError
        ? err
        : new HttpRequestError(400, 'IMAGE_VALIDATION_FAILED', reason);
    }

    const dup = Array.from(this.assets.values()).find(
      (a) =>
        a.ownerId === ownerId &&
        a.id !== asset.id &&
        a.deletedAt === null &&
        a.processingStatus === 'ready' &&
        a.contentHash === processed.contentHash
    );

    const quota = this.quotas.get(ownerId)!;
    const totalStored = processed.actualFileBytes + processed.webSizeBytes + processed.thumbSizeBytes;
    const remainingReserved = Math.max(0, quota.reservedBytes - asset.reservedBytes);

    if (quota.usedBytes + remainingReserved + totalStored > quota.quotaLimitBytes) {
      this.objects.delete(asset.storagePath);
      await this.releaseUploadReservation(
        ownerId,
        assetId,
        'Processed image variants exceed remaining customer storage quota.'
      );
      throw new HttpRequestError(
        409,
        'STORAGE_QUOTA_EXCEEDED',
        'Processed image exceeds remaining customer storage quota.'
      );
    }

    const webPath = `${ownerId}/${asset.id}/web.webp`;
    const thumbPath = `${ownerId}/${asset.id}/thumb.webp`;
    this.objects.set(webPath, { buffer: processed.webBuffer, mimeType: 'image/webp' });
    this.objects.set(thumbPath, { buffer: processed.thumbBuffer, mimeType: 'image/webp' });

    quota.reservedBytes = remainingReserved;
    quota.usedBytes += totalStored;
    quota.updatedAt = new Date().toISOString();

    asset.mimeType = processed.verifiedMimeType as AllowedImageMimeType;
    asset.fileSizeBytes = processed.actualFileBytes;
    asset.webStoragePath = webPath;
    asset.webSizeBytes = processed.webSizeBytes;
    asset.thumbStoragePath = thumbPath;
    asset.thumbSizeBytes = processed.thumbSizeBytes;
    asset.totalStoredBytes = totalStored;
    asset.reservedBytes = 0;
    asset.quotaReleased = true;
    asset.width = processed.width;
    asset.height = processed.height;
    asset.contentHash = processed.contentHash;
    asset.processingStatus = 'ready';
    asset.failureReason = null;
    asset.updatedAt = new Date().toISOString();

    return {
      asset: structuredClone(asset),
      quota: await this.getQuota(ownerId),
      replayed: false,
      ...(dup ? { duplicateOfAssetId: dup.id } : {}),
    };
  }

  async releaseUploadReservation(
    ownerId: string,
    assetId: string,
    reason = 'Upload aborted or cancelled by user.'
  ): Promise<CustomerAssetRecord> {
    const asset = this.assets.get(assetId);
    if (!asset || asset.ownerId !== ownerId) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    if (asset.processingStatus === 'ready' || asset.quotaReleased) {
      return structuredClone(asset);
    }

    this.objects.delete(asset.storagePath);
    const quota = this.quotas.get(ownerId);
    if (quota && asset.reservedBytes > 0) {
      quota.reservedBytes = Math.max(0, quota.reservedBytes - asset.reservedBytes);
      quota.updatedAt = new Date().toISOString();
    }

    asset.processingStatus = 'failed';
    asset.failureReason = reason.slice(0, 300);
    asset.reservedBytes = 0;
    asset.quotaReleased = true;
    asset.updatedAt = new Date().toISOString();

    return structuredClone(asset);
  }

  async listAssets(input: ListCustomerAssetsInput): Promise<ListCustomerAssetsResult> {
    const page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(60, Math.max(1, input.pageSize ?? 24));
    const quota = await this.getQuota(input.ownerId);

    let items = Array.from(this.assets.values()).filter((a) => a.ownerId === input.ownerId);
    if (!input.includeArchived) {
      items = items.filter((a) => a.deletedAt === null);
    }
    if (input.status && input.status !== 'all') {
      items = items.filter((a) => a.processingStatus === input.status);
    } else {
      items = items.filter((a) => a.processingStatus !== 'failed');
    }
    if (input.category && input.category !== 'all') {
      items = items.filter((a) => a.assetCategory === input.category);
    }
    if (input.scope === 'project' && input.projectId) {
      items = items.filter((a) => a.projectId === input.projectId);
    } else if (input.scope === 'unassigned') {
      items = items.filter((a) => a.projectId === null);
    }
    if (input.search?.trim()) {
      const q = input.search.trim().toLowerCase();
      items = items.filter(
        (a) =>
          a.displayName.toLowerCase().includes(q) ||
          a.originalFilename.toLowerCase().includes(q)
      );
    }

    items.sort((a, b) => {
      switch (input.sortBy) {
        case 'oldest':
          return a.createdAt.localeCompare(b.createdAt);
        case 'name_asc':
          return a.displayName.localeCompare(b.displayName);
        case 'name_desc':
          return b.displayName.localeCompare(a.displayName);
        case 'size_desc':
          return b.fileSizeBytes - a.fileSizeBytes;
        case 'newest':
        default:
          return b.createdAt.localeCompare(a.createdAt);
      }
    });

    const total = items.length;
    const paged = items.slice((page - 1) * pageSize, page * pageSize);
    const ttlSeconds = getAssetServerLimits().signedUrlTtlSeconds;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

    return {
      assets: paged.map((rec) =>
        toPublicAssetSummary(
          rec,
          rec.processingStatus === 'ready'
            ? {
                thumbnailUrl: `/api/assets/${rec.id}/content?variant=thumb`,
                previewUrl: `/api/assets/${rec.id}/content?variant=thumb`,
                previewExpiresAt: expiresAt,
              }
            : undefined
        )
      ),
      total,
      page,
      pageSize,
      quota,
    };
  }

  async getAssetById(ownerId: string, assetId: string): Promise<CustomerAssetRecord | null> {
    const asset = this.assets.get(assetId);
    if (!asset || asset.ownerId !== ownerId) return null;
    return structuredClone(asset);
  }

  async getSignedPreviewUrl(
    ownerId: string,
    assetId: string,
    variant: 'web' | 'thumb' | 'original' = 'web'
  ): Promise<{ url: string; expiresAt: string; asset: CustomerAssetRecord }> {
    const asset = this.assets.get(assetId);
    if (!asset || asset.ownerId !== ownerId || asset.deletedAt !== null) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }
    if (asset.processingStatus !== 'ready') {
      throw new HttpRequestError(409, 'ASSET_NOT_READY', 'Asset is not ready for preview yet.');
    }

    const ttlSeconds = getAssetServerLimits().signedUrlTtlSeconds;
    return {
      url: `/api/assets/${asset.id}/content?variant=${variant}&sig=${crypto.randomBytes(8).toString('hex')}`,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
      asset: structuredClone(asset),
    };
  }

  async downloadAssetVariantBytes(
    ownerId: string,
    assetId: string,
    variant: 'web' | 'thumb' | 'original' = 'web'
  ): Promise<{ buffer: Buffer; mimeType: string; asset: CustomerAssetRecord }> {
    const asset = this.assets.get(assetId);
    if (!asset || asset.ownerId !== ownerId || asset.storageDeletedAt !== null) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }
    if (asset.processingStatus !== 'ready') {
      throw new HttpRequestError(409, 'ASSET_NOT_READY', 'Asset is not ready yet.');
    }

    const targetPath =
      variant === 'thumb'
        ? asset.thumbStoragePath || asset.webStoragePath || asset.storagePath
        : variant === 'original'
        ? asset.storagePath
        : asset.webStoragePath || asset.storagePath;

    const stored = this.objects.get(targetPath);
    if (!stored) {
      throw new HttpRequestError(404, 'ASSET_BINARY_UNAVAILABLE', 'Asset image binary could not be retrieved.');
    }

    return {
      buffer: Buffer.from(stored.buffer),
      mimeType: stored.mimeType,
      asset: structuredClone(asset),
    };
  }

  async updateMetadata(input: UpdateAssetMetadataInput): Promise<CustomerAssetRecord> {
    const asset = this.assets.get(input.assetId);
    if (!asset || asset.ownerId !== input.ownerId || asset.deletedAt !== null) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    if (input.projectId !== undefined && input.projectId !== null) {
      const workspaceRepo = getSharedLocalMemoryWorkspaceStore();
      const detail = await workspaceRepo.getProjectDetail(input.ownerId, input.projectId);
      if (!detail) {
        throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Target project not found.');
      }
      asset.projectId = input.projectId;
    } else if (input.projectId === null) {
      asset.projectId = null;
    }

    if (input.displayName !== undefined) {
      const trimmed = input.displayName.trim();
      if (!trimmed || trimmed.length > 120) {
        throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Display name must be between 1 and 120 characters.');
      }
      asset.displayName = trimmed;
    }
    if (input.altText !== undefined) {
      if (input.altText.trim().length > 300) {
        throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Alt text cannot exceed 300 characters.');
      }
      asset.altText = input.altText.trim();
    }
    if (input.assetCategory !== undefined) {
      asset.assetCategory = input.assetCategory;
    }
    asset.updatedAt = new Date().toISOString();
    return structuredClone(asset);
  }

  async deleteOrArchiveAsset(ownerId: string, assetId: string): Promise<DeleteOrArchiveAssetResult> {
    const asset = this.assets.get(assetId);
    if (!asset || asset.ownerId !== ownerId) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    if (
      (asset.processingStatus === 'pending' || asset.processingStatus === 'processing') &&
      !asset.quotaReleased
    ) {
      await this.releaseUploadReservation(ownerId, assetId, 'Deleted while upload pending.');
    }

    // Check active & historical revisions + project profiles in LocalMemoryWorkspaceStore
    const workspaceRepo = getSharedLocalMemoryWorkspaceStore();
    const userProjects = await workspaceRepo.listProjects(ownerId);
    let referenced = false;

    for (const proj of userProjects) {
      if (proj.businessProfile && containsAssetIdInJson(proj.businessProfile, assetId)) {
        referenced = true;
        break;
      }
      const detail = await workspaceRepo.getProjectDetail(ownerId, proj.id);
      if (detail) {
        for (const rev of detail.revisions) {
          if (containsAssetIdInJson(rev.document, assetId)) {
            referenced = true;
            break;
          }
        }
      }
      if (referenced) break;
    }

    const now = new Date().toISOString();
    if (referenced) {
      asset.deletedAt = asset.deletedAt || now;
      asset.updatedAt = now;
      return {
        action: 'archived',
        referenced: true,
        assetId,
        quota: await this.getQuota(ownerId),
      };
    }

    this.objects.delete(asset.storagePath);
    if (asset.webStoragePath) this.objects.delete(asset.webStoragePath);
    if (asset.thumbStoragePath) this.objects.delete(asset.thumbStoragePath);

    if (asset.storageDeletedAt === null && asset.totalStoredBytes > 0) {
      const quota = this.quotas.get(ownerId);
      if (quota) {
        quota.usedBytes = Math.max(0, quota.usedBytes - asset.totalStoredBytes);
        quota.updatedAt = now;
      }
    }

    asset.deletedAt = asset.deletedAt || now;
    asset.storageDeletedAt = asset.storageDeletedAt || now;
    asset.updatedAt = now;

    return {
      action: 'deleted',
      referenced: false,
      assetId,
      quota: await this.getQuota(ownerId),
    };
  }

  async verifyAssetsOwnedAndReady(
    ownerId: string,
    assetIds: string[],
    options?: VerifyAssetReferenceOptions
  ): Promise<Map<string, CustomerAssetRecord>> {
    const uniqueIds = Array.from(new Set(assetIds.map((id) => id.trim()).filter(Boolean)));
    const allowedArchivedSet = new Set(
      Array.from(options?.allowedArchivedIds ?? []).map((id) => id.trim())
    );
    const map = new Map<string, CustomerAssetRecord>();
    for (const id of uniqueIds) {
      if (!isStrictAssetUuid(id)) {
        throw new HttpRequestError(
          400,
          'INVALID_ASSET_REFERENCE',
          `Referenced asset "${id}" is not a valid asset identifier.`
        );
      }
      const asset = this.assets.get(id);
      if (!asset || asset.ownerId !== ownerId) {
        throw new HttpRequestError(
          400,
          'INVALID_ASSET_REFERENCE',
          `Referenced asset "${id}" does not exist or is not accessible.`
        );
      }
      if (asset.storageDeletedAt !== null) {
        throw new HttpRequestError(
          400,
          'INVALID_ASSET_REFERENCE',
          `Referenced asset "${id}" has been permanently deleted.`
        );
      }
      if (asset.deletedAt !== null && !allowedArchivedSet.has(asset.id)) {
        throw new HttpRequestError(
          400,
          'INVALID_ASSET_REFERENCE',
          `Referenced asset "${id}" has been deleted or archived.`
        );
      }
      if (asset.processingStatus !== 'ready') {
        throw new HttpRequestError(
          400,
          'INVALID_ASSET_REFERENCE',
          `Referenced asset "${id}" is not ready for use.`
        );
      }
      map.set(id, structuredClone(asset));
    }
    return map;
  }
}
