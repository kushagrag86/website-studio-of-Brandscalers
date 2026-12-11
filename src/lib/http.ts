import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

export const MAX_JSON_BODY_BYTES = 64 * 1024; // 64 KB
const HTTP_REQUEST_ERROR_SYMBOL = Symbol.for('website_studio.HttpRequestError');

export class HttpRequestError extends Error {
  readonly [HTTP_REQUEST_ERROR_SYMBOL] = true as const;

  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly safeMessage: string,
    public readonly safeDetails?: Array<{ path: string; message: string }>,
    public readonly headers?: Record<string, string>,
    public readonly extraFields?: Record<string, unknown>
  ) {
    super(safeMessage);
    this.name = 'HttpRequestError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isHttpRequestError(err: unknown): err is HttpRequestError {
  if (err instanceof HttpRequestError) {
    return true;
  }
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as Record<symbol, unknown>)[HTTP_REQUEST_ERROR_SYMBOL] === true &&
    typeof (err as HttpRequestError).status === 'number' &&
    typeof (err as HttpRequestError).code === 'string' &&
    typeof (err as HttpRequestError).safeMessage === 'string'
  );
}

export class PayloadTooLargeError extends HttpRequestError {
  constructor(maxBytes: number = MAX_JSON_BODY_BYTES) {
    super(413, 'PAYLOAD_TOO_LARGE', `Request payload exceeds the maximum allowed size of ${maxBytes} bytes.`);
    this.name = 'PayloadTooLargeError';
  }
}

export class MalformedJsonError extends HttpRequestError {
  constructor() {
    super(400, 'MALFORMED_JSON', 'Request body must contain valid UTF-8 JSON.');
    this.name = 'MalformedJsonError';
  }
}

export class RequestValidationError extends HttpRequestError {
  constructor(issues: z.ZodIssue[]) {
    const safeDetails = issues.map((issue) => ({
      path: issue.path.length > 0 ? issue.path.join('.') : 'body',
      message: issue.message,
    }));
    super(400, 'VALIDATION_ERROR', 'Request payload failed validation.', safeDetails);
    this.name = 'RequestValidationError';
  }
}

/**
 * Redacts potential API keys, bearer tokens, and filesystem paths before server logging.
 */
export function redactSensitiveText(input: string): string {
  return input
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/([A-Za-z]:\\|\/(?:Users|home|var|srv|app|etc)\/)[^\s"']+/g, '[REDACTED_PATH]');
}

/**
 * Reads a Request stream incrementally and enforces a hard byte ceiling regardless of Content-Length.
 */
export async function readBoundedTextBody(
  req: Request | NextRequest,
  maxBytes: number = MAX_JSON_BODY_BYTES
): Promise<string> {
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  if (!req.body) {
    const buffer = await req.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      throw new MalformedJsonError();
    }
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancellation errors after rejecting oversized stream
        }
        throw new PayloadTooLargeError(maxBytes);
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(combined);
  } catch {
    throw new MalformedJsonError();
  }
}

/**
 * Parses and Zod-validates a JSON request body under a strict byte limit.
 */
export async function parseBoundedJson<S extends z.ZodTypeAny>(
  req: Request | NextRequest,
  schema: S,
  maxBytes: number = MAX_JSON_BODY_BYTES
): Promise<z.infer<S>> {
  const rawText = await readBoundedTextBody(req, maxBytes);
  if (!rawText.trim()) {
    throw new MalformedJsonError();
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new MalformedJsonError();
  }

  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    throw new RequestValidationError(result.error.issues);
  }

  return result.data;
}

/**
 * Standard JSON success response builder.
 */
export function apiSuccess<T extends Record<string, unknown>>(payload: T, status: number = 200): NextResponse {
  return NextResponse.json({ success: true, ...payload }, { status });
}

export interface ResponseCookieApplier {
  applyToResponse: (response: NextResponse) => NextResponse;
}

/**
 * Centralized sanitized error responder. Prevents stack traces, paths, secrets, and raw provider/DB errors from leaking.
 * Also propagates any refreshed/rotated request cookies when a cookieContext is supplied.
 */
export function apiError(
  err: unknown,
  context: { route?: string; requestId?: string; cookieContext?: ResponseCookieApplier } = {}
): NextResponse {
  let response: NextResponse;

  if (isHttpRequestError(err)) {
    response = NextResponse.json(
      {
        success: false,
        code: err.code,
        error: err.safeMessage,
        ...(err.safeDetails ? { details: err.safeDetails } : {}),
        ...(err.extraFields ?? {}),
      },
      {
        status: err.status,
        ...(err.headers ? { headers: err.headers } : {}),
      }
    );
  } else if (err instanceof z.ZodError) {
    const validationErr = new RequestValidationError(err.issues);
    response = NextResponse.json(
      {
        success: false,
        code: validationErr.code,
        error: validationErr.safeMessage,
        details: validationErr.safeDetails,
      },
      { status: 400 }
    );
  } else {
    const rawMessage = err instanceof Error ? err.message : String(err);
    const errorName = err instanceof Error ? err.name : 'UnknownError';
    console.error('[API Error]', {
      route: context.route || 'unknown',
      requestId: context.requestId,
      errorName,
      message: redactSensitiveText(rawMessage),
    });

    response = NextResponse.json(
      {
        success: false,
        code: 'INTERNAL_ERROR',
        error: 'An unexpected server error occurred. Please try again later.',
      },
      { status: 500 }
    );
  }

  return context.cookieContext ? context.cookieContext.applyToResponse(response) : response;
}
