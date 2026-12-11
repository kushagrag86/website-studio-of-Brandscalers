import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  EmailNotVerifiedError,
  getSharedLocalMemoryAuthStore,
  LOCAL_SESSION_COOKIE_NAME,
  requireAuthenticatedUser,
  setTestAuthVerifier,
  UnauthorizedError,
} from '../src/lib/auth';
import {
  getSharedLocalMemoryWorkspaceStore,
  isLocalMemoryPersistenceAuthorized,
  setTestWorkspaceRepository,
} from '../src/lib/persistence';
import * as supabaseServer from '../src/lib/supabase/server';
import { getSharedLocalRateLimitStore } from '../src/lib/rate-limit';
import { POST as signupRoute } from '../src/app/api/auth/signup/route';
import { POST as loginRoute } from '../src/app/api/auth/login/route';
import { POST as logoutRoute } from '../src/app/api/auth/logout/route';
import { POST as forgotRoute } from '../src/app/api/auth/forgot-password/route';
import { POST as resetRoute } from '../src/app/api/auth/reset-password/route';
import { GET as sessionRoute } from '../src/app/api/auth/session/route';
import { GET as callbackRoute } from '../src/app/auth/callback/route';

function makeJsonReq(url: string, body: unknown, cookie?: string) {
  return new NextRequest(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

function extractCookiePair(res: Response, cookieName: string): string | undefined {
  const setCookieHeader = res.headers.get('set-cookie');
  if (!setCookieHeader) return undefined;
  const match = setCookieHeader.match(new RegExp(`${cookieName}=([^;]+)`));
  return match ? `${cookieName}=${decodeURIComponent(match[1])}` : undefined;
}

describe('Phase 2: Authentication, Verification & Session Security', () => {
  beforeEach(() => {
    getSharedLocalMemoryAuthStore().clear();
    getSharedLocalMemoryWorkspaceStore().clear();
    getSharedLocalRateLimitStore().clear();
    setTestAuthVerifier(null);
    setTestWorkspaceRepository(null);
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    setTestAuthVerifier(null);
    setTestWorkspaceRepository(null);
    vi.restoreAllMocks();
  });

  it('rejects missing, tampered, and expired sessions with HTTP 401', async () => {
    const reqMissing = new NextRequest('http://localhost:3000/api/projects');
    await expect(requireAuthenticatedUser(reqMissing)).rejects.toThrow(UnauthorizedError);

    const reqTampered = new NextRequest('http://localhost:3000/api/projects', {
      headers: { cookie: `${LOCAL_SESSION_COOKIE_NAME}=fake-id.deadbeef` },
    });
    await expect(requireAuthenticatedUser(reqTampered)).rejects.toThrow(UnauthorizedError);

    const authStore = getSharedLocalMemoryAuthStore();
    const { userId } = await authStore.signup('expired@example.com', 'Password123!', {
      autoConfirmForTest: true,
    });
    const expiredCookie = authStore.createTestSessionForUser(userId, Date.now() - 10_000);
    const reqExpired = new NextRequest('http://localhost:3000/api/projects', {
      headers: { cookie: `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(expiredCookie)}` },
    });
    await expect(requireAuthenticatedUser(reqExpired)).rejects.toThrow(UnauthorizedError);
  });

  it('prevents unverified email accounts from signing in or entering workspace', async () => {
    const signupRes = await signupRoute(
      makeJsonReq('http://localhost:3000/api/auth/signup', {
        email: 'unverified@example.com',
        password: 'StrongPassword1!',
      })
    );
    expect(signupRes.status).toBe(200);
    const signupBody = await signupRes.json();
    expect(signupBody.requiresEmailConfirmation).toBe(true);
    expect(typeof signupBody.localVerificationPath).toBe('string');

    // Attempt login before verifying email
    const loginRes = await loginRoute(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'unverified@example.com',
        password: 'StrongPassword1!',
      })
    );
    expect(loginRes.status).toBe(403);
    const loginData = await loginRes.json();
    expect(loginData.code).toBe('EMAIL_NOT_VERIFIED');

    // Direct verification check for unverified cookie fails closed too
    const authStore = getSharedLocalMemoryAuthStore();
    const unverifiedUserRes = await authStore.signup('pending2@example.com', 'Password123!', {
      autoConfirmForTest: false,
    });
    const forgedSession = authStore.createTestSessionForUser(unverifiedUserRes.userId);
    const reqUnverified = new NextRequest('http://localhost:3000/api/projects', {
      headers: { cookie: `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(forgedSession)}` },
    });
    await expect(requireAuthenticatedUser(reqUnverified)).rejects.toThrow(EmailNotVerifiedError);

    // Confirm via callback -> receives verified cookie and 1,000 credits
    const callbackRes = await callbackRoute(
      new NextRequest(`http://localhost:3000${signupBody.localVerificationPath}`)
    );
    expect(callbackRes.status).toBe(307);
    const verifiedCookie = extractCookiePair(callbackRes, LOCAL_SESSION_COOKIE_NAME);
    expect(verifiedCookie).toBeDefined();

    const verifiedUser = await requireAuthenticatedUser(
      new NextRequest('http://localhost:3000/api/projects', {
        headers: { cookie: verifiedCookie! },
      })
    );
    expect(verifiedUser.email).toBe('unverified@example.com');
    expect(verifiedUser.emailVerified).toBe(true);
  });

  it('invalidates session cookie on logout and enforces generic anti-enumeration messages', async () => {
    const authStore = getSharedLocalMemoryAuthStore();
    await authStore.signup('member@example.com', 'SecretPass99!', { autoConfirmForTest: true });

    // Wrong password and unknown user yield identical 401 message
    const badPassRes = await loginRoute(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'member@example.com',
        password: 'WrongPassword!',
      })
    );
    const unknownUserRes = await loginRoute(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'nobody@example.com',
        password: 'WrongPassword!',
      })
    );
    expect(badPassRes.status).toBe(401);
    expect(unknownUserRes.status).toBe(401);
    expect((await badPassRes.json()).error).toBe((await unknownUserRes.json()).error);

    // Valid login sets cookie
    const okLogin = await loginRoute(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'member@example.com',
        password: 'SecretPass99!',
      })
    );
    expect(okLogin.status).toBe(200);
    const sessionCookie = extractCookiePair(okLogin, LOCAL_SESSION_COOKIE_NAME)!;
    expect(sessionCookie).toBeDefined();

    const sessionInfo = await sessionRoute(
      new NextRequest('http://localhost:3000/api/auth/session', {
        headers: { cookie: sessionCookie },
      })
    );
    const sessionJson = await sessionInfo.json();
    expect(sessionJson.authenticated).toBe(true);
    expect(sessionJson.credits).toBe(1000);

    // Logout revokes cookie server-side
    const outRes = await logoutRoute(
      new NextRequest('http://localhost:3000/api/auth/logout', {
        method: 'POST',
        headers: { cookie: sessionCookie },
      })
    );
    expect(outRes.status).toBe(200);

    // Replaying old session cookie must be rejected with 401
    await expect(
      requireAuthenticatedUser(
        new NextRequest('http://localhost:3000/api/projects', {
          headers: { cookie: sessionCookie },
        })
      )
    ).rejects.toThrow(UnauthorizedError);
  });

  it('never trusts client-supplied userId headers or parameters and completes password recovery safely', async () => {
    const authStore = getSharedLocalMemoryAuthStore();
    await authStore.signup('alice@example.com', 'OldPassword123!', { autoConfirmForTest: true });
    const bob = await authStore.signup('bob@example.com', 'BobPassword123!', {
      autoConfirmForTest: true,
    });

    // Alice has a pre-existing session before password recovery
    const alicePriorLogin = await loginRoute(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'alice@example.com',
        password: 'OldPassword123!',
      })
    );
    expect(alicePriorLogin.status).toBe(200);
    const aliceOldSessionCookie = extractCookiePair(alicePriorLogin, LOCAL_SESSION_COOKIE_NAME)!;

    // Forged x-user-id header without valid session must still fail with 401
    const spoofedReq = new NextRequest('http://localhost:3000/api/projects', {
      headers: { 'x-user-id': bob.userId },
    });
    await expect(requireAuthenticatedUser(spoofedReq)).rejects.toThrow(UnauthorizedError);

    // Forgot password returns identical 200 message for registered and unregistered emails
    const forgotUnknown = await forgotRoute(
      makeJsonReq('http://localhost:3000/api/auth/forgot-password', { email: 'missing@example.com' })
    );
    const forgotKnown = await forgotRoute(
      makeJsonReq('http://localhost:3000/api/auth/forgot-password', { email: 'alice@example.com' })
    );
    expect(forgotUnknown.status).toBe(200);
    expect(forgotKnown.status).toBe(200);
    const forgotKnownBody = await forgotKnown.json();
    expect((await forgotUnknown.json()).message).toBe(forgotKnownBody.message);

    // Callback rejects missing token safely and sanitizes open-redirect ?next=//evil.com even with valid token
    const missingTokenCallback = await callbackRoute(
      new NextRequest('http://localhost:3000/auth/callback?next=//evil.com')
    );
    expect(missingTokenCallback.headers.get('location')).toBe(
      'http://localhost:3000/?authError=verification_failed'
    );

    const openRedirectCheck = await authStore.signup('redirectcheck@example.com', 'Password123!');
    const openRedirectCallback = await callbackRoute(
      new NextRequest(
        `http://localhost:3000/auth/callback?local_token=${encodeURIComponent(
          openRedirectCheck.verificationToken!
        )}&purpose=verify&next=//evil.com`
      )
    );
    expect(openRedirectCallback.headers.get('location')).toBe('http://localhost:3000/');

    const recoveryCallback = await callbackRoute(
      new NextRequest(`http://localhost:3000${forgotKnownBody.localRecoveryPath}`)
    );
    expect(recoveryCallback.status).toBe(307);
    expect(recoveryCallback.headers.get('location')).toBe('http://localhost:3000/reset-password');
    const recoveryCookie = extractCookiePair(recoveryCallback, LOCAL_SESSION_COOKIE_NAME)!;

    // Update password using authenticated recovery session
    const updateRes = await resetRoute(
      makeJsonReq(
        'http://localhost:3000/api/auth/reset-password',
        { password: 'BrandNewPassword99!' },
        recoveryCookie
      )
    );
    expect(updateRes.status).toBe(200);

    // Pre-existing session created BEFORE recovery/reset MUST be revoked immediately
    await expect(
      requireAuthenticatedUser(
        new NextRequest('http://localhost:3000/api/projects', {
          headers: { cookie: aliceOldSessionCookie },
        })
      )
    ).rejects.toThrow(UnauthorizedError);

    // Rotated fresh session cookie returned by reset-password remains valid
    const rotatedCookie = extractCookiePair(updateRes, LOCAL_SESSION_COOKIE_NAME)!;
    const rotatedUser = await requireAuthenticatedUser(
      new NextRequest('http://localhost:3000/api/projects', {
        headers: { cookie: rotatedCookie },
      })
    );
    expect(rotatedUser.email).toBe('alice@example.com');

    // Old password rejected, new password succeeds
    const oldLogin = await loginRoute(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'alice@example.com',
        password: 'OldPassword123!',
      })
    );
    expect(oldLogin.status).toBe(401);

    const newLogin = await loginRoute(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'alice@example.com',
        password: 'BrandNewPassword99!',
      })
    );
    expect(newLogin.status).toBe(200);
  });

  it('forbids local memory auth/persistence in NODE_ENV=production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isLocalMemoryPersistenceAuthorized()).toBe(false);
    expect(() => setTestAuthVerifier(null)).toThrow(
      'Test auth verifier injection is forbidden in production.'
    );
  });

  it('propagates refreshed SSR session cookies when /api/auth/session encounters a downstream DB failure', async () => {
    vi.spyOn(supabaseServer, 'isSupabaseConfigured').mockReturnValue(true);
    vi.spyOn(supabaseServer, 'createSupabaseServerClient').mockImplementation(async (target) => {
      return {
        auth: {
          getUser: async () => {
            target?.setCookie?.('sb-session-token', 'rotated-session-jwt', {
              path: '/',
              sameSite: 'lax',
              httpOnly: true,
              secure: false,
            });
            return {
              data: {
                user: {
                  id: '22222222-2222-4222-8222-222222222222',
                  email: 'session-err@example.com',
                  email_confirmed_at: '2026-01-01T00:00:00Z',
                },
              },
              error: null,
            };
          },
        },
      } as any;
    });

    const baseRepo = getSharedLocalMemoryWorkspaceStore();
    const { HttpRequestError } = await import('../src/lib/http');
    setTestWorkspaceRepository({
      ...baseRepo,
      getCreditSummary: async () => {
        throw new HttpRequestError(503, 'CREDIT_SERVICE_UNAVAILABLE', 'Database offline.');
      },
    } as any);

    const res = await sessionRoute(new NextRequest('http://localhost:3000/api/auth/session'));
    expect(res.status).toBe(503);
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.includes('sb-session-token=rotated-session-jwt'))).toBe(true);
    expect(setCookies.every((c) => c.toLowerCase().includes('httponly'))).toBe(true);
    expect(res.headers.get('cache-control')).toBe(
      'private, no-cache, no-store, must-revalidate, max-age=0'
    );
  });
});
