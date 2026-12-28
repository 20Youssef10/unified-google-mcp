import { McpPlatformError } from '../engine/errors.js';
import { headersToRecord, mintAccessToken } from '../auth/access-token.js';
import type { GoogleAuthClient } from './types.js';

/** Default hard cap for JSON/text tool responses from upstream Google APIs (10 MiB). */
export const MAX_UPSTREAM_BODY_BYTES = 10 * 1024 * 1024;

/**
 * Shared helpers for direct-REST adapters (P1 #4/#5).
 *
 * `getRequestHeaders()` on a real google-auth client returns a Node `Headers`
 * instance, whose entries are NOT own enumerable properties — spreading it
 * silently drops `Authorization`. Always normalise through `headersToRecord`.
 */
export async function bearerHeaders(authClient: GoogleAuthClient, message = 'No access token available for the REST call.'): Promise<Record<string, string>> {
  const withHeaders = authClient as unknown as { getRequestHeaders?: () => Promise<Headers | Record<string, string>> };
  const raw = await withHeaders.getRequestHeaders?.();
  if (raw) return { ...headersToRecord(raw), 'content-type': 'application/json' };
  const token = await mintAccessToken(authClient, message);
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

/** Map an upstream status to the platform error taxonomy. */
export function statusToCode(status: number): 'INVALID_ARGUMENT' | 'AUTH_REQUIRED' | 'SCOPE_DENIED' | 'NOT_FOUND' | 'RATE_LIMITED' | 'UPSTREAM_ERROR' {
  if (status === 400) return 'INVALID_ARGUMENT';
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 403) return 'SCOPE_DENIED';
  if (status === 404) return 'NOT_FOUND';
  if (status === 429) return 'RATE_LIMITED';
  return 'UPSTREAM_ERROR';
}

export interface CappedTextResult {
  text: string;
  /** True when the upstream body exceeded maxBytes and was cut off. */
  truncated: boolean;
  /** Total bytes read (at most maxBytes + one chunk). */
  bytesRead: number;
}

/**
 * Read a response body as UTF-8 text with a hard byte cap and an explicit
 * `truncated` signal. Stops reading (and cancels the stream) as soon as the
 * byte budget is exceeded so a hostile chunked body cannot exhaust memory.
 */
export async function readTextCappedDetailed(res: Response, maxBytes: number): Promise<CappedTextResult> {
  const limit = Math.max(0, Math.floor(maxBytes));
  const stream = res.body as ReadableStream<Uint8Array> | null | undefined;
  if (!stream || typeof stream.getReader !== 'function') {
    // Fallback for minimal test doubles that expose text() or json() only.
    const candidate = res as unknown as { text?: () => Promise<string>; json?: () => Promise<unknown> };
    const text = typeof candidate.text === 'function'
      ? await candidate.text()
      : JSON.stringify(await candidate.json?.()) ?? 'null';
    const buf = Buffer.from(text, 'utf8');
    return {
      text: buf.length > limit ? buf.subarray(0, limit).toString('utf8') : text,
      truncated: buf.length > limit,
      bytesRead: buf.length,
    };
  }

  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = limit - total;
      if (value.byteLength > remaining) {
        chunks.push(Buffer.from(value.subarray(0, remaining)));
        total += remaining;
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock?.();
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated, bytesRead: total };
}

/**
 * Read a response body as text with a hard byte cap (P2-11 / L-12). Returns at
 * most `maxBytes` UTF-8 bytes — intended for error-detail snippets. Callers
 * that must reject oversized bodies use `readTextCappedStrict`.
 */
export async function readTextCapped(res: Response, maxBytes = 64 * 1024): Promise<string> {
  return (await readTextCappedDetailed(res, maxBytes)).text;
}

/**
 * Read a response body with a hard byte cap, throwing `McpPlatformError` if
 * the body exceeds `maxBytes` (never silently parses truncated payloads).
 */
export async function readTextCappedStrict(res: Response, maxBytes: number, label = 'Upstream response'): Promise<string> {
  const declared = Number(res.headers?.get?.('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new McpPlatformError('UPSTREAM_ERROR', `${label} exceeds the ${maxBytes}-byte size cap.`, { retryable: false });
  }
  const result = await readTextCappedDetailed(res, maxBytes + 1);
  if (result.truncated || result.bytesRead > maxBytes) {
    throw new McpPlatformError('UPSTREAM_ERROR', `${label} exceeds the ${maxBytes}-byte size cap.`, { retryable: false });
  }
  return result.text;
}

/** Parse a JSON response under a strict byte cap. */
export async function readJsonCapped<T = unknown>(
  res: Response,
  maxBytes = MAX_UPSTREAM_BODY_BYTES,
  label = 'Upstream response',
): Promise<T> {
  const text = await readTextCappedStrict(res, maxBytes, label);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new McpPlatformError('UPSTREAM_ERROR', `${label} returned invalid JSON.`, { retryable: false });
  }
}

/**
 * Execute a bearer-authenticated REST call with a redirect guard (never follow
 * a redirect carrying an OAuth token) and the caller's abort signal.
 */
export async function restCall(
  url: string,
  init: RequestInit,
  ctx: { abortSignal: AbortSignal },
  toolName: string,
  fetchFn: typeof fetch = fetch,
): Promise<unknown> {
  const res = await fetchFn(url, { ...init, redirect: 'error', signal: ctx.abortSignal });
  if (!res.ok) {
    const detail = await readTextCapped(res, 8 * 1024).catch(() => '');
    throw new McpPlatformError(statusToCode(res.status), `${toolName} HTTP ${res.status}: ${detail.slice(0, 200)}`, {
      retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
    });
  }
  if (res.status === 204) return {};
  return readJsonCapped(res, MAX_UPSTREAM_BODY_BYTES, `${toolName} response`);
}

/** Validate and encode a single path segment (never allow '.'/'..' or slashes). */
export function pathSegment(value: string, label: string): string {
  if (!value || value.includes('/') || value === '.' || value === '..') {
    throw new McpPlatformError('INVALID_ARGUMENT', `${label} must be a single non-empty path segment.`);
  }
  return encodeURIComponent(value);
}

/** Validate/encode a resource path ({+name}/{+parent} params that contain '/'). */
export function resourcePath(value: string, label: string): string {
  if (!value || value.includes('..') || value.includes('?') || value.includes('#') || value.includes('\\') || value.startsWith('/')) {
    throw new McpPlatformError('INVALID_ARGUMENT', `${label} must be a valid relative resource path (no leading slash, backslashes, '..' or query/fragment characters).`);
  }
  return value.split('/').map((seg) => (seg ? encodeURIComponent(seg) : seg)).join('/');
}

/** Build a URL with encoded query parameters, skipping undefined/empty values. */
export function queryUrl(
  base: string,
  path: string,
  params: Record<string, string | number | boolean | undefined>,
): string {
  const url = new URL(`${base}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  }
  return url.toString();
}
