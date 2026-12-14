import { NextRequest } from 'next/server';
import { z } from 'zod';
import {
  BusinessProfileSchema,
  extractAssetIdsFromBusinessProfile,
} from '@/engine/schemas/business-profile';
import {
  extractAssetIdsFromWebsiteDocument,
} from '@/engine/schemas/website-document';
import { getAssetRepository } from '@/lib/assets';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { apiError, apiSuccess, HttpRequestError, parseBoundedJson } from '@/lib/http';
import { getWorkspaceRepository } from '@/lib/persistence';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const ProjectIdSchema = z.string().uuid('Invalid project identifier.');

const UpdateProjectProfileRequestSchema = z
  .object({
    businessProfile: BusinessProfileSchema,
    name: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'project_read');

    const { projectId } = await context.params;
    const parsedId = ProjectIdSchema.safeParse(projectId);
    if (!parsedId.success) {
      throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }

    const repo = await getWorkspaceRepository(cookieContext.target);
    const detail = await repo.getProjectDetail(user.id, parsedId.data);
    if (!detail) {
      throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }

    return cookieContext.applyToResponse(
      apiSuccess({
        project: detail.project,
        activeRevision: detail.activeRevision,
        revisions: detail.revisions,
      })
    );
  } catch (err) {
    return apiError(err, { route: '/api/projects/[projectId]', cookieContext });
  }
}

export async function PATCH(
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

    const body = await parseBoundedJson(req, UpdateProjectProfileRequestSchema);
    const repo = await getWorkspaceRepository(cookieContext.target);
    const assetIds = extractAssetIdsFromBusinessProfile(body.businessProfile);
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
      ]);
      const assetRepo = await getAssetRepository(cookieContext.target);
      await assetRepo.verifyAssetsOwnedAndReady(user.id, assetIds, {
        allowedArchivedIds,
      });
    }
    const project = await repo.updateProjectProfile({
      userId: user.id,
      projectId: parsedId.data,
      businessProfile: body.businessProfile,
      name: body.name,
    });

    return cookieContext.applyToResponse(apiSuccess({ project }));
  } catch (err) {
    return apiError(err, { route: '/api/projects/[projectId]', cookieContext });
  }
}
