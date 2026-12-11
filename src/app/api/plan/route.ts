import { NextRequest } from 'next/server';
import { z } from 'zod';
import { BusinessProfileSchema } from '@/engine/schemas/business-profile';
import { GeminiProvider } from '@/engine/generation/gemini-provider';
import { FixtureProvider } from '@/engine/generation/fixture-provider';
import { UsageLedger } from '@/engine/generation/budget';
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

    const ledger = new UsageLedger(250);
    const gemini = new GeminiProvider();
    const provider = gemini.isAvailable ? gemini : new FixtureProvider();

    const plan = await provider.generatePlan(profile, ledger);

    return cookieContext.applyToResponse(
      apiSuccess({
        plan,
        isMocked: !gemini.isAvailable,
      })
    );
  } catch (err: unknown) {
    return apiError(err, { route: '/api/plan', cookieContext });
  }
}
