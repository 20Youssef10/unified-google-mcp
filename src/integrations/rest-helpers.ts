import { McpPlatformError } from '../engine/errors.js';
import { headersToRecord, mintAccessToken } from '../auth/access-token.js';
import type { GoogleAuthClient } from './types.js';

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

/**
 * Read a response body as text with a hard byte cap (P2-11 / L-12). Stops
 * reading once the cap is exceeded so a hostile/oversized error or JSON body
 * cannot exhaust memory.
 */
export async function readTextCapped(res: Response, maxBytes = 64 * 1024): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    return text.length > maxBytes ? text.slice(0, maxBytes) : text;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
      if (total >= maxBytes) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
    out += decoder.decode();
  } finally {
    reader.releaseLock?.();
  }
  return out.length > maxBytes ? out.slice(0, maxBytes) : out;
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
  return await res.json();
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
  if (!value || value.includes('..') || value.includes('?') || value.includes('#')) {
    throw new McpPlatformError('INVALID_ARGUMENT', `${label} must be a valid resource path.`);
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
