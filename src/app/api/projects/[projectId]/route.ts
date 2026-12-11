import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { apiError, apiSuccess, HttpRequestError } from '@/lib/http';
import { getWorkspaceRepository } from '@/lib/persistence';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const ProjectIdSchema = z.string().uuid('Invalid project identifier.');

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
