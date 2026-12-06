import crypto from 'crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { getServerEnv } from '@/lib/env';
import { HttpRequestError } from '@/lib/http';
import {
  getSharedLocalMemoryWorkspaceStore,
  getWorkspaceRepository,
  isLocalMemoryPersistenceAuthorized,
} from '@/lib/persistence';
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
  parseCookieHeader,
  type CookieAdapterTarget,
} from '@/lib/supabase/server';
import { getAuthCookieOptions } from '@/lib/supabase/cookie-options';

export interface AuthenticatedUser {
  id: string;
  email: string;
  emailVerified: boolean;
}

export class UnauthorizedError extends HttpRequestError {
  constructor(message = 'Authentication is required.') {
    super(401, 'UNAUTHORIZED', message);
    this.name = 'UnauthorizedError';
  }
}

export class EmailNotVerifiedError extends HttpRequestError {
  constructor() {
    super(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email address before accessing your workspace.');
    this.name = 'EmailNotVerifiedError';
  }
}

export const LOCAL_SESSION_COOKIE_NAME = 'ws_local_session';
const LOCAL_SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const LOCAL_VERIFY_TOKEN_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours
const LOCAL_RESET_TOKEN_TTL_MS = 1000 * 60 * 60; // 1 hour

interface LocalUserRecord {
  id: string;
  email: string;
  passwordSalt: string;
  passwordHash: string;
  emailVerified: boolean;
  createdAt: string;
}

interface LocalSessionRecord {
  sessionId: string;
  userId: string;
  expiresAtMs: number;
  revoked: boolean;
}

interface LocalActionTokenRecord {
  token: string;
  userId: string;
  purpose: 'verify_email' | 'password_reset';
  expiresAtMs: number;
  used: boolean;
}

function hashPasswordScrypt(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function constantTimeEqualsHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Deterministic in-memory Auth & Session backend strictly for offline tests and explicit local dev mode.
 * Never permitted in NODE_ENV=production.
 */
export class LocalMemoryAuthStore {
  private readonly usersByEmail = new Map<string, LocalUserRecord>();
  private readonly usersById = new Map<string, LocalUserRecord>();
  private readonly sessions = new Map<string, LocalSessionRecord>();
  private readonly actionTokens = new Map<string, LocalActionTokenRecord>();
  private readonly signingSecret = crypto.randomBytes(32).toString('hex');

  clear(): void {
    this.usersByEmail.clear();
    this.usersById.clear();
    this.sessions.clear();
    this.actionTokens.clear();
  }

  private signSessionId(sessionId: string): string {
    const sig = crypto.createHmac('sha256', this.signingSecret).update(sessionId).digest('hex');
    return `${sessionId}.${sig}`;
  }

  private verifySignedSessionCookie(cookieValue: string): string | null {
    const dotIdx = cookieValue.indexOf('.');
    if (dotIdx <= 0) return null;
    const sessionId = cookieValue.slice(0, dotIdx);
    const sig = cookieValue.slice(dotIdx + 1);
    const expected = crypto.createHmac('sha256', this.signingSecret).update(sessionId).digest('hex');
    if (!constantTimeEqualsHex(sig, expected)) {
      return null;
    }
    return sessionId;
  }

  async signup(email: string, password: string, options?: { autoConfirmForTest?: boolean }): Promise<{
    userId: string;
    verificationToken?: string;
    alreadyRegistered: boolean;
    requiresEmailConfirmation: boolean;
  }> {
    const normalizedEmail = email.trim().toLowerCase();
    const existing = this.usersByEmail.get(normalizedEmail);
    if (existing) {
      return {
        userId: existing.id,
        alreadyRegistered: true,
        requiresEmailConfirmation: true,
      };
    }

    const userId = crypto.randomUUID();
    const salt = crypto.randomBytes(16).toString('hex');
    const user: LocalUserRecord = {
      id: userId,
      email: normalizedEmail,
      passwordSalt: salt,
      passwordHash: hashPasswordScrypt(password, salt),
      emailVerified: Boolean(options?.autoConfirmForTest),
      createdAt: new Date().toISOString(),
    };

    // Provision 1,000 initial credits atomically with user creation (fails cleanly if store throws)
    const store = getSharedLocalMemoryWorkspaceStore();
    await store.provisionInitialCredits(userId);

    this.usersByEmail.set(normalizedEmail, user);
    this.usersById.set(userId, user);

    let verificationToken: string | undefined;
    if (!user.emailVerified) {
      verificationToken = crypto.randomBytes(24).toString('hex');
      this.actionTokens.set(verificationToken, {
        token: verificationToken,
        userId,
        purpose: 'verify_email',
        expiresAtMs: Date.now() + LOCAL_VERIFY_TOKEN_TTL_MS,
        used: false,
      });
    }

    return {
      userId,
      verificationToken,
      alreadyRegistered: false,
      requiresEmailConfirmation: !user.emailVerified,
    };
  }

  login(email: string, password: string): { user: AuthenticatedUser; cookieValue: string } {
    const normalizedEmail = email.trim().toLowerCase();
    const user = this.usersByEmail.get(normalizedEmail);
    if (!user) {
      throw new UnauthorizedError('Invalid email or password.');
    }

    const candidateHash = hashPasswordScrypt(password, user.passwordSalt);
    if (!constantTimeEqualsHex(candidateHash, user.passwordHash)) {
      throw new UnauthorizedError('Invalid email or password.');
    }

    if (!user.emailVerified) {
      throw new EmailNotVerifiedError();
    }

    const sessionId = crypto.randomUUID();
    this.sessions.set(sessionId, {
      sessionId,
      userId: user.id,
      expiresAtMs: Date.now() + LOCAL_SESSION_TTL_MS,
      revoked: false,
    });

    return {
      user: {
        id: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
      },
      cookieValue: this.signSessionId(sessionId),
    };
  }

  createTestSessionForUser(userId: string, expiresAtMs?: number): string {
    const user = this.usersById.get(userId);
    if (!user) {
      throw new Error('Test user does not exist.');
    }
    const sessionId = crypto.randomUUID();
    this.sessions.set(sessionId, {
      sessionId,
      userId: user.id,
      expiresAtMs: expiresAtMs ?? Date.now() + LOCAL_SESSION_TTL_MS,
      revoked: false,
    });
    return this.signSessionId(sessionId);
  }

  getVerifiedUserFromCookie(cookieValue: string | undefined): AuthenticatedUser {
    if (!cookieValue) {
      throw new UnauthorizedError('Authentication is required.');
    }
    const sessionId = this.verifySignedSessionCookie(cookieValue);
    if (!sessionId) {
      throw new UnauthorizedError('Invalid or tampered session.');
    }
    const session = this.sessions.get(sessionId);
    if (!session || session.revoked || session.expiresAtMs <= Date.now()) {
      throw new UnauthorizedError('Session has expired or been revoked.');
    }
    const user = this.usersById.get(session.userId);
    if (!user) {
      throw new UnauthorizedError('User session is no longer valid.');
    }
    if (!user.emailVerified) {
      throw new EmailNotVerifiedError();
    }
    return {
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
    };
  }

  logoutCookie(cookieValue: string | undefined): void {
    if (!cookieValue) return;
    const sessionId = this.verifySignedSessionCookie(cookieValue);
    if (!sessionId) return;
    const session = this.sessions.get(sessionId);
    if (session) {
      session.revoked = true;
      this.sessions.set(sessionId, session);
    }
  }

  confirmEmailByToken(token: string): { user: AuthenticatedUser; cookieValue: string } {
    const record = this.actionTokens.get(token);
    if (!record || record.purpose !== 'verify_email' || record.used || record.expiresAtMs <= Date.now()) {
      throw new UnauthorizedError('Verification link is invalid or has expired.');
    }
    const user = this.usersById.get(record.userId);
    if (!user) {
      throw new UnauthorizedError('Verification link is invalid.');
    }
    record.used = true;
    user.emailVerified = true;
    this.usersById.set(user.id, user);
    this.usersByEmail.set(user.email, user);

    const sessionId = crypto.randomUUID();
    this.sessions.set(sessionId, {
      sessionId,
      userId: user.id,
      expiresAtMs: Date.now() + LOCAL_SESSION_TTL_MS,
      revoked: false,
    });
    return {
      user: { id: user.id, email: user.email, emailVerified: true },
      cookieValue: this.signSessionId(sessionId),
    };
  }

  requestPasswordReset(email: string): { resetToken?: string } {
    const user = this.usersByEmail.get(email.trim().toLowerCase());
    if (!user) {
      return {};
    }
    const token = crypto.randomBytes(24).toString('hex');
    this.actionTokens.set(token, {
      token,
      userId: user.id,
      purpose: 'password_reset',
      expiresAtMs: Date.now() + LOCAL_RESET_TOKEN_TTL_MS,
      used: false,
    });
    return { resetToken: token };
  }

  consumePasswordResetToken(token: string): { user: AuthenticatedUser; cookieValue: string } {
    const record = this.actionTokens.get(token);
    if (!record || record.purpose !== 'password_reset' || record.used || record.expiresAtMs <= Date.now()) {
      throw new UnauthorizedError('Password recovery link is invalid or has expired.');
    }
    const user = this.usersById.get(record.userId);
    if (!user) {
      throw new UnauthorizedError('Password recovery link is invalid.');
    }
    record.used = true;
    user.emailVerified = true; // Clicking recovery email proves mailbox ownership

    const sessionId = crypto.randomUUID();
    this.sessions.set(sessionId, {
      sessionId,
      userId: user.id,
      expiresAtMs: Date.now() + LOCAL_SESSION_TTL_MS,
      revoked: false,
    });
    return {
      user: { id: user.id, email: user.email, emailVerified: true },
      cookieValue: this.signSessionId(sessionId),
    };
  }

  updatePasswordForUser(userId: string, newPassword: string): void {
    const user = this.usersById.get(userId);
    if (!user) {
      throw new UnauthorizedError('Authentication is required.');
    }
    const salt = crypto.randomBytes(16).toString('hex');
    user.passwordSalt = salt;
    user.passwordHash = hashPasswordScrypt(newPassword, salt);
    this.usersById.set(user.id, user);
    this.usersByEmail.set(user.email, user);
  }
}

const sharedLocalAuthStore = new LocalMemoryAuthStore();
let injectedAuthVerifier:
  | ((req?: Request | NextRequest) => Promise<AuthenticatedUser>)
  | null = null;

export function setTestAuthVerifier(
  verifier: ((req?: Request | NextRequest) => Promise<AuthenticatedUser>) | null
): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Test auth verifier injection is forbidden in production.');
  }
  injectedAuthVerifier = verifier;
}

export function getSharedLocalMemoryAuthStore(): LocalMemoryAuthStore {
  if (!isLocalMemoryPersistenceAuthorized()) {
    throw new HttpRequestError(
      503,
      'AUTH_UNAVAILABLE',
      'Local memory authentication is not permitted in this environment.'
    );
  }
  return sharedLocalAuthStore;
}

export function createCookieTargetForResponse(
  req: Request | NextRequest,
  resHeadersOut: { setCookies: Array<{ name: string; value: string; options: ReturnType<typeof getAuthCookieOptions> }>; headers: Record<string, string> }
): CookieAdapterTarget {
  const parsed = parseCookieHeader(req.headers.get('cookie'));
  return {
    getAllCookies: () => parsed,
    setCookie: (name, value, options) => {
      resHeadersOut.setCookies.push({ name, value, options });
    },
    setHeader: (key, value) => {
      resHeadersOut.headers[key] = value;
    },
  };
}

export function applyCookieTargetToNextResponse(
  response: NextResponse,
  resHeadersOut: { setCookies: Array<{ name: string; value: string; options: ReturnType<typeof getAuthCookieOptions> }>; headers: Record<string, string> }
): NextResponse {
  for (const c of resHeadersOut.setCookies) {
    response.cookies.set(c.name, c.value, c.options);
  }
  for (const [k, v] of Object.entries(resHeadersOut.headers)) {
    response.headers.set(k, v);
  }
  return response;
}

export function applyLocalSessionCookie(response: NextResponse, cookieValue: string): void {
  const env = getServerEnv();
  response.cookies.set(LOCAL_SESSION_COOKIE_NAME, cookieValue, {
    ...getAuthCookieOptions(env.NODE_ENV === 'production'),
    httpOnly: true,
  });
  response.headers.set('Cache-Control', 'private, no-cache, no-store, must-revalidate, max-age=0');
}

export function clearLocalSessionCookie(response: NextResponse): void {
  const env = getServerEnv();
  response.cookies.set(LOCAL_SESSION_COOKIE_NAME, '', {
    ...getAuthCookieOptions(env.NODE_ENV === 'production'),
    httpOnly: true,
    maxAge: 0,
  });
  response.headers.set('Cache-Control', 'private, no-cache, no-store, must-revalidate, max-age=0');
}

export async function readCookieValue(req: Request | NextRequest | undefined, name: string): Promise<string | undefined> {
  if (req) {
    const entries = parseCookieHeader(req.headers.get('cookie'));
    return entries.find((entry) => entry.name === name)?.value;
  }
  const cookieStore = await cookies();
  return cookieStore.get(name)?.value;
}

/**
 * Verifies the authenticated customer strictly server-side using Supabase Auth (`auth.getUser()`).
 * Rejects missing, invalid, expired, or unverified sessions with HTTP 401/403.
 * Never accepts client-supplied userId fields as proof of identity.
 */
export async function requireAuthenticatedUser(req?: Request | NextRequest): Promise<AuthenticatedUser> {
  const env = getServerEnv();

  if (env.NODE_ENV !== 'production' && injectedAuthVerifier) {
    return injectedAuthVerifier(req);
  }

  if (isSupabaseConfigured()) {
    const target: CookieAdapterTarget | undefined = req
      ? {
          getAllCookies: () => parseCookieHeader(req.headers.get('cookie')),
        }
      : undefined;

    const supabase = await createSupabaseServerClient(target);
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      throw new UnauthorizedError('Authentication is required.');
    }

    const emailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
    if (!emailVerified) {
      throw new EmailNotVerifiedError();
    }

    return {
      id: user.id,
      email: user.email ?? '',
      emailVerified: true,
    };
  }

  if (env.NODE_ENV !== 'production' && isLocalMemoryPersistenceAuthorized()) {
    const cookieVal = await readCookieValue(req, LOCAL_SESSION_COOKIE_NAME);
    return sharedLocalAuthStore.getVerifiedUserFromCookie(cookieVal);
  }

  throw new UnauthorizedError('Authentication service is unavailable.');
}

/**
 * Ensures the verified customer has an idempotently provisioned initial credit account (1,000 credits max once).
 */
export async function ensureVerifiedCustomerAccount(
  user: AuthenticatedUser,
  cookieTarget?: CookieAdapterTarget
): Promise<void> {
  const repo = await getWorkspaceRepository(cookieTarget);
  const summary = await repo.getCreditSummary(user.id);
  if (!summary.account) {
    await repo.provisionInitialCredits(user.id);
  }
}

export function getTrustedAppOrigin(req: Request | NextRequest): string {
  const url = new URL(req.url);
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  return url.origin;
}
