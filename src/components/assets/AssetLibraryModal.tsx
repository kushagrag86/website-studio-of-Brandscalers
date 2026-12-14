'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ASSET_CATEGORIES,
  type AssetCategory,
  type CustomerStorageQuotaRecord,
  type PublicAssetSummary,
} from '@/lib/assets/types';
import {
  deleteOrArchiveCustomerAsset,
  listCustomerAssets,
  refreshAssetPreviewUrl,
  updateCustomerAssetMetadata,
  uploadCustomerAssetViaSignedUrl,
  validateFileForUploadPrecheck,
} from '@/lib/assets/browser-upload';

interface UploadQueueItem {
  localId: string;
  file: File;
  category: AssetCategory;
  progress: number;
  status: 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';
  error?: string;
  duplicateNotice?: string;
  controller?: AbortController;
}

interface AssetLibraryModalProps {
  isOpen: boolean;
  mode: 'manage' | 'select';
  projectId: string | null;
  projectName?: string | null;
  projects?: Array<{ id: string; name: string }>;
  defaultCategory?: AssetCategory;
  activeDraftAssetIds?: string[];
  title?: string;
  onClose: () => void;
  onSelectAsset?: (asset: PublicAssetSummary) => void;
}

const CATEGORY_LABELS: Record<AssetCategory, string> = {
  logo: 'Logo',
  photo: 'Photo',
  hero: 'Hero',
  gallery: 'Gallery',
  product: 'Product',
  service: 'Service',
  team: 'Team',
  background: 'Background',
  general: 'General',
};

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AssetLibraryModal({
  isOpen,
  mode,
  projectId,
  projectName,
  projects = [],
  defaultCategory = 'photo',
  activeDraftAssetIds = [],
  title,
  onClose,
  onSelectAsset,
}: AssetLibraryModalProps) {
  const [assets, setAssets] = useState<PublicAssetSummary[]>([]);
  const [quota, setQuota] = useState<CustomerStorageQuotaRecord | null>(null);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 18;

  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<AssetCategory | ''>('');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'project' | 'unassigned'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name_asc' | 'name_desc' | 'size_desc'>('newest');

  const [uploadCategory, setUploadCategory] = useState<AssetCategory>(defaultCategory);
  const [associateWithActiveProject, setAssociateWithActiveProject] = useState<boolean>(Boolean(projectId));
  const [isDragging, setIsDragging] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);

  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [detailPreviewUrl, setDetailPreviewUrl] = useState<string | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editAltText, setEditAltText] = useState('');
  const [editCategory, setEditCategory] = useState<AssetCategory>('photo');
  const [editProjectId, setEditProjectId] = useState<string>('');
  const [savingMetadata, setSavingMetadata] = useState(false);
  const [deletingAsset, setDeletingAsset] = useState(false);
  const [replacingAssetId, setReplacingAssetId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const refreshAttemptedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setUploadCategory(defaultCategory);
    setAssociateWithActiveProject(Boolean(projectId));
  }, [defaultCategory, projectId]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setCategoryFilter('');
    setSearchInput('');
    setDebouncedSearch('');
    setScopeFilter('all');
    setSortBy('newest');
    setPage(1);
    setSelectedAssetId(null);
    setBannerMessage(null);
    setUploadCategory(defaultCategory);
  }, [isOpen, mode, defaultCategory]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadAssets = useCallback(async () => {
    if (!isOpen) return;
    setLoading(true);
    setListError(null);
    try {
      const data = await listCustomerAssets({
        search: debouncedSearch,
        category: categoryFilter,
        projectId: scopeFilter === 'project' ? projectId : null,
        scope: scopeFilter,
        sort: sortBy,
        page,
        pageSize,
      });
      setAssets(data.assets);
      setQuota(data.quota);
      setTotalCount(data.total);
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Unable to load assets.');
    } finally {
      setLoading(false);
    }
  }, [isOpen, debouncedSearch, categoryFilter, scopeFilter, projectId, sortBy, page]);

  useEffect(() => {
    if (isOpen) {
      loadAssets();
    }
  }, [isOpen, loadAssets]);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) || null,
    [assets, selectedAssetId]
  );

  useEffect(() => {
    if (!selectedAsset) {
      setDetailPreviewUrl(null);
      return;
    }
    setEditDisplayName(selectedAsset.displayName);
    setEditAltText(selectedAsset.altText);
    setEditCategory(selectedAsset.assetCategory);
    setEditProjectId(selectedAsset.projectId || '');
    setDetailPreviewUrl(selectedAsset.previewUrl || selectedAsset.thumbnailUrl || null);
  }, [selectedAsset]);

  const handleImageErrorRefresh = async (assetId: string, variant: 'thumb' | 'web') => {
    const key = `${assetId}:${variant}`;
    if (refreshAttemptedRef.current.has(key)) {
      return;
    }
    refreshAttemptedRef.current.add(key);
    try {
      const refreshed = await refreshAssetPreviewUrl(assetId, variant);
      setAssets((prev) =>
        prev.map((item) =>
          item.id === assetId
            ? {
                ...item,
                thumbnailUrl: variant === 'thumb' ? refreshed.url : item.thumbnailUrl,
                previewUrl: variant === 'web' ? refreshed.url : item.previewUrl,
                previewExpiresAt: refreshed.expiresAt,
              }
            : item
        )
      );
      if (variant === 'web' && selectedAssetId === assetId) {
        setDetailPreviewUrl(refreshed.url);
      }
    } catch {
      // ignore if asset was removed
    }
  };

  const runSingleUpload = async (item: UploadQueueItem, replaceTargetAsset?: PublicAssetSummary) => {
    const controller = new AbortController();
    setUploadQueue((prev) =>
      prev.map((entry) =>
        entry.localId === item.localId
          ? { ...entry, status: 'uploading', progress: 2, error: undefined, controller }
          : entry
      )
    );

    try {
      const res = await uploadCustomerAssetViaSignedUrl({
        file: item.file,
        assetCategory: replaceTargetAsset?.assetCategory ?? item.category,
        projectId: replaceTargetAsset
          ? replaceTargetAsset.projectId
          : associateWithActiveProject && projectId
            ? projectId
            : null,
        displayName: replaceTargetAsset ? `${replaceTargetAsset.displayName} (Updated)` : undefined,
        signal: controller.signal,
        onProgress: (pct) => {
          setUploadQueue((prev) =>
            prev.map((entry) => (entry.localId === item.localId ? { ...entry, progress: pct } : entry))
          );
        },
      });

      setQuota(res.quota);
      setUploadQueue((prev) =>
        prev.map((entry) =>
          entry.localId === item.localId
            ? {
                ...entry,
                status: 'done',
                progress: 100,
                duplicateNotice: res.duplicateOfExistingId
                  ? 'Identical image already exists in your library; this upload was saved safely.'
                  : undefined,
              }
            : entry
        )
      );

      await loadAssets();
      setSelectedAssetId(res.asset.id);

      if (replaceTargetAsset) {
        const usedInUnsavedDraft = activeDraftAssetIds.includes(replaceTargetAsset.id);
        try {
          const archiveRes = await deleteOrArchiveCustomerAsset(replaceTargetAsset.id);
          const draftNotice =
            usedInUnsavedDraft && mode !== 'select'
              ? ' Note: your open editor draft still references the replaced image ID — re-bind it in Section Editor if you want to switch to the new upload.'
              : '';
          setBannerMessage({
            type: 'info',
            text:
              (archiveRes.action === 'archived'
                ? 'Uploaded replacement image. The previous version remains archived for existing saved revisions.'
                : 'Uploaded replacement image and deleted the unused previous file.') + draftNotice,
          });
          await loadAssets();
        } catch {
          setBannerMessage({
            type: 'info',
            text:
              'Uploaded replacement image as a new asset. Existing revisions stay untouched.' +
              (usedInUnsavedDraft && mode !== 'select'
                ? ' Re-bind the new image in Section Editor if updating your current draft.'
                : ''),
          });
        }
        if (mode === 'select' && onSelectAsset) {
          onSelectAsset(res.asset);
        }
      }
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      setUploadQueue((prev) =>
        prev.map((entry) =>
          entry.localId === item.localId
            ? {
                ...entry,
                status: isAbort ? 'cancelled' : 'error',
                error: isAbort ? 'Cancelled' : err instanceof Error ? err.message : 'Upload failed.',
              }
            : entry
        )
      );
      await loadAssets();
    }
  };

  const enqueueFiles = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const newItems: UploadQueueItem[] = files.map((file) => {
      const check = validateFileForUploadPrecheck(file);
      return {
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        category: uploadCategory,
        progress: 0,
        status: check.valid ? 'queued' : 'error',
        error: check.valid ? undefined : check.error,
      };
    });

    setUploadQueue((prev) => [...newItems, ...prev].slice(0, 12));
    for (const item of newItems) {
      if (item.status === 'queued') {
        void runSingleUpload(item);
      }
    }
  };

  const handleReplaceFileChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = assets.find((a) => a.id === replacingAssetId);
    e.target.value = '';
    setReplacingAssetId(null);
    if (!file || !target) return;

    const check = validateFileForUploadPrecheck(file);
    const queueItem: UploadQueueItem = {
      localId: `replace-${Date.now()}`,
      file,
      category: target.assetCategory,
      progress: 0,
      status: check.valid ? 'queued' : 'error',
      error: check.valid ? undefined : check.error,
    };
    setUploadQueue((prev) => [queueItem, ...prev].slice(0, 12));
    if (queueItem.status === 'queued') {
      void runSingleUpload(queueItem, target);
    }
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAsset) return;
    setSavingMetadata(true);
    setBannerMessage(null);
    try {
      const res = await updateCustomerAssetMetadata(selectedAsset.id, {
        displayName: editDisplayName.trim(),
        altText: editAltText.trim(),
        assetCategory: editCategory,
        projectId: editProjectId ? editProjectId : null,
      });
      setAssets((prev) => prev.map((a) => (a.id === selectedAsset.id ? { ...a, ...res.asset } : a)));
      setBannerMessage({ type: 'info', text: 'Saved image metadata (0 credits).' });
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update image details.',
      });
    } finally {
      setSavingMetadata(false);
    }
  };

  const handleDeleteOrArchive = async () => {
    if (!selectedAsset) return;
    setDeletingAsset(true);
    setBannerMessage(null);
    const usedInUnsavedDraft = activeDraftAssetIds.includes(selectedAsset.id);
    try {
      const res = await deleteOrArchiveCustomerAsset(selectedAsset.id);
      setQuota(res.quota);
      setSelectedAssetId(null);
      setBannerMessage({
        type: 'info',
        text:
          (res.action === 'archived'
            ? 'Asset archived: existing saved website revisions still reference this image, so its files remain intact for historical integrity.'
            : 'Asset permanently deleted and storage quota freed.') +
          (usedInUnsavedDraft
            ? ' Warning: your current open draft still references this asset ID — re-bind or remove it in Section Editor.'
            : ''),
      });
      await loadAssets();
    } catch (err) {
      setBannerMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not delete asset.',
      });
    } finally {
      setDeletingAsset(false);
    }
  };

  if (!isOpen) return null;

  const usedPlusReserved = (quota?.usedBytes ?? 0) + (quota?.reservedBytes ?? 0);
  const quotaLimit = quota?.quotaLimitBytes || 100 * 1024 * 1024;
  const quotaPct = Math.min(100, Math.round((usedPlusReserved / quotaLimit) * 100));
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || (mode === 'select' ? 'Select Image from Asset Library' : 'Customer Asset Library')}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        background: 'rgba(2, 6, 23, 0.78)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        style={{
          width: 'min(1140px, 100%)',
          maxHeight: '90vh',
          background: '#0f172a',
          border: '1px solid #334155',
          borderRadius: 12,
          color: '#f8fafc',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 24px 60px rgba(0,0,0,0.65)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid #1e293b',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 16,
            background: '#1e293b',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 700 }}>
              {title || (mode === 'select' ? 'Select Business Image' : 'Customer Asset Library')}
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#94a3b8' }}>
              JPEG, PNG, WebP, or AVIF up to 5 MB each · All uploads & edits cost 0 credits
            </p>
          </div>

          {quota && (
            <div style={{ minWidth: 230 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', color: '#cbd5e1', marginBottom: 4 }}>
                <span>Storage Used: {formatMb(usedPlusReserved)} / {formatMb(quotaLimit)}</span>
                <span>{quotaPct}%</span>
              </div>
              <div style={{ height: 6, background: '#0f172a', borderRadius: 999, overflow: 'hidden', border: '1px solid #334155' }}>
                <div
                  style={{
                    width: `${quotaPct}%`,
                    height: '100%',
                    background: quotaPct >= 95 ? '#ef4444' : quotaPct >= 80 ? '#f59e0b' : '#38bdf8',
                    transition: 'width 0.2s ease',
                  }}
                />
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Asset Library"
            style={{
              background: '#334155',
              color: '#f8fafc',
              border: 'none',
              borderRadius: 6,
              padding: '6px 12px',
              cursor: 'pointer',
              fontSize: '0.85rem',
            }}
          >
            ✕ Close
          </button>
        </div>

        {/* Upload Dropzone + Filters */}
        <div style={{ padding: '14px 20px', borderBottom: '1px solid #1e293b', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {bannerMessage && (
            <div
              style={{
                padding: '8px 12px',
                borderRadius: 6,
                fontSize: '0.82rem',
                background: bannerMessage.type === 'error' ? 'rgba(239,68,68,0.16)' : 'rgba(56,189,248,0.14)',
                border: `1px solid ${bannerMessage.type === 'error' ? '#ef4444' : '#38bdf8'}`,
                color: bannerMessage.type === 'error' ? '#fecaca' : '#bae6fd',
              }}
            >
              {bannerMessage.text}
            </div>
          )}

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                enqueueFiles(e.dataTransfer.files);
              }
            }}
            style={{
              border: `1.5px dashed ${isDragging ? '#38bdf8' : '#475569'}`,
              background: isDragging ? 'rgba(56,189,248,0.08)' : '#0b1220',
              borderRadius: 8,
              padding: '12px 14px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                style={{
                  background: '#0284c7',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: 6,
                  padding: '8px 14px',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                + Upload Image(s)
              </button>
              <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                or drag & drop files here
              </span>
              <select
                aria-label="Upload asset category"
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value as AssetCategory)}
                style={{
                  background: '#1e293b',
                  color: '#f8fafc',
                  border: '1px solid #334155',
                  borderRadius: 6,
                  padding: '6px 8px',
                  fontSize: '0.8rem',
                }}
              >
                {ASSET_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    Tag: {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
              {projectId && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#cbd5e1', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={associateWithActiveProject}
                    onChange={(e) => setAssociateWithActiveProject(e.target.checked)}
                  />
                  Assign to {projectName || 'this project'}
                </label>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/avif,.jpg,.jpeg,.png,.webp,.avif"
              onChange={(e) => {
                if (e.target.files?.length) {
                  enqueueFiles(e.target.files);
                }
                e.target.value = '';
              }}
              style={{ display: 'none' }}
            />
            <input
              ref={replaceInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif,.jpg,.jpeg,.png,.webp,.avif"
              onChange={handleReplaceFileChosen}
              style={{ display: 'none' }}
            />
          </div>

          {/* Active Upload Queue */}
          {uploadQueue.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 110, overflowY: 'auto' }}>
              {uploadQueue.map((item) => (
                <div
                  key={item.localId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    background: '#1e293b',
                    padding: '6px 10px',
                    borderRadius: 6,
                    fontSize: '0.78rem',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.file.name} ({formatMb(item.file.size)})
                    </div>
                    {item.error && <div style={{ color: '#fca5a5', fontSize: '0.74rem' }}>{item.error}</div>}
                    {item.duplicateNotice && <div style={{ color: '#fcd34d', fontSize: '0.74rem' }}>{item.duplicateNotice}</div>}
                  </div>
                  <div style={{ width: 90, fontSize: '0.74rem', color: item.status === 'error' ? '#fca5a5' : '#38bdf8' }}>
                    {item.status === 'uploading' ? `${item.progress}%` : item.status === 'done' ? 'Ready' : item.status}
                  </div>
                  {item.status === 'uploading' && item.controller && (
                    <button
                      type="button"
                      onClick={() => item.controller?.abort()}
                      style={{ background: '#475569', color: '#f8fafc', border: 'none', borderRadius: 4, padding: '3px 8px', fontSize: '0.72rem', cursor: 'pointer' }}
                    >
                      Cancel
                    </button>
                  )}
                  {item.status === 'error' && (
                    <button
                      type="button"
                      onClick={() => void runSingleUpload(item)}
                      style={{ background: '#0284c7', color: '#ffffff', border: 'none', borderRadius: 4, padding: '3px 8px', fontSize: '0.72rem', cursor: 'pointer' }}
                    >
                      Retry
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Filter Bar */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search images by name or alt text..."
              aria-label="Search uploaded images"
              style={{
                flex: '1 1 200px',
                background: '#1e293b',
                color: '#f8fafc',
                border: '1px solid #334155',
                borderRadius: 6,
                padding: '7px 10px',
                fontSize: '0.82rem',
              }}
            />
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as AssetCategory | '');
                setPage(1);
              }}
              style={{
                background: '#1e293b',
                color: '#f8fafc',
                border: '1px solid #334155',
                borderRadius: 6,
                padding: '7px 10px',
                fontSize: '0.82rem',
              }}
            >
              <option value="">All Categories</option>
              {ASSET_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by project scope"
              value={scopeFilter}
              onChange={(e) => {
                setScopeFilter(e.target.value as 'all' | 'project' | 'unassigned');
                setPage(1);
              }}
              style={{
                background: '#1e293b',
                color: '#f8fafc',
                border: '1px solid #334155',
                borderRadius: 6,
                padding: '7px 10px',
                fontSize: '0.82rem',
              }}
            >
              <option value="all">All My Assets</option>
              {projectId && <option value="project">This Project Only</option>}
              <option value="unassigned">Reusable / Unassigned</option>
            </select>
            <select
              aria-label="Sort images"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as typeof sortBy);
                setPage(1);
              }}
              style={{
                background: '#1e293b',
                color: '#f8fafc',
                border: '1px solid #334155',
                borderRadius: 6,
                padding: '7px 10px',
                fontSize: '0.82rem',
              }}
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="name_asc">Name A–Z</option>
              <option value="name_desc">Name Z–A</option>
              <option value="size_desc">Largest First</option>
            </select>
          </div>
        </div>

        {/* Main Body: Grid + Inspector */}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
          <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
            {loading && assets.length === 0 ? (
              <div style={{ color: '#94a3b8', padding: 30, textAlign: 'center', fontSize: '0.9rem' }}>
                Loading your uploaded assets...
              </div>
            ) : listError ? (
              <div style={{ color: '#fca5a5', padding: 20, fontSize: '0.86rem' }}>{listError}</div>
            ) : assets.length === 0 ? (
              <div
                style={{
                  border: '1px dashed #334155',
                  borderRadius: 10,
                  padding: '36px 20px',
                  textAlign: 'center',
                  color: '#94a3b8',
                  fontSize: '0.88rem',
                }}
              >
                No matching images found. Upload your real business logo or photos above — no stock or synthetic images are inserted automatically.
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(156px, 1fr))',
                  gap: 12,
                }}
              >
                {assets.map((asset) => {
                  const isSelected = asset.id === selectedAssetId;
                  const imgSrc =
                    asset.thumbnailUrl ||
                    asset.previewUrl ||
                    `/api/assets/${encodeURIComponent(asset.id)}/content?variant=thumb`;

                  return (
                    <div
                      key={asset.id}
                      onClick={() => setSelectedAssetId(asset.id)}
                      onDoubleClick={() => {
                        if (mode === 'select' && onSelectAsset && asset.processingStatus === 'ready') {
                          onSelectAsset(asset);
                        }
                      }}
                      style={{
                        border: `2px solid ${isSelected ? '#38bdf8' : '#334155'}`,
                        background: isSelected ? '#1e293b' : '#0b1220',
                        borderRadius: 8,
                        overflow: 'hidden',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                      }}
                    >
                      <div style={{ height: 112, background: '#020617', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative' }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={imgSrc}
                          alt={asset.altText || asset.displayName}
                          onError={() => void handleImageErrorRefresh(asset.id, 'thumb')}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                        <span
                          style={{
                            position: 'absolute',
                            top: 6,
                            left: 6,
                            background: 'rgba(15, 23, 42, 0.85)',
                            color: '#e2e8f0',
                            fontSize: '0.68rem',
                            padding: '2px 6px',
                            borderRadius: 4,
                          }}
                        >
                          {CATEGORY_LABELS[asset.assetCategory]}
                        </span>
                      </div>
                      <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div
                          style={{
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={asset.displayName}
                        >
                          {asset.displayName}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
                          {asset.width && asset.height ? `${asset.width}×${asset.height}` : ''} · {formatMb(asset.fileSizeBytes)}
                        </div>
                        {mode === 'select' && onSelectAsset && asset.processingStatus === 'ready' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectAsset(asset);
                            }}
                            style={{
                              marginTop: 4,
                              background: '#0284c7',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: 4,
                              padding: '4px 8px',
                              fontSize: '0.74rem',
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            Use Image
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {totalPages > 1 && (
              <div style={{ display: 'flex', justifyContent: 'center', gap: 10, marginTop: 18, alignItems: 'center', fontSize: '0.82rem' }}>
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  style={{ background: '#1e293b', color: '#f8fafc', border: '1px solid #334155', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}
                >
                  Prev
                </button>
                <span>
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  style={{ background: '#1e293b', color: '#f8fafc', border: '1px solid #334155', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}
                >
                  Next
                </button>
              </div>
            )}
          </div>

          {/* Detail Inspector Sidebar */}
          {selectedAsset && (
            <aside
              style={{
                width: 310,
                borderLeft: '1px solid #1e293b',
                background: '#111827',
                padding: 16,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>Image Details</div>
              <div style={{ height: 150, background: '#020617', borderRadius: 8, overflow: 'hidden', border: '1px solid #334155' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={
                    detailPreviewUrl ||
                    `/api/assets/${encodeURIComponent(selectedAsset.id)}/content?variant=web`
                  }
                  alt={selectedAsset.altText || selectedAsset.displayName}
                  onError={() => void handleImageErrorRefresh(selectedAsset.id, 'web')}
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
              </div>
              <div style={{ fontSize: '0.75rem', color: '#94a3b8', lineHeight: 1.5 }}>
                <div><strong>Original file:</strong> {selectedAsset.originalFilename}</div>
                <div>
                  <strong>Dimensions:</strong>{' '}
                  {selectedAsset.width && selectedAsset.height
                    ? `${selectedAsset.width} × ${selectedAsset.height} px`
                    : 'Unknown'}
                </div>
                <div><strong>Stored total:</strong> {formatMb(selectedAsset.totalStoredBytes)}</div>
                <div><strong>Status:</strong> {selectedAsset.processingStatus}</div>
              </div>

              {mode === 'select' && onSelectAsset && selectedAsset.processingStatus === 'ready' && (
                <button
                  type="button"
                  onClick={() => onSelectAsset(selectedAsset)}
                  style={{
                    background: '#0284c7',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: 6,
                    padding: '9px 12px',
                    fontSize: '0.86rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Use Selected Image
                </button>
              )}

              <form onSubmit={handleSaveMetadata} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ fontSize: '0.76rem', color: '#cbd5e1', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  Display Name
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={editDisplayName}
                    onChange={(e) => setEditDisplayName(e.target.value)}
                    style={{ background: '#1e293b', color: '#f8fafc', border: '1px solid #334155', borderRadius: 6, padding: '6px 8px', fontSize: '0.82rem' }}
                  />
                </label>

                <label style={{ fontSize: '0.76rem', color: '#cbd5e1', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  Alt Text (accessibility description)
                  <input
                    type="text"
                    maxLength={300}
                    value={editAltText}
                    onChange={(e) => setEditAltText(e.target.value)}
                    placeholder="Describe what appears in the image..."
                    style={{ background: '#1e293b', color: '#f8fafc', border: '1px solid #334155', borderRadius: 6, padding: '6px 8px', fontSize: '0.82rem' }}
                  />
                </label>

                <label style={{ fontSize: '0.76rem', color: '#cbd5e1', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  Category
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as AssetCategory)}
                    style={{ background: '#1e293b', color: '#f8fafc', border: '1px solid #334155', borderRadius: 6, padding: '6px 8px', fontSize: '0.82rem' }}
                  >
                    {ASSET_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </label>

                {projects.length > 0 && (
                  <label style={{ fontSize: '0.76rem', color: '#cbd5e1', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    Project Scope
                    <select
                      value={editProjectId}
                      onChange={(e) => setEditProjectId(e.target.value)}
                      style={{ background: '#1e293b', color: '#f8fafc', border: '1px solid #334155', borderRadius: 6, padding: '6px 8px', fontSize: '0.82rem' }}
                    >
                      <option value="">Reusable across all projects</option>
                      {projects.map((proj) => (
                        <option key={proj.id} value={proj.id}>
                          {proj.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={savingMetadata}
                  style={{
                    background: '#334155',
                    color: '#f8fafc',
                    border: 'none',
                    borderRadius: 6,
                    padding: '7px 10px',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {savingMetadata ? 'Saving...' : 'Save Image Details'}
                </button>
              </form>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 6, borderTop: '1px solid #1e293b' }}>
                <button
                  type="button"
                  onClick={() => {
                    setReplacingAssetId(selectedAsset.id);
                    replaceInputRef.current?.click();
                  }}
                  style={{
                    background: '#1e293b',
                    color: '#bae6fd',
                    border: '1px solid #0284c7',
                    borderRadius: 6,
                    padding: '7px 10px',
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                  }}
                >
                  ↻ Replace with New Upload
                </button>
                <button
                  type="button"
                  disabled={deletingAsset}
                  onClick={handleDeleteOrArchive}
                  style={{
                    background: 'rgba(239,68,68,0.12)',
                    color: '#fca5a5',
                    border: '1px solid rgba(239,68,68,0.45)',
                    borderRadius: 6,
                    padding: '7px 10px',
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                  }}
                >
                  {deletingAsset ? 'Removing...' : '🗑 Delete / Archive Image'}
                </button>
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
