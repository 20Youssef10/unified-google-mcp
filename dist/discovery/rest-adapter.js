import { z } from 'zod';
import { McpPlatformError } from '../engine/errors.js';
import { buildSafeDiscoveryUrl } from './discovery-engine.js';
const NO_BODY_METHODS = new Set(['GET', 'HEAD', 'DELETE']);
/**
 * Converts an explicitly approved Discovery manifest entry into a controlled
 * ToolDefinition executed through a strict origin-locked HTTPS adapter.
 */
export function buildApprovedDiscoveryTool(entry, fetchFn = fetch) {
    return {
        name: entry.toolName,
        service: `discovery_${entry.apiName}`,
        title: `${entry.apiName} ${entry.methodId}`,
        description: `Approved Discovery API tool (${entry.httpMethod} ${entry.pathTemplate}, ${entry.apiName} ${entry.version}).`,
        inputSchema: z.object({
            pathParams: z.record(z.string(), z.string()).default({}),
            queryParams: z.record(z.string(), z.string()).default({}),
            body: z.unknown().optional(),
        }),
        requiredScopes: entry.requiredScopes,
        riskLevel: entry.riskLevel,
        tier: 'generated',
        async handler(input, ctx) {
            const targetUrl = new URL(buildSafeDiscoveryUrl(entry, input.pathParams));
            for (const [k, v] of Object.entries(input.queryParams)) {
                targetUrl.searchParams.set(k, String(v));
            }
            const headers = { accept: 'application/json' };
            if (entry.requiredScopes.length > 0) {
                const auth = (await ctx.getAuthClient(entry.requiredScopes));
                if (!auth || typeof auth.getRequestHeaders !== 'function') {
                    throw new McpPlatformError('AUTH_REQUIRED', `Authenticated client for "${entry.toolName}" cannot provide request headers.`);
                }
                Object.assign(headers, await auth.getRequestHeaders());
            }
            else if (ctx.apiKey) {
                targetUrl.searchParams.set('key', ctx.apiKey);
            }
            const sendBody = input.body !== undefined && !NO_BODY_METHODS.has(entry.httpMethod);
            if (sendBody) {
                headers['content-type'] = 'application/json';
            }
            const res = await fetchFn(targetUrl, {
                method: entry.httpMethod,
                headers,
                body: sendBody ? JSON.stringify(input.body) : undefined,
                signal: ctx.abortSignal,
            });
            if (!res.ok) {
                throw new McpPlatformError('UPSTREAM_ERROR', `Discovery tool HTTP ${res.status}`, {
                    retryable: res.status >= 500 || res.status === 429,
                });
            }
            if (res.status === 204) {
                return { ok: true, status: 204 };
            }
            const contentType = res.headers?.get?.('content-type') ?? 'application/json';
            if (contentType.includes('application/json')) {
                return await res.json();
            }
            return { text: await res.text() };
        },
    };
}
//# sourceMappingURL=rest-adapter.js.map