import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireAuthenticatedUser } from '@/lib/auth';
import { apiError, apiSuccess, HttpRequestError } from '@/lib/http';
import { getWorkspaceRepository } from '@/lib/persistence';
import { enforceUserRateLimit } from '@/lib/rate-limit';
import { parseCookieHeader } from '@/lib/supabase/server';

const ProjectIdSchema = z.string().uuid('Invalid project identifier.');

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const user = await requireAuthenticatedUser(req);
    await enforceUserRateLimit(user.id, 'project_read');

    const { projectId } = await context.params;
    const parsedId = ProjectIdSchema.safeParse(projectId);
    if (!parsedId.success) {
      throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }

    const repo = await getWorkspaceRepository({
      getAllCookies: () => parseCookieHeader(req.headers.get('cookie')),
    });
    const detail = await repo.getProjectDetail(user.id, parsedId.data);
    if (!detail) {
      throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
    }

    return apiSuccess({
      project: detail.project,
      activeRevision: detail.activeRevision,
      revisions: detail.revisions,
    });
  } catch (err) {
    return apiError(err, { route: '/api/projects/[projectId]' });
  }
}
