import { describe, it, expect, afterEach } from 'vitest';
import {
  validateServerEnv,
  getPublicEnvSummary,
  EnvConfigurationError,
} from '../src/lib/env';

describe('Stage 0 & Phase 1: Centralised Server Environment Validation', () => {
  const originalWindow = (globalThis as any).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
  });

  it('confirms Node environment and offline test isolation from production secrets', () => {
    expect(process.version).toBeDefined();
    expect(typeof process.version).toBe('string');
    expect(process.env.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
    expect(process.env.DATABASE_URL).toBeUndefined();
  });

  it('validates minimal offline/test configuration without Gemini or Supabase keys', () => {
    const env = validateServerEnv({ NODE_ENV: 'test' });
    expect(env.NODE_ENV).toBe('test');
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.INITIAL_BUILD_CREDIT_CAP).toBe(250);
    expect(env.ENABLE_SUPABASE).toBe(false);
    expect(env.ENABLE_REDIS_RATE_LIMIT).toBe(false);
    expect(env.ENABLE_RESEND).toBe(false);
    expect(env.REQUIRE_PRODUCTION_CONFIG).toBe(false);
    expect(env.ALLOW_UNAUTHENTICATED_DEMO).toBe(false);
  });

  it('accepts documented true and false boolean strings (case-insensitive) and rejects malformed booleans', () => {
    const envTrueFalse = validateServerEnv({
      NODE_ENV: 'development',
      ENABLE_SUPABASE: 'FALSE',
      ENABLE_REDIS_RATE_LIMIT: ' false ',
      ENABLE_RESEND: 'False',
      REQUIRE_PRODUCTION_CONFIG: 'false',
      ALLOW_UNAUTHENTICATED_DEMO: 'true',
    });
    expect(envTrueFalse.ENABLE_SUPABASE).toBe(false);
    expect(envTrueFalse.ALLOW_UNAUTHENTICATED_DEMO).toBe(true);

    for (const badBool of ['tru', 'flase', 'yes', 'no', '1', '0', 'enabled']) {
      expect(() =>
        validateServerEnv({
          NODE_ENV: 'development',
          ENABLE_SUPABASE: badBool,
        })
      ).toThrow(EnvConfigurationError);

      expect(() =>
        validateServerEnv({
          NODE_ENV: 'production',
          REQUIRE_PRODUCTION_CONFIG: badBool,
        })
      ).toThrow(EnvConfigurationError);
    }
  });

  it('treats placeholder GEMINI_API_KEY as unconfigured', () => {
    const env = validateServerEnv({
      NODE_ENV: 'development',
      GEMINI_API_KEY: 'your_gemini_api_key_here',
    });
    expect(env.GEMINI_API_KEY).toBeUndefined();
  });

  it('validates full production configuration when optional integrations are enabled', () => {
    const env = validateServerEnv({
      NODE_ENV: 'production',
      GEMINI_API_KEY: 'valid-test-gemini-key',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      INITIAL_BUILD_CREDIT_CAP: '250',
      ENABLE_SUPABASE: 'true',
      NEXT_PUBLIC_SUPABASE_URL: 'https://demo-project.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-value',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret-value',
      ENABLE_REDIS_RATE_LIMIT: 'true',
      UPSTASH_REDIS_REST_URL: 'https://demo-redis.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'redis-token-value',
      ENABLE_RESEND: 'true',
      RESEND_API_KEY: 're_test_12345',
      RESEND_FROM_EMAIL: 'noreply@example.com',
      REQUIRE_PRODUCTION_CONFIG: 'true',
    });

    expect(env.NODE_ENV).toBe('production');
    expect(env.GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    expect(env.ENABLE_SUPABASE).toBe(true);
    expect(env.ENABLE_REDIS_RATE_LIMIT).toBe(true);
    expect(env.ENABLE_RESEND).toBe(true);
  });

  it('rejects missing required fields when Supabase or production guard is enabled without leaking secrets', () => {
    const secretSentinel = 'SUPER_SECRET_KEY_VALUE_DO_NOT_LEAK_999';
    let caught: unknown;

    try {
      validateServerEnv({
        NODE_ENV: 'production',
        ENABLE_SUPABASE: 'true',
        SUPABASE_SERVICE_ROLE_KEY: secretSentinel,
        RESEND_API_KEY: secretSentinel,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(EnvConfigurationError);
    const msg = (caught as Error).message;
    expect(msg).toContain('NEXT_PUBLIC_SUPABASE_URL');
    expect(msg).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    expect(msg).not.toContain(secretSentinel);
  });

  it('rejects HTTP URLs (including uppercase/mixed-case) in production while allowing HTTP in development', () => {
    const devEnv = validateServerEnv({
      NODE_ENV: 'development',
      NEXT_PUBLIC_SUPABASE_URL: 'HTTP://localhost:54321',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'dev-anon-key',
    });
    expect(devEnv.NEXT_PUBLIC_SUPABASE_URL).toBe('HTTP://localhost:54321');

    for (const httpVariant of [
      'http://insecure.supabase.co',
      'HTTP://insecure.supabase.co',
      'Http://insecure.supabase.co',
    ]) {
      expect(() =>
        validateServerEnv({
          NODE_ENV: 'production',
          NEXT_PUBLIC_SUPABASE_URL: httpVariant,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
        })
      ).toThrow(EnvConfigurationError);

      expect(() =>
        validateServerEnv({
          NODE_ENV: 'production',
          UPSTASH_REDIS_REST_URL: httpVariant,
          UPSTASH_REDIS_REST_TOKEN: 'redis-token',
        })
      ).toThrow(EnvConfigurationError);
    }

    expect(() =>
      validateServerEnv({
        NODE_ENV: 'production',
        NEXT_PUBLIC_SUPABASE_URL: 'https://valid.supabase.co',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
        ALLOW_UNAUTHENTICATED_DEMO: 'true',
      })
    ).toThrow(EnvConfigurationError);

    expect(() =>
      validateServerEnv({
        NODE_ENV: 'production',
        NEXT_PUBLIC_SUPABASE_URL: 'https://valid.supabase.co',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
        ALLOW_LOCAL_MEMORY_PERSISTENCE: 'true',
      })
    ).toThrow(EnvConfigurationError);

    // Partial Supabase config without SUPABASE_SERVICE_ROLE_KEY is rejected in production
    expect(() =>
      validateServerEnv({
        NODE_ENV: 'production',
        NEXT_PUBLIC_SUPABASE_URL: 'https://valid.supabase.co',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
      })
    ).toThrow(EnvConfigurationError);

    expect(() =>
      validateServerEnv({
        NODE_ENV: 'development',
        UPSTASH_REDIS_REST_URL: 'not-a-valid-url',
        UPSTASH_REDIS_REST_TOKEN: 'secret-token',
      })
    ).toThrow(EnvConfigurationError);
  });

  it('returns only non-secret public summary from getPublicEnvSummary', () => {
    const summary = getPublicEnvSummary({
      NODE_ENV: 'production',
      GEMINI_API_KEY: 'secret-gemini-key',
      NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'secret-service-role',
    });

    expect(summary).toEqual({
      nodeEnv: 'production',
      supabaseConfigured: true,
      supabaseUrl: 'https://demo.supabase.co',
    });
    expect(JSON.stringify(summary)).not.toContain('secret-gemini-key');
    expect(JSON.stringify(summary)).not.toContain('secret-service-role');
  });

  it('blocks access if invoked in a browser environment (window defined)', () => {
    (globalThis as any).window = {};
    expect(() => validateServerEnv({ NODE_ENV: 'test' })).toThrow(
      'Server environment configuration cannot be accessed in browser/client bundles.'
    );
  });
});
