import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { getAssetRepository } from '@/lib/assets';
import { apiError, HttpRequestError } from '@/lib/http';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const AssetIdSchema = z.string().uuid('Invalid asset identifier.');
const VariantSchema = z.enum(['web', 'thumb', 'original']).default('web');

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

    const rawVariant = req.nextUrl.searchParams.get('variant') ?? 'web';
    const parsedVariant = VariantSchema.safeParse(rawVariant);
    if (!parsedVariant.success) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Invalid asset content variant.');
    }

    const repo = await getAssetRepository(cookieContext.target);
    const { buffer, mimeType } = await repo.downloadAssetVariantBytes(
      user.id,
      parsedId.data,
      parsedVariant.data
    );

    const response = new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Content-Length': String(buffer.byteLength),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=300, must-revalidate',
        'Content-Disposition': 'inline',
      },
    });
    return cookieContext.applyToResponse(response);
  } catch (err: unknown) {
    return apiError(err, { route: '/api/assets/[assetId]/content', cookieContext });
  }
}
