import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { ASSET_CATEGORIES, getAssetRepository, toPublicAssetSummary } from '@/lib/assets';
import { apiError, apiSuccess, HttpRequestError, parseBoundedJson } from '@/lib/http';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const AssetIdSchema = z.string().uuid('Invalid asset identifier.');

const UpdateAssetSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).optional(),
    altText: z.string().trim().max(300).optional(),
    assetCategory: z.enum(ASSET_CATEGORIES).optional(),
    projectId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine(
    (obj) =>
      obj.displayName !== undefined ||
      obj.altText !== undefined ||
      obj.assetCategory !== undefined ||
      obj.projectId !== undefined,
    'At least one editable metadata field must be provided.'
  );

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ assetId: string }> }
) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'asset_read');

    const { assetId } = await context.params;
    const parsedId = AssetIdSchema.safeParse(assetId);
    if (!parsedId.success) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    const repo = await getAssetRepository(cookieContext.target);
    const asset = await repo.getAssetById(user.id, parsedId.data);
    if (!asset || asset.deletedAt !== null) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    let previews: { previewUrl?: string; thumbnailUrl?: string; previewExpiresAt?: string } | undefined;
    if (asset.processingStatus === 'ready') {
      const [webSigned, thumbSigned] = await Promise.all([
        repo.getSignedPreviewUrl(user.id, asset.id, 'web'),
        repo.getSignedPreviewUrl(user.id, asset.id, 'thumb'),
      ]);
      previews = {
        previewUrl: webSigned.url,
        thumbnailUrl: thumbSigned.url,
        previewExpiresAt: webSigned.expiresAt,
      };
    }

    const quota = await repo.getQuota(user.id);
    return cookieContext.applyToResponse(
      apiSuccess({
        asset: toPublicAssetSummary(asset, previews),
        quota,
      })
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/assets/[assetId]', cookieContext });
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ assetId: string }> }
) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'asset_write');

    const { assetId } = await context.params;
    const parsedId = AssetIdSchema.safeParse(assetId);
    if (!parsedId.success) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    const body = await parseBoundedJson(req, UpdateAssetSchema);
    const repo = await getAssetRepository(cookieContext.target);
    const updated = await repo.updateMetadata({
      ownerId: user.id,
      assetId: parsedId.data,
      displayName: body.displayName,
      altText: body.altText,
      assetCategory: body.assetCategory,
      projectId: body.projectId,
    });

    let previews: { previewUrl?: string; thumbnailUrl?: string; previewExpiresAt?: string } | undefined;
    if (updated.processingStatus === 'ready') {
      const thumbSigned = await repo.getSignedPreviewUrl(user.id, updated.id, 'thumb');
      previews = {
        previewUrl: thumbSigned.url,
        thumbnailUrl: thumbSigned.url,
        previewExpiresAt: thumbSigned.expiresAt,
      };
    }

    return cookieContext.applyToResponse(
      apiSuccess({
        asset: toPublicAssetSummary(updated, previews),
      })
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/assets/[assetId]', cookieContext });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ assetId: string }> }
) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'asset_write');

    const { assetId } = await context.params;
    const parsedId = AssetIdSchema.safeParse(assetId);
    if (!parsedId.success) {
      throw new HttpRequestError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    const repo = await getAssetRepository(cookieContext.target);
    const res = await repo.deleteOrArchiveAsset(user.id, parsedId.data);

    return cookieContext.applyToResponse(
      apiSuccess({
        action: res.action,
        referenced: res.referenced,
        assetId: res.assetId,
        quota: res.quota,
      })
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/assets/[assetId]', cookieContext });
  }
}
