import { NextRequest } from 'next/server';
import { z } from 'zod';
import { BusinessProfileSchema } from '@/engine/schemas/business-profile';
import { WebsiteDocumentSchema } from '@/engine/schemas/website-document';
import { requireAuthenticatedUser } from '@/lib/auth';
import { apiError, apiSuccess, parseBoundedJson } from '@/lib/http';
import { getWorkspaceRepository } from '@/lib/persistence';
import { enforceUserRateLimit } from '@/lib/rate-limit';
import { parseCookieHeader } from '@/lib/supabase/server';

const CreateProjectBodySchema = z
  .object({
    name: z.string().trim().min(1, 'Project name is required.').max(120),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must contain lowercase letters, numbers, and hyphens.')
      .min(2)
      .max(80)
      .optional(),
    businessProfile: BusinessProfileSchema.nullable().optional(),
    initialDocument: WebsiteDocumentSchema.optional(),
    changeSource: z.enum(['ai_build', 'ai_edit', 'manual_edit', 'static_fallback', 'restore']).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser(req);
    await enforceUserRateLimit(user.id, 'project_read');

    const repo = await getWorkspaceRepository({
      getAllCookies: () => parseCookieHeader(req.headers.get('cookie')),
    });
    const projects = await repo.listProjects(user.id);

    return apiSuccess({ projects });
  } catch (err) {
    return apiError(err, { route: '/api/projects' });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthenticatedUser(req);
    await enforceUserRateLimit(user.id, 'project_write');

    const body = await parseBoundedJson(req, CreateProjectBodySchema);
    const repo = await getWorkspaceRepository({
      getAllCookies: () => parseCookieHeader(req.headers.get('cookie')),
    });

    const project = await repo.createProject({
      userId: user.id,
      name: body.name,
      slug: body.slug,
      businessProfile: body.businessProfile ?? null,
    });

    let activeRevision = null;
    if (body.initialDocument) {
      activeRevision = await repo.createRevision({
        userId: user.id,
        projectId: project.id,
        document: {
          ...body.initialDocument,
          projectId: project.id,
          generation: {
            ...body.initialDocument.generation,
            model: 'server-managed',
          },
        },
        changeSource: body.changeSource ?? 'manual_edit',
        businessProfile: body.businessProfile ?? null,
      });
    }

    const detail = await repo.getProjectDetail(user.id, project.id);

    return apiSuccess(
      {
        project: detail?.project ?? project,
        activeRevision: detail?.activeRevision ?? activeRevision,
      },
      201
    );
  } catch (err) {
    return apiError(err, { route: '/api/projects' });
  }
}
