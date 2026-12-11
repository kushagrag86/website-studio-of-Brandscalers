import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { BusinessProfileSchema } from '@/engine/schemas/business-profile';
import { generateWebsiteFromProfile } from '@/engine/generation/pipeline';
import { OverBudgetError } from '@/engine/generation/budget';
import { WebsiteDocument } from '@/engine/schemas/website-document';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { apiError, apiSuccess, HttpRequestError, parseBoundedJson } from '@/lib/http';
import { getWorkspaceRepository } from '@/lib/persistence';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const GenerateRequestSchema = z
  .object({
    profile: BusinessProfileSchema,
    projectId: z.string().uuid().optional(),
    projectName: z.string().trim().min(1).max(120).optional(),
    expectedActiveRevisionId: z.string().uuid().nullable().optional(),
  })
  .strict();

function sanitizeDocumentForCustomer(doc: WebsiteDocument): WebsiteDocument {
  return {
    ...doc,
    generation: {
      ...doc.generation,
      model: 'server-managed',
      actualCredits: doc.generation.isMocked ? 0 : 250,
      estimatedCredits: doc.generation.isMocked ? 0 : 250,
    },
  };
}

export async function POST(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'ai_build');

    const body = await parseBoundedJson(req, GenerateRequestSchema);
    const repo = await getWorkspaceRepository(cookieContext.target);

    if (body.projectId) {
      const existing = await repo.getProjectDetail(user.id, body.projectId);
      if (!existing) {
        throw new HttpRequestError(404, 'PROJECT_NOT_FOUND', 'Project not found.');
      }
    }

    // Phase 2 does NOT connect credit debits to generation yet (deferred to Phase 3).
    const result = await generateWebsiteFromProfile(body.profile);
    const safeDocument = sanitizeDocumentForCustomer(result.document);

    const targetProject = body.projectId
      ? (await repo.getProjectDetail(user.id, body.projectId))!.project
      : await repo.createProject({
          userId: user.id,
          name: body.projectName || body.profile.businessName,
          businessProfile: body.profile,
        });

    const savedRevision = await repo.createRevision({
      userId: user.id,
      projectId: targetProject.id,
      document: {
        ...safeDocument,
        projectId: targetProject.id,
      },
      changeSource: result.isMocked ? 'static_fallback' : 'ai_build',
      expectedActiveRevisionId: body.projectId ? body.expectedActiveRevisionId : undefined,
      businessProfile: body.profile,
    });

    const updatedDetail = await repo.getProjectDetail(user.id, targetProject.id);

    return cookieContext.applyToResponse(
      apiSuccess({
        project: updatedDetail?.project ?? targetProject,
        revision: savedRevision,
        document: savedRevision.document,
        plan: result.plan,
        isMocked: result.isMocked,
        warnings: result.warnings,
      })
    );
  } catch (err: unknown) {
    if (err instanceof OverBudgetError) {
      return cookieContext.applyToResponse(
        NextResponse.json(
          {
            success: false,
            error: 'Generation exceeded internal safety bounds.',
            code: err.code,
          },
          { status: 402 }
        )
      );
    }

    return apiError(err, { route: '/api/generate', cookieContext });
  }
}
