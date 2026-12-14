import crypto from 'crypto';
import sharp from 'sharp';
import { getServerEnv } from '@/lib/env';
import { HttpRequestError } from '@/lib/http';
import { ALLOWED_IMAGE_MIME_TYPES, type AllowedImageMimeType } from './types';

function assertServerOnly(caller: string): void {
  if (typeof window !== 'undefined') {
    throw new Error(`${caller} must only run on the server.`);
  }
}

export function getAssetServerLimits() {
  assertServerOnly('getAssetServerLimits');
  const env = getServerEnv();
  return {
    maxFileBytes: env.ASSET_MAX_FILE_BYTES,
    customerQuotaBytes: env.ASSET_CUSTOMER_QUOTA_BYTES,
    maxDimensionPx: env.ASSET_MAX_DIMENSION_PX,
    uploadRateLimit: env.ASSET_UPLOAD_RATE_LIMIT,
    uploadWindowSeconds: env.ASSET_UPLOAD_WINDOW_SECONDS,
    signedUrlTtlSeconds: env.ASSET_SIGNED_URL_TTL_SECONDS,
  };
}

/**
 * Strips directory paths, control characters, and dangerous characters from client-supplied filenames.
 * Never used as a storage key.
 */
export function normalizeOriginalFilename(rawName: string): string {
  const baseOnly = rawName.split(/[/\\]/).pop() ?? 'image';
  const cleaned = baseOnly
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .trim()
    .slice(0, 255);
  return cleaned.length > 0 ? cleaned : 'image.bin';
}

export function deriveDisplayName(rawName: string): string {
  const safeBase = normalizeOriginalFilename(rawName);
  const withoutExt = safeBase.replace(/\.[^.]+$/, '').trim();
  const display = (withoutExt || 'Uploaded Image').slice(0, 120);
  return display.length > 0 ? display : 'Uploaded Image';
}

export function isAllowedImageMimeType(mime: string): mime is AllowedImageMimeType {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mime.trim().toLowerCase());
}

/**
 * Inspects actual leading binary signatures (magic bytes).
 * Never trusts HTTP Content-Type or filename extension.
 * Explicitly blocks SVG, HTML, XML, GIF, PDF, ZIP, and executable signatures.
 */
export function detectImageMagicMime(buffer: Buffer): AllowedImageMimeType | null {
  if (!buffer || buffer.byteLength < 12) {
    return null;
  }

  // Reject SVG / XML / HTML snippets masquerading in leading bytes
  const headText = buffer.subarray(0, Math.min(256, buffer.byteLength)).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script')
  ) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // AVIF: ISO BMFF box 'ftyp' followed by brand 'avif' or 'avis' (major or compatible brands)
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const ftypWindow = buffer.subarray(8, Math.min(64, buffer.byteLength)).toString('ascii');
    if (ftypWindow.includes('avif') || ftypWindow.includes('avis')) {
      return 'image/avif';
    }
  }

  return null;
}

export interface ProcessedImageVariants {
  verifiedMimeType: AllowedImageMimeType;
  actualFileBytes: number;
  width: number;
  height: number;
  contentHash: string;
  webBuffer: Buffer;
  webSizeBytes: number;
  thumbBuffer: Buffer;
  thumbSizeBytes: number;
}

/**
 * Decodes, validates, strips EXIF/privacy metadata, and generates bounded WebP web & thumb variants using Sharp.
 */
export async function validateAndProcessUploadedImage(params: {
  buffer: Buffer;
  expectedMimeType?: AllowedImageMimeType;
  maxFileBytes?: number;
  maxDimensionPx?: number;
}): Promise<ProcessedImageVariants> {
  assertServerOnly('validateAndProcessUploadedImage');
  const limits = getAssetServerLimits();
  const maxFileBytes = params.maxFileBytes ?? limits.maxFileBytes;
  const maxDimensionPx = params.maxDimensionPx ?? limits.maxDimensionPx;
  const { buffer } = params;

  if (!buffer || buffer.byteLength === 0) {
    throw new HttpRequestError(400, 'EMPTY_IMAGE_FILE', 'Uploaded file is empty.');
  }

  if (buffer.byteLength > maxFileBytes) {
    throw new HttpRequestError(
      413,
      'ASSET_FILE_TOO_LARGE',
      `Image exceeds the maximum allowed file size of ${Math.round(maxFileBytes / (1024 * 1024))} MB.`
    );
  }

  const detectedMime = detectImageMagicMime(buffer);
  if (!detectedMime) {
    throw new HttpRequestError(
      400,
      'UNSUPPORTED_IMAGE_FORMAT',
      'File signature is unsupported or invalid. Only valid JPEG, PNG, WebP, and AVIF images are permitted.'
    );
  }

  if (params.expectedMimeType && params.expectedMimeType !== detectedMime) {
    throw new HttpRequestError(
      400,
      'MIME_SIGNATURE_MISMATCH',
      'Uploaded image contents do not match the declared image format.'
    );
  }

  const contentHash = crypto.createHash('sha256').update(buffer).digest('hex');

  try {
    const pipeline = sharp(buffer, {
      failOn: 'error',
      limitInputPixels: maxDimensionPx * maxDimensionPx,
    });

    const meta = await pipeline.metadata();

    const formatMatchesDetected =
      (detectedMime === 'image/jpeg' && meta.format === 'jpeg') ||
      (detectedMime === 'image/png' && meta.format === 'png') ||
      (detectedMime === 'image/webp' && meta.format === 'webp') ||
      (detectedMime === 'image/avif' && meta.format === 'heif' && meta.compression === 'av1');

    if (!formatMatchesDetected) {
      throw new HttpRequestError(
        400,
        'CORRUPT_OR_MISMATCHED_IMAGE',
        'Image decoder rejected the file or detected an unsupported codec.'
      );
    }

    const rawWidth = meta.width ?? 0;
    const rawHeight = meta.height ?? 0;
    if (rawWidth <= 0 || rawHeight <= 0) {
      throw new HttpRequestError(400, 'INVALID_IMAGE_DIMENSIONS', 'Could not determine valid image dimensions.');
    }

    if (rawWidth > maxDimensionPx || rawHeight > maxDimensionPx) {
      throw new HttpRequestError(
        400,
        'IMAGE_DIMENSIONS_EXCEEDED',
        `Image dimensions exceed maximum allowed ${maxDimensionPx}px.`
      );
    }

    // Apply EXIF orientation cleanly & omit .withMetadata() to strip GPS/camera EXIF completely
    const webResult = await sharp(buffer, { failOn: 'error', limitInputPixels: maxDimensionPx * maxDimensionPx })
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });

    const thumbBuffer = await sharp(buffer, { failOn: 'error', limitInputPixels: maxDimensionPx * maxDimensionPx })
      .rotate()
      .resize({ width: 400, height: 400, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();

    return {
      verifiedMimeType: detectedMime,
      actualFileBytes: buffer.byteLength,
      width: meta.orientation && meta.orientation >= 5 && meta.orientation <= 8 ? rawHeight : rawWidth,
      height: meta.orientation && meta.orientation >= 5 && meta.orientation <= 8 ? rawWidth : rawHeight,
      contentHash,
      webBuffer: webResult.data,
      webSizeBytes: webResult.data.byteLength,
      thumbBuffer,
      thumbSizeBytes: thumbBuffer.byteLength,
    };
  } catch (err: unknown) {
    if (err instanceof HttpRequestError) {
      throw err;
    }
    throw new HttpRequestError(
      400,
      'IMAGE_DECODE_FAILED',
      'Uploaded image could not be safely decoded or is corrupted.'
    );
  }
}
