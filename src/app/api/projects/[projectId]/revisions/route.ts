import { NextRequest } from 'next/server';
import { z } from 'zod';
import {
  BusinessProfileSchema,
  extractAssetIdsFromBusinessProfile,
} from '@/engine/schemas/business-profile';
import {
  extractAssetIdsFromWebsiteDocument,
  WebsiteDocumentSchema,
} from '@/engine/schemas/website-document';
import { getAssetRepository } from '@/lib/assets';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { apiError, apiSuccess, HttpRequestError, parseBoundedJson } from '@/lib/http';
import { getWorkspaceRepository } from '@/lib/persistence';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const ProjectIdSchema = z.string().uuid('Invalid project identifier.');

const CreateRevisionBodySchema = z
  .object({
    document: WebsiteDocumentSchema,
    changeSource: z.enum(['ai_build', 'ai_edit', 'manual_edit', 'static_fallback', 'restore']).default('manual_edit'),
    expectedActiveRevisionId: z.string().uuid().nullable().optional(),
    businessProfile: BusinessProfileSchema.nullable().optional(),
  })
  .strict();

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'project_write');

    const { projectId } = await context.params;
    const parsedId = ProjectIdSchema.safeParse(projectId);
    if (!parsedId.success) {
      throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }

    const body = await parseBoundedJson(req, CreateRevisionBodySchema);
    const repo = await getWorkspaceRepository(cookieContext.target);

    const sanitizedDoc = {
      ...body.document,
      projectId: parsedId.data,
      generation: {
        ...body.document.generation,
        model: 'server-managed',
      },
    };

    const assetIds = Array.from(
      new Set([
        ...extractAssetIdsFromWebsiteDocument(sanitizedDoc),
        ...extractAssetIdsFromBusinessProfile(body.businessProfile),
      ])
    );
    if (assetIds.length > 0) {
      const existingDetail = await repo.getProjectDetail(user.id, parsedId.data);
      if (!existingDetail) {
        throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
      const allowedArchivedIds = new Set<string>([
        ...extractAssetIdsFromBusinessProfile(existingDetail.project.businessProfile),
        ...(existingDetail.activeRevision
          ? extractAssetIdsFromWebsiteDocument(existingDetail.activeRevision.document)
          : []),
        ...(body.changeSource === 'restore'
          ? existingDetail.revisions.flatMap((rev) =>
              extractAssetIdsFromWebsiteDocument(rev.document)
            )
          : []),
      ]);
      const assetRepo = await getAssetRepository(cookieContext.target);
      await assetRepo.verifyAssetsOwnedAndReady(user.id, assetIds, {
        allowedArchivedIds,
      });
    }

    const revision = await repo.createRevision({
      userId: user.id,
      projectId: parsedId.data,
      document: sanitizedDoc,
      changeSource: body.changeSource,
      expectedActiveRevisionId: body.expectedActiveRevisionId,
      businessProfile: body.businessProfile,
    });

    const detail = await repo.getProjectDetail(user.id, parsedId.data);

    return cookieContext.applyToResponse(
      apiSuccess(
        {
          project: detail?.project ?? null,
          revision,
        },
        201
      )
    );
  } catch (err) {
    return apiError(err, { route: '/api/projects/[projectId]/revisions', cookieContext });
  }
}
