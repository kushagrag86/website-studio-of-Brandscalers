import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpRequestError } from '@/lib/http';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import type { AssetRepository, VerifyAssetReferenceOptions } from './repository';
import {
  isStrictAssetUuid,
  type AllowedImageMimeType,
  type AssetCategory,
  type CustomerAssetRecord,
  type CustomerStorageQuotaRecord,
  type DeleteOrArchiveAssetResult,
  type FinalizeAssetUploadResult,
  type ListCustomerAssetsInput,
  type ListCustomerAssetsResult,
  type PublicAssetSummary,
  type ReserveAssetUploadInput,
  type ReserveAssetUploadResult,
  type UpdateAssetMetadataInput,
} from './types';
import {
  deriveDisplayName,
  getAssetServerLimits,
  normalizeOriginalFilename,
  validateAndProcessUploadedImage,
} from './validation';

function mapAssetRow(row: Record<string, unknown>): CustomerAssetRecord {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    projectId: row.project_id ? String(row.project_id) : null,
    originalFilename: String(row.original_filename),
    displayName: String(row.display_name),
    altText: String(row.alt_text ?? ''),
    storageBucket: String(row.storage_bucket ?? 'customer-assets'),
    storagePath: String(row.storage_path),
    webStoragePath: row.web_storage_path ? String(row.web_storage_path) : null,
    thumbStoragePath: row.thumb_storage_path ? String(row.thumb_storage_path) : null,
    mimeType: String(row.mime_type) as AllowedImageMimeType,
    fileSizeBytes: Number(row.file_size_bytes),
    webSizeBytes: row.web_size_bytes !== null && row.web_size_bytes !== undefined ? Number(row.web_size_bytes) : null,
    thumbSizeBytes: row.thumb_size_bytes !== null && row.thumb_size_bytes !== undefined ? Number(row.thumb_size_bytes) : null,
    totalStoredBytes: Number(row.total_stored_bytes ?? 0),
    reservedBytes: Number(row.reserved_bytes ?? 0),
    width: row.width !== null && row.width !== undefined ? Number(row.width) : null,
    height: row.height !== null && row.height !== undefined ? Number(row.height) : null,
    assetCategory: String(row.asset_category ?? 'photo') as AssetCategory,
    processingStatus: String(row.processing_status) as CustomerAssetRecord['processingStatus'],
    contentHash: row.content_hash ? String(row.content_hash) : null,
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    quotaReleased: Boolean(row.quota_released),
    reservationExpiresAt: String(row.reservation_expires_at),
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    storageDeletedAt: row.storage_deleted_at ? String(row.storage_deleted_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function toPublicAssetSummary(
  asset: CustomerAssetRecord,
  signedPreviews?: { previewUrl?: string; thumbnailUrl?: string; previewExpiresAt?: string }
): PublicAssetSummary {
  return {
    id: asset.id,
    projectId: asset.projectId,
    originalFilename: asset.originalFilename,
    displayName: asset.displayName,
    altText: asset.altText,
    mimeType: asset.mimeType,
    fileSizeBytes: asset.fileSizeBytes,
    totalStoredBytes: asset.totalStoredBytes,
    width: asset.width,
    height: asset.height,
    assetCategory: asset.assetCategory,
    processingStatus: asset.processingStatus,
    contentHash: asset.contentHash,
    failureReason: asset.failureReason,
    isArchived: asset.deletedAt !== null,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
    ...(signedPreviews?.previewUrl ? { previewUrl: signedPreviews.previewUrl } : {}),
    ...(signedPreviews?.thumbnailUrl ? { thumbnailUrl: signedPreviews.thumbnailUrl } : {}),
    ...(signedPreviews?.previewExpiresAt ? { previewExpiresAt: signedPreviews.previewExpiresAt } : {}),
  };
}

function mapQuotaRow(
  row: Record<string, unknown> | null,
  userId: string,
  defaultLimitBytes: number
): CustomerStorageQuotaRecord {
  if (!row) {
    return {
      userId,
      quotaLimitBytes: defaultLimitBytes,
      usedBytes: 0,
      reservedBytes: 0,
      remainingBytes: defaultLimitBytes,
      updatedAt: new Date().toISOString(),
    };
  }
  const quotaLimitBytes = Number(row.quota_limit_bytes);
  const usedBytes = Number(row.used_bytes);
  const reservedBytes = Number(row.reserved_bytes);
  return {
    userId: String(row.user_id),
    quotaLimitBytes,
    usedBytes,
    reservedBytes,
    remainingBytes: Math.max(0, quotaLimitBytes - usedBytes - reservedBytes),
    updatedAt: String(row.updated_at),
  };
}

export class SupabaseAssetStore implements AssetRepository {
  constructor(
    private readonly userClient: SupabaseClient,
    private readonly adminClientFactory: () => SupabaseClient = createSupabaseAdminClient
  ) {}

  async getQuota(userId: string): Promise<CustomerStorageQuotaRecord> {
    const limits = getAssetServerLimits();
    const admin = this.adminClientFactory();
    await admin.rpc('reconcile_expired_asset_reservations', { p_user_id: userId });

    const { data, error } = await this.userClient
      .from('customer_storage_quotas')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      throw new HttpRequestError(503, 'ASSET_STORAGE_UNAVAILABLE', 'Unable to query customer storage quota.');
    }

    return mapQuotaRow((data as Record<string, unknown> | null) ?? null, userId, limits.customerQuotaBytes);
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

    const admin = this.adminClientFactory();
    const assetId = crypto.randomUUID();
    const safeFilename = normalizeOriginalFilename(input.originalFilename);
    const displayName = input.displayName?.trim().slice(0, 120) || deriveDisplayName(safeFilename);
    const assetCategory: AssetCategory = input.assetCategory ?? 'photo';

    const { data, error } = await admin.rpc('reserve_customer_asset_upload', {
      p_owner_id: input.ownerId,
      p_asset_id: assetId,
      p_project_id: input.projectId ?? null,
      p_original_filename: safeFilename,
      p_display_name: displayName,
      p_mime_type: input.mimeType,
      p_file_size_bytes: input.fileSizeBytes,
      p_asset_category: assetCategory,
      p_quota_limit_bytes: quotaLimitBytes,
      p_max_file_bytes: maxFileBytes,
      p_reserve_ttl_seconds: 900,
    });

    if (error || !data) {
      if (error?.code === 'P0001' || error?.message?.includes('QUOTA_EXCEEDED')) {
        throw new HttpRequestError(
          409,
          'STORAGE_QUOTA_EXCEEDED',
          'Your 100 MB customer storage quota is full. Delete unused images before uploading new ones.'
        );
      }
      if (error?.code === 'P0002' || error?.code === '42501') {
        throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Target project was not found.');
      }
      if (error?.code === '22023') {
        throw new HttpRequestError(400, 'INVALID_UPLOAD_REQUEST', error.message || 'Invalid asset upload parameters.');
      }
      throw new HttpRequestError(503, 'ASSET_STORAGE_UNAVAILABLE', 'Unable to reserve storage quota for upload.');
    }

    const asset = mapAssetRow(data as Record<string, unknown>);

    // Create user-RLS-checked signed upload URL restricted strictly to `{owner_id}/{asset_id}/original`
    const { data: signedData, error: signErr } = await this.userClient.storage
      .from(asset.storageBucket)
      .createSignedUploadUrl(asset.storagePath, { upsert: false });

    if (signErr || !signedData?.signedUrl || !signedData?.token) {
      await admin.rpc('release_customer_asset_reservation', {
        p_owner_id: input.ownerId,
        p_asset_id: asset.id,
        p_reason: 'Failed to create signed storage upload authorization.',
      });
      throw new HttpRequestError(
        503,
        'SIGNED_UPLOAD_UNAVAILABLE',
        'Unable to authorize direct storage upload.'
      );
    }

    const quota = await this.getQuota(input.ownerId);
    return {
      asset,
      quota,
      signedUploadUrl: signedData.signedUrl,
      signedUploadToken: signedData.token,
    };
  }

  async finalizeUpload(ownerId: string, assetId: string): Promise<FinalizeAssetUploadResult> {
    const asset = await this.getAssetById(ownerId, assetId);
    if (!asset || asset.deletedAt !== null) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    if (asset.processingStatus === 'ready') {
      const quota = await this.getQuota(ownerId);
      return { asset, quota, replayed: true };
    }

    const admin = this.adminClientFactory();

    if (asset.processingStatus === 'failed') {
      throw new HttpRequestError(
        409,
        'ASSET_UPLOAD_FAILED',
        asset.failureReason || 'This upload already failed validation and cannot be finalized.'
      );
    }

    if (new Date(asset.reservationExpiresAt).getTime() <= Date.now()) {
      await admin.rpc('release_customer_asset_reservation', {
        p_owner_id: ownerId,
        p_asset_id: asset.id,
        p_reason: 'Upload authorization expired before finalization.',
      });
      throw new HttpRequestError(
        410,
        'UPLOAD_AUTHORIZATION_EXPIRED',
        'Upload authorization expired. Please upload the image again.'
      );
    }

    // Download actual binary from private bucket and validate independently
    const { data: blob, error: dlErr } = await admin.storage
      .from(asset.storageBucket)
      .download(asset.storagePath);

    if (dlErr || !blob) {
      await admin.rpc('release_customer_asset_reservation', {
        p_owner_id: ownerId,
        p_asset_id: asset.id,
        p_reason: 'Uploaded file was not found in storage.',
      });
      throw new HttpRequestError(
        400,
        'UPLOAD_BINARY_MISSING',
        'Uploaded file was not received by storage before finalization.'
      );
    }

    const arrayBuf = await blob.arrayBuffer();
    const rawBuffer = Buffer.from(arrayBuf);

    let processed;
    try {
      processed = await validateAndProcessUploadedImage({
        buffer: rawBuffer,
        expectedMimeType: asset.mimeType,
      });
    } catch (err: unknown) {
      const reason = err instanceof HttpRequestError ? err.safeMessage : 'Invalid or corrupt image payload.';
      await admin.storage.from(asset.storageBucket).remove([asset.storagePath]);
      await admin.rpc('release_customer_asset_reservation', {
        p_owner_id: ownerId,
        p_asset_id: asset.id,
        p_reason: reason,
      });
      throw err instanceof HttpRequestError
        ? err
        : new HttpRequestError(400, 'IMAGE_VALIDATION_FAILED', reason);
    }

    // Check existing ready duplicate by content hash for caller visibility (keeps independent asset identity)
    const { data: dupRow } = await this.userClient
      .from('customer_assets')
      .select('id')
      .eq('owner_id', ownerId)
      .eq('content_hash', processed.contentHash)
      .eq('processing_status', 'ready')
      .is('deleted_at', null)
      .neq('id', asset.id)
      .limit(1)
      .maybeSingle();

    const webPath = `${ownerId}/${asset.id}/web.webp`;
    const thumbPath = `${ownerId}/${asset.id}/thumb.webp`;

    const [webUp, thumbUp] = await Promise.all([
      admin.storage.from(asset.storageBucket).upload(webPath, processed.webBuffer, {
        contentType: 'image/webp',
        cacheControl: '3600',
        upsert: true,
      }),
      admin.storage.from(asset.storageBucket).upload(thumbPath, processed.thumbBuffer, {
        contentType: 'image/webp',
        cacheControl: '3600',
        upsert: true,
      }),
    ]);

    if (webUp.error || thumbUp.error) {
      const latest = await this.getAssetById(ownerId, assetId);
      if (latest?.processingStatus === 'ready') {
        const quota = await this.getQuota(ownerId);
        return { asset: latest, quota, replayed: true };
      }
      await admin.storage.from(asset.storageBucket).remove([asset.storagePath, webPath, thumbPath]);
      await admin.rpc('release_customer_asset_reservation', {
        p_owner_id: ownerId,
        p_asset_id: asset.id,
        p_reason: 'Failed storing processed image variants.',
      });
      throw new HttpRequestError(503, 'ASSET_PROCESSING_FAILED', 'Unable to store optimized image variants.');
    }

    const { data: finChecked, error: finErr } = await admin.rpc('finalize_customer_asset_checked', {
      p_owner_id: ownerId,
      p_asset_id: asset.id,
      p_mime_type: processed.verifiedMimeType,
      p_actual_file_bytes: processed.actualFileBytes,
      p_web_storage_path: webPath,
      p_web_size_bytes: processed.webSizeBytes,
      p_thumb_storage_path: thumbPath,
      p_thumb_size_bytes: processed.thumbSizeBytes,
      p_width: processed.width,
      p_height: processed.height,
      p_content_hash: processed.contentHash,
    });

    if (finErr || !finChecked || (Array.isArray(finChecked) && finChecked.length === 0)) {
      const latest = await this.getAssetById(ownerId, assetId);
      if (latest?.processingStatus === 'ready') {
        const quota = await this.getQuota(ownerId);
        return { asset: latest, quota, replayed: true };
      }

      await admin.storage.from(asset.storageBucket).remove([asset.storagePath, webPath, thumbPath]);
      const isQuotaExceeded =
        finErr?.code === 'P0001' || Boolean(finErr?.message?.includes('QUOTA_EXCEEDED'));

      await admin.rpc('release_customer_asset_reservation', {
        p_owner_id: ownerId,
        p_asset_id: asset.id,
        p_reason: isQuotaExceeded
          ? 'Processed image variants exceed remaining customer storage quota.'
          : 'Unable to finalize uploaded asset.',
      });

      if (isQuotaExceeded) {
        throw new HttpRequestError(
          409,
          'STORAGE_QUOTA_EXCEEDED',
          'Processed image exceeds remaining customer storage quota.'
        );
      }
      throw new HttpRequestError(503, 'ASSET_FINALIZATION_FAILED', 'Unable to finalize uploaded asset.');
    }

    const checkedRow = (Array.isArray(finChecked) ? finChecked[0] : finChecked) as {
      asset: Record<string, unknown>;
      replayed: boolean;
    };
    const finalized = mapAssetRow(checkedRow.asset);
    const quota = await this.getQuota(ownerId);

    return {
      asset: finalized,
      quota,
      replayed: Boolean(checkedRow.replayed),
      ...(!checkedRow.replayed && dupRow?.id ? { duplicateOfAssetId: String(dupRow.id) } : {}),
    };
  }

  async releaseUploadReservation(
    ownerId: string,
    assetId: string,
    reason = 'Upload aborted or cancelled by user.'
  ): Promise<CustomerAssetRecord> {
    const existing = await this.getAssetById(ownerId, assetId);
    if (!existing) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    const admin = this.adminClientFactory();
    if (existing.processingStatus === 'pending') {
      await admin.storage.from(existing.storageBucket).remove([existing.storagePath]);
    }

    const { data, error } = await admin.rpc('release_customer_asset_reservation', {
      p_owner_id: ownerId,
      p_asset_id: assetId,
      p_reason: reason,
    });

    if (error || !data) {
      throw new HttpRequestError(503, 'ASSET_RELEASE_FAILED', 'Unable to release upload reservation.');
    }

    return mapAssetRow(data as Record<string, unknown>);
  }

  async listAssets(input: ListCustomerAssetsInput): Promise<ListCustomerAssetsResult> {
    const page = Math.max(1, input.page ?? 1);
    const pageSize = Math.min(60, Math.max(1, input.pageSize ?? 24));
    const offset = (page - 1) * pageSize;

    const quota = await this.getQuota(input.ownerId);

    let query = this.userClient
      .from('customer_assets')
      .select('*', { count: 'exact' })
      .eq('owner_id', input.ownerId);

    if (!input.includeArchived) {
      query = query.is('deleted_at', null);
    }
    if (input.status && input.status !== 'all') {
      query = query.eq('processing_status', input.status);
    } else {
      query = query.in('processing_status', ['ready', 'pending', 'processing']);
    }
    if (input.category && input.category !== 'all') {
      query = query.eq('asset_category', input.category);
    }
    if (input.scope === 'project' && input.projectId) {
      query = query.eq('project_id', input.projectId);
    } else if (input.scope === 'unassigned') {
      query = query.is('project_id', null);
    }
    if (input.search?.trim()) {
      const term = input.search.trim().replace(/[%_,()]/g, '');
      if (term) {
        query = query.or(`display_name.ilike.%${term}%,original_filename.ilike.%${term}%`);
      }
    }

    switch (input.sortBy) {
      case 'oldest':
        query = query.order('created_at', { ascending: true });
        break;
      case 'name_asc':
        query = query.order('display_name', { ascending: true });
        break;
      case 'name_desc':
        query = query.order('display_name', { ascending: false });
        break;
      case 'size_desc':
        query = query.order('file_size_bytes', { ascending: false });
        break;
      case 'newest':
      default:
        query = query.order('created_at', { ascending: false });
        break;
    }

    const { data, count, error } = await query.range(offset, offset + pageSize - 1);
    if (error) {
      throw new HttpRequestError(503, 'ASSET_STORAGE_UNAVAILABLE', 'Unable to list customer assets.');
    }

    const records = (data ?? []).map((row) => mapAssetRow(row as Record<string, unknown>));

    // Generate short-lived signed thumbnail & preview URLs strictly for ready non-deleted assets on current page
    const readyThumbPaths = records
      .filter((r) => r.processingStatus === 'ready' && r.deletedAt === null)
      .map((r) => r.thumbStoragePath || r.webStoragePath || r.storagePath);

    const ttlSeconds = getAssetServerLimits().signedUrlTtlSeconds;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    const signedUrlMap = new Map<string, string>();

    if (readyThumbPaths.length > 0) {
      const { data: signedBatch } = await this.userClient.storage
        .from('customer-assets')
        .createSignedUrls(readyThumbPaths, ttlSeconds);

      if (Array.isArray(signedBatch)) {
        for (const item of signedBatch) {
          if (item.path && item.signedUrl && !item.error) {
            signedUrlMap.set(item.path, item.signedUrl);
          }
        }
      }
    }

    const assets = records.map((rec) => {
      const thumbKey = rec.thumbStoragePath || rec.webStoragePath || rec.storagePath;
      const signedThumb = rec.processingStatus === 'ready' ? signedUrlMap.get(thumbKey) : undefined;
      return toPublicAssetSummary(
        rec,
        signedThumb
          ? {
              thumbnailUrl: signedThumb,
              previewUrl: signedThumb,
              previewExpiresAt: expiresAt,
            }
          : undefined
      );
    });

    return {
      assets,
      total: Number(count ?? assets.length),
      page,
      pageSize,
      quota,
    };
  }

  async getAssetById(ownerId: string, assetId: string): Promise<CustomerAssetRecord | null> {
    const { data, error } = await this.userClient
      .from('customer_assets')
      .select('*')
      .eq('id', assetId)
      .eq('owner_id', ownerId)
      .maybeSingle();

    if (error) {
      throw new HttpRequestError(503, 'ASSET_STORAGE_UNAVAILABLE', 'Unable to retrieve asset metadata.');
    }

    return data ? mapAssetRow(data as Record<string, unknown>) : null;
  }

  async getSignedPreviewUrl(
    ownerId: string,
    assetId: string,
    variant: 'web' | 'thumb' | 'original' = 'web'
  ): Promise<{ url: string; expiresAt: string; asset: CustomerAssetRecord }> {
    const asset = await this.getAssetById(ownerId, assetId);
    if (!asset || asset.deletedAt !== null) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }
    if (asset.processingStatus !== 'ready') {
      throw new HttpRequestError(409, 'ASSET_NOT_READY', 'Asset is not ready for preview yet.');
    }

    const targetPath =
      variant === 'thumb'
        ? asset.thumbStoragePath || asset.webStoragePath || asset.storagePath
        : variant === 'original'
        ? asset.storagePath
        : asset.webStoragePath || asset.storagePath;

    const ttlSeconds = getAssetServerLimits().signedUrlTtlSeconds;
    const { data, error } = await this.userClient.storage
      .from(asset.storageBucket)
      .createSignedUrl(targetPath, ttlSeconds);

    if (error || !data?.signedUrl) {
      throw new HttpRequestError(503, 'PREVIEW_UNAVAILABLE', 'Unable to generate temporary asset preview URL.');
    }

    return {
      url: data.signedUrl,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
      asset,
    };
  }

  async downloadAssetVariantBytes(
    ownerId: string,
    assetId: string,
    variant: 'web' | 'thumb' | 'original' = 'web'
  ): Promise<{ buffer: Buffer; mimeType: string; asset: CustomerAssetRecord }> {
    const asset = await this.getAssetById(ownerId, assetId);
    if (!asset || asset.storageDeletedAt !== null) {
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

    const { data: blob, error } = await this.userClient.storage
      .from(asset.storageBucket)
      .download(targetPath);

    if (error || !blob) {
      throw new HttpRequestError(404, 'ASSET_BINARY_UNAVAILABLE', 'Asset image binary could not be retrieved.');
    }

    const mimeType =
      targetPath.endsWith('.webp') ? 'image/webp' : asset.mimeType;

    return {
      buffer: Buffer.from(await blob.arrayBuffer()),
      mimeType,
      asset,
    };
  }

  async updateMetadata(input: UpdateAssetMetadataInput): Promise<CustomerAssetRecord> {
    const existing = await this.getAssetById(input.ownerId, input.assetId);
    if (!existing || existing.deletedAt !== null) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    if (input.projectId !== undefined && input.projectId !== null) {
      const { data: projRow } = await this.userClient
        .from('projects')
        .select('id')
        .eq('id', input.projectId)
        .eq('user_id', input.ownerId)
        .maybeSingle();

      if (!projRow) {
        throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Target project not found.');
      }
    }

    const updateFields: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (input.displayName !== undefined) {
      const trimmed = input.displayName.trim();
      if (!trimmed || trimmed.length > 120) {
        throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Display name must be between 1 and 120 characters.');
      }
      updateFields.display_name = trimmed;
    }
    if (input.altText !== undefined) {
      const trimmedAlt = input.altText.trim();
      if (trimmedAlt.length > 300) {
        throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Alt text cannot exceed 300 characters.');
      }
      updateFields.alt_text = trimmedAlt;
    }
    if (input.assetCategory !== undefined) {
      updateFields.asset_category = input.assetCategory;
    }
    if (input.projectId !== undefined) {
      updateFields.project_id = input.projectId;
    }

    const admin = this.adminClientFactory();
    const { data, error } = await admin
      .from('customer_assets')
      .update(updateFields)
      .eq('id', input.assetId)
      .eq('owner_id', input.ownerId)
      .is('deleted_at', null)
      .select('*')
      .maybeSingle();

    if (error) {
      if (error.code === '42501') {
        throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Target project not found.');
      }
      throw new HttpRequestError(503, 'ASSET_STORAGE_UNAVAILABLE', 'Unable to update asset metadata.');
    }
    if (!data) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    return mapAssetRow(data as Record<string, unknown>);
  }

  async deleteOrArchiveAsset(ownerId: string, assetId: string): Promise<DeleteOrArchiveAssetResult> {
    const admin = this.adminClientFactory();
    const { data, error } = await admin.rpc('archive_or_delete_customer_asset', {
      p_owner_id: ownerId,
      p_asset_id: assetId,
    });

    if (error || !data || !Array.isArray(data) || data.length === 0) {
      if (error?.code === 'P0002' || error?.message?.includes('ASSET_NOT_FOUND')) {
        throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
      }
      throw new HttpRequestError(503, 'ASSET_STORAGE_UNAVAILABLE', 'Unable to delete or archive asset.');
    }

    const row = data[0] as {
      action: 'archived' | 'deleted';
      referenced: boolean;
      paths_to_remove: string[] | null;
    };

    if (row.action === 'deleted' && Array.isArray(row.paths_to_remove) && row.paths_to_remove.length > 0) {
      await admin.storage.from('customer-assets').remove(row.paths_to_remove);
    }

    const quota = await this.getQuota(ownerId);
    return {
      action: row.action,
      referenced: Boolean(row.referenced),
      assetId,
      quota,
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
    if (uniqueIds.length === 0) return map;

    for (const reqId of uniqueIds) {
      if (!isStrictAssetUuid(reqId)) {
        throw new HttpRequestError(
          400,
          'INVALID_ASSET_REFERENCE',
          `Referenced asset "${reqId}" is not a valid asset identifier.`
        );
      }
    }

    const { data, error } = await this.userClient
      .from('customer_assets')
      .select('*')
      .eq('owner_id', ownerId)
      .in('id', uniqueIds);

    if (error) {
      throw new HttpRequestError(503, 'ASSET_STORAGE_UNAVAILABLE', 'Unable to verify asset references.');
    }

    for (const row of data ?? []) {
      const rec = mapAssetRow(row as Record<string, unknown>);
      map.set(rec.id, rec);
    }

    for (const reqId of uniqueIds) {
      const rec = map.get(reqId);
      if (!rec || rec.ownerId !== ownerId) {
        throw new HttpRequestError(400, 'INVALID_ASSET_REFERENCE', `Referenced asset "${reqId}" does not exist or is not accessible.`);
      }
      if (rec.storageDeletedAt !== null) {
        throw new HttpRequestError(400, 'INVALID_ASSET_REFERENCE', `Referenced asset "${reqId}" has been permanently deleted.`);
      }
      if (rec.deletedAt !== null && !allowedArchivedSet.has(rec.id)) {
        throw new HttpRequestError(400, 'INVALID_ASSET_REFERENCE', `Referenced asset "${reqId}" has been deleted or archived.`);
      }
      if (rec.processingStatus !== 'ready') {
        throw new HttpRequestError(400, 'INVALID_ASSET_REFERENCE', `Referenced asset "${reqId}" is not ready for use.`);
      }
    }

    return map;
  }
}
