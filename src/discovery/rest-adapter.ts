import { z } from 'zod';
import { McpPlatformError } from '../engine/errors.js';
import { headersToRecord } from '../auth/access-token.js';
import type { AnyToolDefinition } from '../integrations/types.js';
import { buildSafeDiscoveryUrl, type ApprovedDiscoveryEntry } from './discovery-engine.js';
import { MAX_UPSTREAM_BODY_BYTES, readJsonCapped, readTextCappedStrict } from '../integrations/rest-helpers.js';

const NO_BODY_METHODS = new Set(['GET', 'HEAD', 'DELETE']);

/**
 * Map an upstream HTTP status to the platform error taxonomy instead of
 * collapsing every non-2xx response into UPSTREAM_ERROR. 501 is never
 * retryable (the endpoint is not implemented there).
 */
function statusError(status: number, toolName: string): McpPlatformError {
  const retryable = status === 429 || (status >= 500 && status !== 501);
  switch (status) {
    case 400:
      return new McpPlatformError('INVALID_ARGUMENT', `Discovery tool "${toolName}" rejected the request (HTTP 400).`);
    case 401:
      return new McpPlatformError('AUTH_REQUIRED', `Discovery tool "${toolName}" requires authentication (HTTP 401).`);
    case 403:
      return new McpPlatformError('SCOPE_DENIED', `Discovery tool "${toolName}" was denied (HTTP 403 — scope or permission).`);
    case 404:
      return new McpPlatformError('NOT_FOUND', `Discovery tool "${toolName}" target not found (HTTP 404).`);
    case 429:
      return new McpPlatformError('RATE_LIMITED', `Discovery tool "${toolName}" rate limited (HTTP 429).`, { retryable: true });
    default:
      return new McpPlatformError('UPSTREAM_ERROR', `Discovery tool "${toolName}" upstream error (HTTP ${status}).`, {
        retryable,
      });
  }
}

/**
 * Converts an explicitly approved Discovery manifest entry into a controlled
 * ToolDefinition executed through a strict origin-locked HTTPS adapter.
 */
export function buildApprovedDiscoveryTool(
  entry: ApprovedDiscoveryEntry,
  fetchFn: typeof fetch = fetch,
): AnyToolDefinition {
  const inputSchema = z.object({
    pathParams: z.record(z.string(), z.string()).default({}),
    queryParams: z.record(z.string(), z.string()).default({}),
    body: z.unknown().optional(),
  });
  return {
    name: entry.toolName,
    service: `discovery_${entry.apiName}`,
    title: `${entry.apiName} ${entry.methodId}`,
    description: `Approved Discovery API tool (${entry.httpMethod} ${entry.pathTemplate}, ${entry.apiName} ${entry.version}).`,
    inputSchema,
    requiredScopes: entry.requiredScopes,
    riskLevel: entry.riskLevel,
    // C-13: a GET Discovery entry is read-only even when its only accepted
    // OAuth scope is write-capable (scope breadth ≠ mutation).
    readOnlyHint: entry.httpMethod === 'GET' || entry.riskLevel === 'read',
    tier: 'generated',
    async handler(input, ctx) {
      const targetUrl = new URL(buildSafeDiscoveryUrl(entry, input.pathParams));
      for (const [k, v] of Object.entries(input.queryParams)) {
        targetUrl.searchParams.set(k, String(v));
      }

      const headers: Record<string, string> = { accept: 'application/json' };
      if (entry.requiredScopes.length > 0) {
        const auth = await ctx.getAuthClient(entry.requiredScopes);
        if (!auth || typeof auth.getRequestHeaders !== 'function') {
          throw new McpPlatformError(
            'AUTH_REQUIRED',
            `Authenticated client for "${entry.toolName}" cannot provide request headers.`,
          );
        }
        // C-01: getRequestHeaders() returns a Headers instance; Object.assign
        // would copy no entries and drop Authorization.
        Object.assign(headers, headersToRecord(await auth.getRequestHeaders()));
      } else if (ctx.apiKey) {
        // LOW-001: API key in the X-Goog-Api-Key header, never the query string.
        headers['X-Goog-Api-Key'] = ctx.apiKey;
      }

      const sendBody = input.body !== undefined && !NO_BODY_METHODS.has(entry.httpMethod);
      if (sendBody) {
        headers['content-type'] = 'application/json';
      }

      const res = await fetchFn(targetUrl, {
        redirect: 'error',
        method: entry.httpMethod,
        headers,
        body: sendBody ? JSON.stringify(input.body) : undefined,
        signal: ctx.abortSignal,
      });

      if (!res.ok) {
        throw statusError(res.status, entry.toolName);
      }
      if (res.status === 204) {
        return { ok: true, status: 204 };
      }
      const contentType = res.headers?.get?.('content-type') ?? 'application/json';
      if (contentType.includes('application/json')) {
        return await readJsonCapped(res, MAX_UPSTREAM_BODY_BYTES, `Discovery tool "${entry.toolName}" response`);
      }
      return { text: await readTextCappedStrict(res, MAX_UPSTREAM_BODY_BYTES, `Discovery tool "${entry.toolName}" response`) };
    },
  };
}
