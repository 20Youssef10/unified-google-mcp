import { createServer } from 'node:http';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { hostHeaderValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { isOriginAllowed, verifyBearerTokenConstantTime } from '../security/policy.js';
import { buildMcpServer, createSharedPlatform, registerApprovedDiscoveryTools } from '../server/create-server.js';
function sendJson(res, statusCode, body) {
    const payload = JSON.stringify(body);
    res.writeHead(statusCode, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(payload),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
    });
    res.end(payload);
}
function isLoopbackHost(host) {
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}
/**
 * Zero-framework Streamable HTTP server built on Node.js built-in `node:http`
 * and `@modelcontextprotocol/node`. Exposes `/mcp` and `/healthz`.
 */
export async function startHttpServer(config, logger) {
    const loopback = isLoopbackHost(config.HOST);
    if (!config.MCP_HTTP_BEARER_TOKEN && !(loopback && config.ALLOW_UNAUTHENTICATED_LOOPBACK)) {
        throw new Error('MCP_HTTP_BEARER_TOKEN is required for HTTP transport (or set ALLOW_UNAUTHENTICATED_LOOPBACK=true on loopback only).');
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
    const normalizedHost = config.HOST.includes(':') && !config.HOST.startsWith('[') ? `[${config.HOST}]` : config.HOST;
    const allowedHosts = loopback
        ? ['127.0.0.1', 'localhost', '[::1]']
        : [normalizedHost, '127.0.0.1', 'localhost'];
    const validateHost = hostHeaderValidation(allowedHosts);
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
            sendJson(res, 200, { status: 'ok', nodeVersion: process.version });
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
        const authAllowed = config.MCP_HTTP_BEARER_TOKEN
            ? verifyBearerTokenConstantTime(req.headers.authorization, config.MCP_HTTP_BEARER_TOKEN)
            : loopback && config.ALLOW_UNAUTHENTICATED_LOOPBACK;
        if (!authAllowed) {
            sendJson(res, 401, { error: 'Unauthorized' });
            return;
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
            await nodeMcpHandler(req, res);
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