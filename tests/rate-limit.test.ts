import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  enforceIpRateLimit,
  enforceRateLimit,
  enforceUserRateLimit,
  extractTrustedClientIp,
  hashClientIp,
  LocalMemoryRateLimitStore,
  RateLimitExceededError,
  setTestRateLimitStore,
} from '../src/lib/rate-limit';

describe('Phase 2: Server-Side Rate Limiting & Abuse Prevention', () => {
  let store: LocalMemoryRateLimitStore;

  beforeEach(() => {
    store = new LocalMemoryRateLimitStore();
    setTestRateLimitStore(store);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    setTestRateLimitStore(null);
  });

  it('allows requests within configured policy and returns HTTP 429 with Retry-After once exceeded', async () => {
    for (let i = 0; i < 5; i += 1) {
      const decision = await enforceUserRateLimit('user-1', 'ai_build');
      expect(decision.allowed).toBe(true);
      expect(decision.remaining).toBe(4 - i);
    }

    await expect(enforceUserRateLimit('user-1', 'ai_build')).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMIT_EXCEEDED',
      headers: expect.objectContaining({
        'Retry-After': expect.any(String),
      }),
    });
  });

  it('prevents concurrent burst requests from bypassing the limit and isolates different users', async () => {
    const outcomes = await Promise.allSettled(
      Array.from({ length: 12 }, () => enforceUserRateLimit('burst-user', 'ai_build'))
    );

    const allowedCount = outcomes.filter((o) => o.status === 'fulfilled').length;
    const blockedCount = outcomes.filter(
      (o) => o.status === 'rejected' && o.reason instanceof RateLimitExceededError
    ).length;

    expect(allowedCount).toBe(5);
    expect(blockedCount).toBe(7);

    // Independent user still has full quota
    const otherUserDecision = await enforceUserRateLimit('other-user', 'ai_build');
    expect(otherUserDecision.allowed).toBe(true);
    expect(otherUserDecision.remaining).toBe(4);
  });

  it('ignores client-spoofed IP headers outside trusted platforms and hashes Vercel IPs with HMAC', async () => {
    const reqSpoofedDirect = new NextRequest('http://localhost:3000/api/auth/login', {
      headers: {
        'x-forwarded-for': '198.51.100.99',
        'cf-connecting-ip': '203.0.113.77',
        'x-vercel-forwarded-for': '203.0.113.10',
      },
    });
    // Outside Vercel (or unconfigured proxy), all client-supplied forwarded headers must be ignored
    expect(extractTrustedClientIp(reqSpoofedDirect)).toBe('unknown-client');

    vi.stubEnv('VERCEL', '1');
    // On Vercel Edge, ONLY x-vercel-forwarded-for is trusted; x-forwarded-for / cf-connecting-ip are ignored
    expect(extractTrustedClientIp(reqSpoofedDirect)).toBe('203.0.113.10');

    const reqSpoofedCfOnVercel = new NextRequest('http://localhost:3000/api/auth/login', {
      headers: {
        'cf-connecting-ip': '203.0.113.77',
      },
    });
    expect(extractTrustedClientIp(reqSpoofedCfOnVercel)).toBe('unknown-client');

    const digest = hashClientIp('203.0.113.10');
    expect(digest).not.toContain('203.0.113.10');
    expect(digest.length).toBeGreaterThanOrEqual(16);

    for (let i = 0; i < 3; i += 1) {
      await enforceIpRateLimit(reqSpoofedDirect, 'auth_ip', 'login');
    }
    const reqCustom = new NextRequest('http://localhost:3000/api/auth/login', {
      headers: { 'x-vercel-forwarded-for': '203.0.113.10' },
    });
    const decision = await enforceIpRateLimit(reqCustom, 'auth_ip', 'login');
    expect(decision.remaining).toBe(20 - 4);
  });

  it('fails closed in NODE_ENV=production if persistent rate-limit backend is unavailable', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(
      enforceRateLimit({ policyName: 'ai_build', subjectKey: 'user:prod-user' })
    ).rejects.toMatchObject({
      status: 503,
      code: 'RATE_LIMIT_UNAVAILABLE',
    });
  });
});
