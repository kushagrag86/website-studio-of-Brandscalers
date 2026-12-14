import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ASSET_CATEGORIES,
  getAssetRepository,
  toPublicAssetSummary,
} from '@/lib/assets';
import { getAssetServerLimits } from '@/lib/assets/validation';
import { apiError, apiSuccess, parseBoundedJson } from '@/lib/http';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const RequestUploadUrlSchema = z
  .object({
    filename: z.string().trim().min(1, 'Filename is required').max(255),
    mimeType: z.enum(ALLOWED_IMAGE_MIME_TYPES),
    fileSizeBytes: z.number().int().positive('File size must be greater than zero.'),
    assetCategory: z.enum(ASSET_CATEGORIES).optional().default('photo'),
    projectId: z.string().uuid().nullable().optional(),
    displayName: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'asset_upload');

    const body = await parseBoundedJson(req, RequestUploadUrlSchema);
    const limits = getAssetServerLimits();
    const repo = await getAssetRepository(cookieContext.target);

    const reserved = await repo.reserveUpload({
      ownerId: user.id,
      projectId: body.projectId ?? null,
      originalFilename: body.filename,
      displayName: body.displayName,
      mimeType: body.mimeType,
      fileSizeBytes: body.fileSizeBytes,
      assetCategory: body.assetCategory,
      maxFileBytes: limits.maxFileBytes,
      quotaLimitBytes: limits.customerQuotaBytes,
    });

    return cookieContext.applyToResponse(
      apiSuccess(
        {
          asset: toPublicAssetSummary(reserved.asset),
          quota: reserved.quota,
          upload: {
            signedUrl: reserved.signedUploadUrl,
            token: reserved.signedUploadToken,
            expiresAt: reserved.asset.reservationExpiresAt,
          },
        },
        201
      )
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/assets/upload-url', cookieContext });
  }
}
