import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { ASSET_CATEGORIES, getAssetRepository } from '@/lib/assets';
import { apiError, apiSuccess, HttpRequestError } from '@/lib/http';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const QuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  scope: z.enum(['all', 'project', 'unassigned']).optional().default('all'),
  category: z.enum(['all', ...ASSET_CATEGORIES]).optional().default('all'),
  status: z.enum(['all', 'pending', 'processing', 'ready', 'failed']).optional().default('ready'),
  search: z.string().trim().max(100).optional(),
  sortBy: z.enum(['newest', 'oldest', 'name_asc', 'name_desc', 'size_desc']).optional().default('newest'),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(60).optional().default(24),
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export async function GET(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'asset_read');

    const rawParams = Object.fromEntries(req.nextUrl.searchParams.entries());
    const parsed = QuerySchema.safeParse(rawParams);
    if (!parsed.success) {
      throw new HttpRequestError(400, 'VALIDATION_ERROR', 'Invalid asset library query parameters.');
    }

    const repo = await getAssetRepository(cookieContext.target);
    const result = await repo.listAssets({
      ownerId: user.id,
      projectId: parsed.data.projectId ?? null,
      scope: parsed.data.scope,
      category: parsed.data.category,
      status: parsed.data.status,
      search: parsed.data.search,
      sortBy: parsed.data.sortBy,
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
      includeArchived: parsed.data.includeArchived,
    });

    return cookieContext.applyToResponse(
      apiSuccess({
        assets: result.assets,
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
        quota: result.quota,
      })
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/assets', cookieContext });
  }
}
