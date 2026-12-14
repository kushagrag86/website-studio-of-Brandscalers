import type { AssetReference } from '../schemas/website-document';

/**
 * Resolves a customer-facing image source cleanly from an explicit safe URL
 * or an uploaded customer AssetReference without fabricating placeholder media.
 */
export function resolveRendererMediaSrc(
  explicitUrl?: string,
  asset?: AssetReference,
  variant: 'web' | 'thumb' = 'web'
): string | undefined {
  if (explicitUrl && explicitUrl.trim().length > 0) {
    return explicitUrl.trim();
  }
  if (asset?.assetId && asset.assetId.trim().length > 0) {
    return `/api/assets/${encodeURIComponent(asset.assetId.trim())}/content?variant=${variant}`;
  }
  return undefined;
}

/**
 * Strips internal Website Studio engineering/vertical-slice boilerplate before rendering footers.
 */
export function filterPublicFooterNotice(notice?: string): string | undefined {
  if (!notice) return undefined;
  const trimmed = notice.trim();
  if (!trimmed) return undefined;
  if (/vertical\s+slice|isolated\s+architecture|website\s+studio\s+2\.0/i.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}
