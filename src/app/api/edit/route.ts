import { NextRequest } from 'next/server';
import { z } from 'zod';
import { runPhase3AiEdit } from '@/engine/generation/phase3-pipeline';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { apiError, apiSuccess, parseBoundedJson } from '@/lib/http';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const AiEditRequestSchema = z
  .object({
    projectId: z.string().uuid(),
    pageSlug: z.string().regex(/^[a-z0-9-]+$/),
    sectionId: z.string().trim().min(1).max(120),
    instruction: z.string().trim().min(3).max(1000),
    expectedActiveRevisionId: z.string().uuid().nullable().optional(),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'ai_edit');

    const body = await parseBoundedJson(req, AiEditRequestSchema);
    const headerIdempotencyKey = req.headers.get('idempotency-key')?.trim();
    const idempotencyKey =
      body.idempotencyKey ||
      (headerIdempotencyKey && headerIdempotencyKey.length >= 8 ? headerIdempotencyKey : undefined);

    const result = await runPhase3AiEdit({
      userId: user.id,
      projectId: body.projectId,
      pageSlug: body.pageSlug,
      sectionId: body.sectionId,
      instruction: body.instruction,
      expectedActiveRevisionId: body.expectedActiveRevisionId,
      idempotencyKey,
      cookieTarget: cookieContext.target,
    });

    return cookieContext.applyToResponse(
      apiSuccess({
        operationId: result.operationId,
        generationRunId: result.generationRunId,
        replayed: result.replayed,
        status: result.status,
        project: result.project,
        revision: result.revision,
        document: result.document,
        editedSectionId: result.editedSectionId,
        editSummary: result.editSummary,
        creditsCharged: result.creditsCharged,
        balance: result.balance,
      })
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/edit', cookieContext });
  }
}
