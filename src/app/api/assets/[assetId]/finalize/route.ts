import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { getAssetRepository, toPublicAssetSummary } from '@/lib/assets';
import { apiError, apiSuccess, HttpRequestError } from '@/lib/http';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const AssetIdSchema = z.string().uuid('Invalid asset identifier.');

export async function POST(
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
    const finalized = await repo.finalizeUpload(user.id, parsedId.data);

    let signedThumb: { url: string; expiresAt: string } | undefined;
    try {
      signedThumb = await repo.getSignedPreviewUrl(user.id, finalized.asset.id, 'thumb');
    } catch {
      signedThumb = undefined;
    }

    return cookieContext.applyToResponse(
      apiSuccess({
        asset: toPublicAssetSummary(
          finalized.asset,
          signedThumb
            ? {
                thumbnailUrl: signedThumb.url,
                previewUrl: signedThumb.url,
                previewExpiresAt: signedThumb.expiresAt,
              }
            : undefined
        ),
        quota: finalized.quota,
        replayed: finalized.replayed,
        ...(finalized.duplicateOfAssetId
          ? { duplicateOfAssetId: finalized.duplicateOfAssetId }
          : {}),
      })
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/assets/[assetId]/finalize', cookieContext });
  }
}
