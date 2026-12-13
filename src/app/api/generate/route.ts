import { NextRequest } from 'next/server';
import { z } from 'zod';
import { BusinessProfileSchema } from '@/engine/schemas/business-profile';
import { runPhase3BuildGeneration } from '@/engine/generation/phase3-pipeline';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { apiError, apiSuccess, parseBoundedJson } from '@/lib/http';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const GenerateRequestSchema = z
  .object({
    profile: BusinessProfileSchema,
    projectId: z.string().uuid().optional(),
    projectName: z.string().trim().min(1).max(120).optional(),
    expectedActiveRevisionId: z.string().uuid().nullable().optional(),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
    mode: z.enum(['ai', 'static_fallback']).optional().default('ai'),
    allowStaticFallback: z.boolean().optional().default(false),
  })
  .strict();

export async function POST(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'ai_build');

    const body = await parseBoundedJson(req, GenerateRequestSchema);
    const headerIdempotencyKey = req.headers.get('idempotency-key')?.trim();
    const idempotencyKey =
      body.idempotencyKey ||
      (headerIdempotencyKey && headerIdempotencyKey.length >= 8 ? headerIdempotencyKey : undefined);

    const result = await runPhase3BuildGeneration({
      userId: user.id,
      profile: body.profile,
      projectId: body.projectId,
      projectName: body.projectName,
      expectedActiveRevisionId: body.expectedActiveRevisionId,
      idempotencyKey,
      mode: body.mode,
      allowStaticFallback: body.allowStaticFallback,
      cookieTarget: cookieContext.target,
    });

    return cookieContext.applyToResponse(
      apiSuccess({
        operationId: result.operationId,
        generationRunId: result.generationRunId,
        replayed: result.replayed,
        mode: result.mode,
        status: result.status,
        project: result.project,
        revision: result.revision,
        document: result.document,
        creditsCharged: result.creditsCharged,
        balance: result.balance,
        isMocked: false,
        warnings: result.warnings,
      })
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/generate', cookieContext });
  }
}
