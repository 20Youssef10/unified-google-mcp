import type { NormalisedToolError } from '../integrations/types.js';

export class McpPlatformError extends Error {
  public readonly code: NormalisedToolError['code'];
  public readonly retryable: boolean;
  public readonly retryAfterMs?: number;
  public readonly details?: unknown;

  constructor(
    code: NormalisedToolError['code'],
    message: string,
    options: { retryable?: boolean; details?: unknown; cause?: unknown; retryAfterMs?: number } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'McpPlatformError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.retryAfterMs = options.retryAfterMs;
    this.details = options.details;
  }

  toJSON(): NormalisedToolError {
    const out: NormalisedToolError = {
      ok: false,
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    };
    if (this.retryAfterMs !== undefined) {
      out.retryAfterMs = this.retryAfterMs;
    }
    if (this.details !== undefined) {
      out.details = this.details;
    }
    return out;
  }
}

/**
 * Read a `Retry-After` header from a googleapis error response. Accepts both
 * a Headers instance and the plain lower-cased header object googleapis uses.
 * Returns ms, or undefined when absent/unparseable.
 */
function readRetryAfterMs(headers: unknown): number | undefined {
  if (!headers) return undefined;
  const get = (name: string): string | undefined => {
    const maybeHeaders = headers as { get?: (key: string) => string | null };
    if (typeof maybeHeaders.get === 'function') {
      return maybeHeaders.get(name) ?? undefined;
    }
    const obj = headers as Record<string, unknown>;
    for (const [key, value] of Object.entries(obj)) {
      if (key.toLowerCase() === name) {
        if (typeof value === 'string') return value;
        if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
      }
    }
    return undefined;
  };
  const raw = get('retry-after');
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

export function normaliseError(error: unknown): McpPlatformError {
  if (error instanceof McpPlatformError) {
    return error;
  }

  if (error && typeof error === 'object') {
    const maybeErr = error as {
      name?: string;
      message?: string;
      code?: number | string;
      status?: number;
      response?: { status?: number; headers?: unknown; data?: { error?: { message?: string; status?: string } | string } };
    };

    if (maybeErr.name === 'AbortError' || maybeErr.name === 'TimeoutError' || maybeErr.code === 'ETIMEDOUT' || maybeErr.code === 'UND_ERR_CONNECT_TIMEOUT' || maybeErr.code === 'UND_ERR_HEADERS_TIMEOUT' || maybeErr.code === 'UND_ERR_BODY_TIMEOUT') {
      return new McpPlatformError('TIMEOUT', 'Upstream request timed out.', {
        retryable: true,
        cause: error,
      });
    }

    const status =
      typeof maybeErr.status === 'number'
        ? maybeErr.status
        : typeof maybeErr.response?.status === 'number'
          ? maybeErr.response.status
          : typeof maybeErr.code === 'number'
            ? maybeErr.code
            : undefined;

    const apiMessage =
      typeof maybeErr.response?.data?.error === 'string'
        ? maybeErr.response.data.error
        : maybeErr.response?.data?.error?.message ?? maybeErr.message ?? 'Upstream Google API error.';

    if (status === 401 || maybeErr.message?.includes('invalid_grant') || (typeof apiMessage === 'string' && apiMessage.includes('invalid_grant'))) {
      return new McpPlatformError('AUTH_REQUIRED', 'Authentication required or token revoked. Please re-authorise.', {
        retryable: false,
        cause: error,
      });
    }

    if (status === 403) {
      return new McpPlatformError('SCOPE_DENIED', `Permission or scope denied: ${apiMessage}`, {
        retryable: false,
        cause: error,
      });
    }

    if (status === 404) {
      return new McpPlatformError('NOT_FOUND', `Resource not found: ${apiMessage}`, {
        retryable: false,
        cause: error,
      });
    }

    if (status === 400) {
      return new McpPlatformError('INVALID_ARGUMENT', `Invalid request: ${apiMessage}`, {
        retryable: false,
        cause: error,
      });
    }

    if (status === 429) {
      // GAP-3.2-4: honour Google's Retry-After for read retries instead of
      // always using exponential backoff (which wastes retries or hammers
      // the API again too early).
      const retryAfterMs = readRetryAfterMs(maybeErr.response?.headers);
      return new McpPlatformError('RATE_LIMITED', `Rate limit exceeded: ${apiMessage}`, {
        retryable: true,
        cause: error,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      });
    }

    if (status !== undefined && status >= 500 && status <= 504 && status !== 501) {
      return new McpPlatformError('UPSTREAM_ERROR', `Google API unavailable (${status}): ${apiMessage}`, {
        retryable: true,
        cause: error,
      });
    }

    const isTransientNet = maybeErr.code === 'ECONNRESET' || maybeErr.code === 'EAI_AGAIN' || maybeErr.code === 'ENOTFOUND';
    return new McpPlatformError('UPSTREAM_ERROR', apiMessage, {
      retryable: isTransientNet,
      cause: error,
    });
  }

  return new McpPlatformError('UPSTREAM_ERROR', String(error), { retryable: false });
}
