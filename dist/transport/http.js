import { createServer } from 'node:http';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { hostHeaderValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { isOriginAllowed, verifyBearerTokenConstantTime } from '../security/policy.js';
import { RateLimiter } from '../security/rate-limiter.js';
import { runWithAccountScope } from '../server/request-context.js';
import { buildMcpServer, createSharedPlatform, registerApprovedDiscoveryTools } from '../server/create-server.js';
function sendJson(res, statusCode, body, extraHeaders = {}) {
    const payload = JSON.stringify(body);
    res.writeHead(statusCode, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(payload),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        ...extraHeaders,
    });
    res.end(payload);
}
function isLoopbackHost(host) {
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}
function clientSubject(req) {
    return req.socket.remoteAddress ?? 'unknown';
}
/**
 * Zero-framework Streamable HTTP server built on Node.js built-in `node:http`
 * and `@modelcontextprotocol/node`.
 *
 * Exposes:
 * - `/mcp` — Streamable HTTP MCP endpoint (stateless legacy + 2026 modern era)
 * - `/healthz` — liveness probe
 * - `/.well-known/oauth-protected-resource` — RFC 9728 OAuth 2.1 resource metadata
 *
 * Authentication supports either a single static bearer token or a multi-user
 * token map (MCP_HTTP_BEARER_TOKENS="alias:token,alias2:token2"); each alias
 * binds requests to the stored Google account of that name. Unauthorized
 * requests receive a 401 with WWW-Authenticate so OAuth-capable MCP clients
 * can discover the resource metadata.
 */
export async function startHttpServer(config, logger) {
    const loopback = isLoopbackHost(config.HOST);
    if (!config.MCP_HTTP_BEARER_TOKEN &&
        !(config.MCP_HTTP_BEARER_TOKENS && config.MCP_HTTP_BEARER_TOKENS.size > 0) &&
        !(loopback && config.ALLOW_UNAUTHENTICATED_LOOPBACK)) {
        throw new Error('MCP_HTTP_BEARER_TOKEN (or MCP_HTTP_BEARER_TOKENS) is required for HTTP transport (or set ALLOW_UNAUTHENTICATED_LOOPBACK=true on loopback only).');
    }
    const shared = createSharedPlatform({ config, logger });
    await registerApprovedDiscoveryTools(shared, config);
    const mcpFetchHandler = createMcpHandler(() => buildMcpServer(shared), {
        maxRequestBodySize: config.MCP_MAX_BODY_BYTES,
        onerror: (err) => logger.error({ err }, 'MCP handler error'),
    });
    const nodeMcpHandler = toNodeHandler(mcpFetchHandler, {
        maxRequestBodySize: config.MCP_MAX_BODY_BYTES,
        onerror: (err) => logger.error({ err }, 'MCP node adapter error'),
    });
    shared.setChangeNotifier(mcpFetchHandler.notify);
    const rateLimiter = new RateLimiter({ requestsPerMinute: config.MCP_RATE_LIMIT_RPM });
    const normalizedHost = config.HOST.includes(':') && !config.HOST.startsWith('[') ? `[${config.HOST}]` : config.HOST;
    const allowedHosts = loopback
        ? ['127.0.0.1', 'localhost', '[::1]']
        : [normalizedHost, '127.0.0.1', 'localhost'];
    const validateHost = hostHeaderValidation(allowedHosts);
    const resolveAuth = (req) => {
        if (config.MCP_HTTP_BEARER_TOKENS && config.MCP_HTTP_BEARER_TOKENS.size > 0) {
            for (const [alias, token] of config.MCP_HTTP_BEARER_TOKENS) {
                if (verifyBearerTokenConstantTime(req.headers.authorization, token)) {
                    return { ok: true, accountAlias: alias, authSubject: `alias:${alias}` };
                }
            }
            return { ok: false };
        }
        if (config.MCP_HTTP_BEARER_TOKEN) {
            if (verifyBearerTokenConstantTime(req.headers.authorization, config.MCP_HTTP_BEARER_TOKEN)) {
                return { ok: true, accountAlias: 'default', authSubject: 'token:default' };
            }
            return { ok: false };
        }
        return { ok: loopback && config.ALLOW_UNAUTHENTICATED_LOOPBACK, accountAlias: 'default', authSubject: clientSubject(req) };
    };
    const resourceMetadata = () => ({
        resource: config.MCP_HTTP_PUBLIC_URL ?? `http://${normalizedHost}:${config.PORT}/mcp`,
        resource_documentation: 'https://github.com/unified-google-mcp#readme',
        scopes_required: ['mcp:google-ecosystem'],
        ...(config.MCP_HTTP_OAUTH_ISSUER
            ? { authorization_servers: [config.MCP_HTTP_OAUTH_ISSUER] }
            : {}),
        ...(config.MCP_HTTP_BEARER_TOKENS && config.MCP_HTTP_BEARER_TOKENS.size > 0
            ? { token_types_supported: ['access_token'] }
            : { token_types_supported: ['bearer'] }),
    });
    const server = createServer(async (req, res) => {
        let url;
        try {
            url = new URL(req.url ?? '/', `http://${req.headers.host ?? `${normalizedHost}:${config.PORT}`}`);
        }
        catch {
            sendJson(res, 400, { error: 'Bad Request: invalid URL or Host header' });
            return;
        }
        if (!validateHost(req, res)) {
            return;
        }
        if (url.pathname === '/healthz' && req.method === 'GET') {
            sendJson(res, 200, {
                status: 'ok',
                nodeVersion: process.version,
                tools: shared.registry.listTools().length,
                readOnly: config.READ_ONLY,
            });
            return;
        }
        // RFC 9728: OAuth 2.0 Protected Resource Metadata for MCP clients.
        if (url.pathname === '/.well-known/oauth-protected-resource' && req.method === 'GET') {
            sendJson(res, 200, resourceMetadata());
            return;
        }
        if (url.pathname !== '/mcp') {
            sendJson(res, 404, { error: 'Not Found' });
            return;
        }
        if (!isOriginAllowed(req.headers.origin, config.MCP_ALLOWED_ORIGINS)) {
            sendJson(res, 403, { error: 'Origin not allowed' });
            return;
        }
        const auth = resolveAuth(req);
        if (!auth.ok) {
            sendJson(res, 401, {
                error: 'unauthorized_resource',
                error_description: 'Provide a valid bearer token. MCP_HTTP_BEARER_TOKENS defines the accepted per-user tokens.',
                resource_metadata_url: `${config.MCP_HTTP_PUBLIC_URL ?? `http://${normalizedHost}:${config.PORT}`}/.well-known/oauth-protected-resource`,
            }, {
                'www-authenticate': `Bearer resource_metadata_url="${config.MCP_HTTP_PUBLIC_URL ?? `http://${normalizedHost}:${config.PORT}`}/.well-known/oauth-protected-resource"`,
            });
            return;
        }
        if (rateLimiter.enabled) {
            const { allowed, retryAfterSeconds } = rateLimiter.consume(auth.authSubject ?? clientSubject(req));
            if (!allowed) {
                sendJson(res, 429, { error: 'Too Many Requests', retryAfterSeconds }, { 'retry-after': String(retryAfterSeconds) });
                return;
            }
        }
        const rawLength = req.headers['content-length'];
        if (rawLength !== undefined) {
            const contentLength = Number(rawLength);
            if (!Number.isInteger(contentLength) || contentLength < 0 || contentLength > config.MCP_MAX_BODY_BYTES) {
                sendJson(res, 413, { error: 'Payload Too Large' });
                return;
            }
        }
        try {
            await runWithAccountScope({ accountAlias: auth.accountAlias ?? 'default', authSubject: auth.authSubject ?? clientSubject(req) }, () => nodeMcpHandler(req, res));
        }
        catch (error) {
            logger.error({ err: error }, 'Unhandled MCP HTTP error');
            if (!res.headersSent) {
                sendJson(res, 500, { error: 'Internal Server Error' });
            }
        }
    });
    server.headersTimeout = 15_000;
    server.requestTimeout = 30_000;
    server.keepAliveTimeout = 5_000;
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.PORT, config.HOST, () => {
            server.removeListener('error', reject);
            resolve();
        });
    });
    logger.info({
        transport: 'http',
        host: config.HOST,
        port: config.PORT,
        tools: shared.registry.listTools().length,
        readOnly: config.READ_ONLY,
        multiUserAuth: Boolean(config.MCP_HTTP_BEARER_TOKENS?.size),
        rateLimitRpm: config.MCP_RATE_LIMIT_RPM,
        readCacheTtlMs: config.MCP_READ_CACHE_TTL_MS,
    }, 'Unified Google Ecosystem MCP Server listening');
    const shutdown = () => {
        logger.info('Shutting down HTTP server');
        const forceTimer = setTimeout(() => {
            logger.flush();
            process.exit(1);
        }, 5_000);
        forceTimer.unref();
        void mcpFetchHandler
            .close()
            .catch((err) => logger.warn({ err }, 'Error closing MCP handler'))
            .finally(() => {
            server.closeIdleConnections?.();
            server.close(() => {
                clearTimeout(forceTimer);
                logger.flush();
                process.exit(0);
            });
        });
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    return server;
}
//# sourceMappingURL=http.js.map