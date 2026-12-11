import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { NextRequest } from 'next/server';
import {
  MAX_JSON_BODY_BYTES,
  parseBoundedJson,
  PayloadTooLargeError,
  MalformedJsonError,
  RequestValidationError,
  apiError,
  redactSensitiveText,
} from '../src/lib/http';
import { POST as planPost } from '../src/app/api/plan/route';
import { POST as generatePost } from '../src/app/api/generate/route';

const TestSchema = z.object({
  name: z.string().min(1),
});

function createStreamRequest(chunks: string[], headers: Record<string, string> = {}): Request {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });

  return new Request('http://localhost:3000/api/test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: stream,
    // @ts-expect-error duplex required in Node fetch Request for ReadableStream body
    duplex: 'half',
  });
}

describe('Phase 1: Safe HTTP Request Utilities & Route Hardening', () => {
  it('parses valid JSON matching the Zod schema', async () => {
    const req = new Request('http://localhost:3000/api/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Lakshmi Dental' }),
    });

    const result = await parseBoundedJson(req, TestSchema);
    expect(result).toEqual({ name: 'Lakshmi Dental' });
  });

  it('rejects malformed JSON with MalformedJsonError (400)', async () => {
    const req = new Request('http://localhost:3000/api/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"name": invalid',
    });

    await expect(parseBoundedJson(req, TestSchema)).rejects.toThrow(MalformedJsonError);
  });

  it('rejects schema-invalid JSON with RequestValidationError (400)', async () => {
    const req = new Request('http://localhost:3000/api/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '' }),
    });

    await expect(parseBoundedJson(req, TestSchema)).rejects.toThrow(RequestValidationError);
  });

  it('accepts a JSON payload right at the 64 KB limit', async () => {
    const overhead = Buffer.byteLength('{"name":""}');
    const exactString = 'a'.repeat(MAX_JSON_BODY_BYTES - overhead);
    const body = JSON.stringify({ name: exactString });
    expect(Buffer.byteLength(body)).toBe(MAX_JSON_BODY_BYTES);

    const req = createStreamRequest([body]);
    const parsed = await parseBoundedJson(req, TestSchema);
    expect(parsed.name.length).toBe(exactString.length);
  });

  it('rejects payloads exceeding 64 KB via Content-Length with HTTP 413', async () => {
    const oversized = JSON.stringify({ name: 'a'.repeat(MAX_JSON_BODY_BYTES + 100) });
    const req = new Request('http://localhost:3000/api/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(oversized)),
      },
      body: oversized,
    });

    await expect(parseBoundedJson(req, TestSchema)).rejects.toThrow(PayloadTooLargeError);
  });

  it('rejects streamed bodies exceeding 64 KB even when Content-Length claims 10 bytes', async () => {
    const chunkA = '{"name":"' + 'x'.repeat(40 * 1024);
    const chunkB = 'y'.repeat(30 * 1024) + '"}';
    const req = createStreamRequest([chunkA, chunkB], { 'Content-Length': '10' });

    await expect(parseBoundedJson(req, TestSchema)).rejects.toThrow(PayloadTooLargeError);
  });

  it('sanitizes unexpected 500 errors without leaking stack traces, paths, or API secrets', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const rawErr = new Error(
      'Provider crash at C:\\Users\\dev\\secret\\gemini.ts using AIzaSyD123456789012345678901234567'
    );
    rawErr.stack = 'Error: secret stack\n    at C:\\app\\secret.ts:42:5';

    const res = apiError(rawErr, { route: '/api/generate', requestId: 'req-123' });
    expect(res.status).toBe(500);

    const json = await res.json();
    expect(json).toEqual({
      success: false,
      code: 'INTERNAL_ERROR',
      error: 'An unexpected server error occurred. Please try again later.',
    });
    expect(JSON.stringify(json)).not.toContain('AIzaSy');
    expect(JSON.stringify(json)).not.toContain('C:\\Users');
    expect(JSON.stringify(json)).not.toContain('secret stack');

    expect(consoleSpy).toHaveBeenCalledTimes(1);
    const loggedMessage = JSON.stringify(consoleSpy.mock.calls[0]);
    expect(loggedMessage).not.toContain('AIzaSyD123456789012345678901234567');
    expect(loggedMessage).toContain('[REDACTED_GOOGLE_KEY]');
    consoleSpy.mockRestore();
  });

  it('redacts tokens and filesystem paths in redactSensitiveText', () => {
    const cleaned = redactSensitiveText(
      'Bearer my-secret-jwt-token-123 at /home/ubuntu/app/secret.ts and sk-1234567890abcdef1234'
    );
    expect(cleaned).not.toContain('my-secret-jwt-token-123');
    expect(cleaned).not.toContain('/home/ubuntu/app/secret.ts');
    expect(cleaned).not.toContain('sk-1234567890abcdef1234');
  });

  it('returns HTTP 413 and 400 on oversized/malformed requests to /api/plan and /api/generate', async () => {
    const { getSharedLocalMemoryAuthStore, LOCAL_SESSION_COOKIE_NAME } = await import('../src/lib/auth');
    const authStore = getSharedLocalMemoryAuthStore();
    authStore.clear();
    const { userId } = await authStore.signup('http-test@example.com', 'Password123!', {
      autoConfirmForTest: true,
    });
    const cookie = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(userId))}`;

    const oversizedReq = new NextRequest('http://localhost:3000/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ profile: { businessName: 'x'.repeat(70 * 1024) } }),
    });
    const res413 = await generatePost(oversizedReq);
    expect(res413.status).toBe(413);

    const malformedReq = new NextRequest('http://localhost:3000/api/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: '{bad json',
    });
    const res400 = await planPost(malformedReq);
    expect(res400.status).toBe(400);
    const body400 = await res400.json();
    expect(body400.code).toBe('MALFORMED_JSON');
  });

  it('preserves status codes for HttpRequestError instances across module/chunk realms', async () => {
    const crossChunkErr = Object.assign(new Error('Authentication is required.'), {
      status: 401,
      code: 'UNAUTHORIZED',
      safeMessage: 'Authentication is required.',
      [Symbol.for('website_studio.HttpRequestError')]: true,
    });
    const res = apiError(crossChunkErr, { route: '/api/projects' });
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json).toEqual({
      success: false,
      code: 'UNAUTHORIZED',
      error: 'Authentication is required.',
    });
  });
});
