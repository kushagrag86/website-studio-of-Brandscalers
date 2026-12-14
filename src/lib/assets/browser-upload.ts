import type {
  AllowedImageMimeType,
  AssetCategory,
  CustomerStorageQuotaRecord,
  PublicAssetSummary,
} from './types';

export const MAX_CLIENT_UPLOAD_BYTES = 5 * 1024 * 1024;

const EXTENSION_MIME_MAP: Record<string, AllowedImageMimeType> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
};

const ALLOWED_CLIENT_MIME_SET = new Set<AllowedImageMimeType>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
]);

export function inferClientImageMimeType(file: File): AllowedImageMimeType | null {
  const mime = (file.type || '').trim().toLowerCase();
  if (mime === 'image/jpg') {
    return 'image/jpeg';
  }
  if (ALLOWED_CLIENT_MIME_SET.has(mime as AllowedImageMimeType)) {
    return mime as AllowedImageMimeType;
  }
  const extMatch = /\.([a-z0-9]+)$/i.exec(file.name);
  if (extMatch) {
    return EXTENSION_MIME_MAP[extMatch[1].toLowerCase()] ?? null;
  }
  return null;
}

export function validateFileForUploadPrecheck(file: File): {
  valid: boolean;
  mimeType?: AllowedImageMimeType;
  error?: string;
} {
  if (file.size <= 0) {
    return { valid: false, error: `"${file.name}" is empty (0 bytes).` };
  }
  if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
    return {
      valid: false,
      error: `"${file.name}" exceeds the 5 MB per-image limit (${(file.size / (1024 * 1024)).toFixed(2)} MB).`,
    };
  }
  const mimeType = inferClientImageMimeType(file);
  if (!mimeType) {
    return {
      valid: false,
      error: `"${file.name}" is not a supported image format. Allowed formats: JPEG, PNG, WebP, and AVIF.`,
    };
  }
  return { valid: true, mimeType };
}

export interface BrowserUploadResult {
  asset: PublicAssetSummary;
  quota: CustomerStorageQuotaRecord;
  duplicateOfExistingId?: string;
}

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const json = await res.json();
    if (json && typeof json.error === 'string' && json.error.trim().length > 0) {
      return json.error;
    }
  } catch {
    // ignore JSON parse failures
  }
  return fallback;
}

function uploadBlobToSignedUrlWithXhr(params: {
  signedUrl: string;
  file: File;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('cacheControl', '3600');
    formData.append('', params.file);

    const onAbortSignal = () => {
      try {
        xhr.abort();
      } catch {
        // ignore abort errors
      }
      reject(new DOMException('Upload cancelled by user.', 'AbortError'));
    };

    if (params.signal?.aborted) {
      reject(new DOMException('Upload cancelled by user.', 'AbortError'));
      return;
    }

    params.signal?.addEventListener('abort', onAbortSignal, { once: true });

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || !params.onProgress) {
        return;
      }
      const pct = Math.max(10, Math.min(85, Math.round((event.loaded / event.total) * 75) + 10));
      params.onProgress(pct);
    };

    xhr.onerror = () => {
      params.signal?.removeEventListener('abort', onAbortSignal);
      reject(new Error('Network error while uploading image to storage.'));
    };

    xhr.onabort = () => {
      params.signal?.removeEventListener('abort', onAbortSignal);
      reject(new DOMException('Upload cancelled by user.', 'AbortError'));
    };

    xhr.onload = () => {
      params.signal?.removeEventListener('abort', onAbortSignal);
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      let message = `Direct storage upload failed (HTTP ${xhr.status}).`;
      try {
        const parsed = JSON.parse(xhr.responseText);
        if (parsed && typeof parsed.message === 'string') {
          message = parsed.message;
        } else if (parsed && typeof parsed.error === 'string') {
          message = parsed.error;
        }
      } catch {
        // ignore parse errors
      }
      reject(new Error(message));
    };

    xhr.open('PUT', params.signedUrl, true);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.send(formData);
  });
}

async function releasePendingUploadBestEffort(assetId: string): Promise<void> {
  try {
    await fetch(`/api/assets/${encodeURIComponent(assetId)}`, {
      method: 'DELETE',
    });
  } catch {
    // reservation expiry reconciler handles residual network failures
  }
}

export async function uploadCustomerAssetViaSignedUrl(params: {
  file: File;
  assetCategory?: AssetCategory;
  projectId?: string | null;
  displayName?: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<BrowserUploadResult> {
  const precheck = validateFileForUploadPrecheck(params.file);
  if (!precheck.valid || !precheck.mimeType) {
    throw new Error(precheck.error || 'Unsupported file.');
  }

  params.onProgress?.(5);

  const reserveRes = await fetch('/api/assets/upload-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      filename: params.file.name,
      mimeType: precheck.mimeType,
      fileSizeBytes: params.file.size,
      assetCategory: params.assetCategory ?? 'photo',
      projectId: params.projectId ?? null,
      ...(params.displayName?.trim() ? { displayName: params.displayName.trim() } : {}),
    }),
  });

  if (!reserveRes.ok) {
    throw new Error(await readApiError(reserveRes, 'Could not authorize image upload.'));
  }

  const reserveData = (await reserveRes.json()) as {
    asset: PublicAssetSummary;
    upload: { signedUrl: string; token: string; expiresAt: string };
  };
  const reservedAssetId = reserveData.asset.id;

  params.onProgress?.(10);

  try {
    await uploadBlobToSignedUrlWithXhr({
      signedUrl: reserveData.upload.signedUrl,
      file: params.file,
      onProgress: params.onProgress,
      signal: params.signal,
    });

    params.onProgress?.(90);

    const finalizeRes = await fetch(`/api/assets/${encodeURIComponent(reservedAssetId)}/finalize`, {
      method: 'POST',
      signal: params.signal,
    });

    if (!finalizeRes.ok) {
      await releasePendingUploadBestEffort(reservedAssetId);
      throw new Error(await readApiError(finalizeRes, 'Image validation failed on server.'));
    }

    const finalizeData = (await finalizeRes.json()) as {
      asset: PublicAssetSummary;
      quota: CustomerStorageQuotaRecord;
      duplicateOfAssetId?: string;
    };

    params.onProgress?.(100);
    return {
      asset: finalizeData.asset,
      quota: finalizeData.quota,
      duplicateOfExistingId: finalizeData.duplicateOfAssetId,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      await releasePendingUploadBestEffort(reservedAssetId);
    }
    throw err;
  }
}

export interface AssetListResponse {
  assets: PublicAssetSummary[];
  quota: CustomerStorageQuotaRecord;
  total: number;
  page: number;
  pageSize: number;
}

export async function listCustomerAssets(params: {
  search?: string;
  category?: AssetCategory | '';
  projectId?: string | null;
  scope?: 'all' | 'project' | 'unassigned';
  sort?: 'newest' | 'oldest' | 'name_asc' | 'name_desc' | 'size_desc';
  page?: number;
  pageSize?: number;
  includeArchived?: boolean;
}): Promise<AssetListResponse> {
  const sp = new URLSearchParams();
  if (params.search?.trim()) sp.set('search', params.search.trim());
  if (params.category) sp.set('category', params.category);
  if (params.projectId) sp.set('projectId', params.projectId);
  if (params.scope) sp.set('scope', params.scope);
  if (params.sort) sp.set('sortBy', params.sort);
  if (params.page) sp.set('page', String(params.page));
  if (params.pageSize) sp.set('pageSize', String(params.pageSize));
  if (params.includeArchived) sp.set('includeArchived', 'true');

  const res = await fetch(`/api/assets?${sp.toString()}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(await readApiError(res, 'Failed to load asset library.'));
  }
  return res.json();
}

export async function refreshAssetPreviewUrl(
  assetId: string,
  variant: 'web' | 'thumb' | 'original' = 'thumb'
): Promise<{ url: string; expiresAt: string; asset: PublicAssetSummary }> {
  const res = await fetch(
    `/api/assets/${encodeURIComponent(assetId)}/preview?variant=${encodeURIComponent(variant)}`,
    { cache: 'no-store' }
  );
  if (!res.ok) {
    throw new Error(await readApiError(res, 'Failed to refresh image preview URL.'));
  }
  return res.json();
}

export async function updateCustomerAssetMetadata(
  assetId: string,
  patch: {
    displayName?: string;
    altText?: string;
    assetCategory?: AssetCategory;
    projectId?: string | null;
  }
): Promise<{ asset: PublicAssetSummary }> {
  const res = await fetch(`/api/assets/${encodeURIComponent(assetId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    throw new Error(await readApiError(res, 'Failed to update image details.'));
  }
  return res.json();
}

export async function deleteOrArchiveCustomerAsset(assetId: string): Promise<{
  action: 'deleted' | 'archived';
  referencedByRevisionOrProfile: boolean;
  quota: CustomerStorageQuotaRecord;
}> {
  const res = await fetch(`/api/assets/${encodeURIComponent(assetId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(await readApiError(res, 'Failed to remove asset.'));
  }
  const json = (await res.json()) as {
    action: 'deleted' | 'archived';
    referenced: boolean;
    quota: CustomerStorageQuotaRecord;
  };
  return {
    action: json.action,
    referencedByRevisionOrProfile: json.referenced,
    quota: json.quota,
  };
}
