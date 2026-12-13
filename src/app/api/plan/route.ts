import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { BusinessProfileSchema } from '@/engine/schemas/business-profile';
import { SitePlanSchema } from '@/engine/schemas/site-plan';
import { resolveStageModelAssignment } from '@/engine/generation/model-routing';
import { normalizeSitePlanSectionIds } from '@/engine/generation/schemas';
import { executeStageWithRetry } from '@/engine/generation/retry-policy';
import { authenticateRequest, createRequestCookieContext } from '@/lib/auth';
import { apiError, apiSuccess, parseBoundedJson } from '@/lib/http';
import { enforceUserRateLimit } from '@/lib/rate-limit';

const PlanRequestSchema = z.union([
  z.object({ profile: BusinessProfileSchema }).strict(),
  BusinessProfileSchema,
]);

export async function POST(req: NextRequest) {
  const cookieContext = createRequestCookieContext(req);
  try {
    const { user } = await authenticateRequest(req, cookieContext);
    await enforceUserRateLimit(user.id, 'ai_plan');

    const body = await parseBoundedJson(req, PlanRequestSchema);
    const profile = 'profile' in body ? body.profile : body;
    const assignment = resolveStageModelAssignment('stage3_site_planning');

    const result = await executeStageWithRetry({
      logicalRequestId: randomUUID(),
      stage: 'stage3_site_planning',
      modelId: assignment.modelId!,
      thinkingLevel: assignment.thinkingLevel!,
      systemInstruction: `You are planning a business website architecture. Return JSON matching SitePlanSchema with schemaVersion '1.0', mandatory pages (home, about, services, contact), and unique section IDs.`,
      prompt: JSON.stringify({ profile }),
      parseAndValidate: (rawJson) => normalizeSitePlanSectionIds(SitePlanSchema.parse(rawJson)),
    });

    return cookieContext.applyToResponse(
      apiSuccess({
        plan: result.parsed,
        isMocked: false,
      })
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/plan', cookieContext });
  }
}
