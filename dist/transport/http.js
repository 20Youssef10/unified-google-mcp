import { createServer } from 'node:http';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { hostHeaderValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { isOriginAllowed, verifyBearerTokenConstantTime } from '../security/policy.js';
import { RateLimiter } from '../security/rate-limiter.js';
import { runWithAccountScope } from '../server/request-context.js';
import { buildMcpServer, createSharedPlatform, registerApprovedDiscoveryTools } from '../server/create-server.js';
import { OAuthAuthorizationServer } from '../auth/authorization-server.js';
import { FileOAuthStateStore } from '../auth/oauth-state-store.js';
import { SCOPE_PRESETS } from '../auth/types.js';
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
 *
 * With MCP_HTTP_OAUTH_SERVER_ENABLED=true the server additionally acts as a
 * full OAuth 2.1 authorization server (RFC 8414 metadata, RFC 7591/7592
 * dynamic client registration, authorization-code + PKCE flow relayed to
 * Google, token and revocation endpoints); tokens it issues are accepted as
 * bearer authentication on /mcp and bind to the Google account authorized by
 * the user during that flow.
 */
async function readBody(req, limitBytes) {
    const chunks = [];
    let received = 0;
    for await (const chunk of req) {
        received += chunk.length;
        if (received > limitBytes) {
            const err = new Error('Body too large.');
            err.statusCode = 413;
            throw err;
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
}
function parseForm(body) {
    const out = {};
    for (const pair of body.split('&')) {
        const sep = pair.indexOf('=');
        if (sep < 0)
            continue;
        try {
            const key = decodeURIComponent(pair.slice(0, sep).replace(/\+/g, ' '));
            const value = decodeURIComponent(pair.slice(sep + 1).replace(/\+/g, ' '));
            out[key] = value;
        }
        catch {
            // Malformed % escapes in one pair never abort the whole form.
        }
    }
    return out;
}
async function sendOAuthResponse(res, route) {
    if (route.redirectUrl) {
        const payload = route.html ? '' : undefined;
        res.writeHead(route.status, {
            location: route.redirectUrl,
            'cache-control': 'no-store',
            ...(route.html ? { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' } : {}),
            ...route.headers,
        });
        res.end(payload);
        return;
    }
    if (route.html !== undefined) {
        res.writeHead(route.status, {
            'content-type': 'text/html; charset=utf-8',
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'",
            ...route.headers,
        });
        res.end(route.html);
        return;
    }
    sendJson(res, route.status, route.json ?? {}, route.headers);
}
/**
 * OAuth 2.1 authorization-server routes:
 * - `/.well-known/oauth-authorization-server[.json|/mcp]` — RFC 8414 metadata
 * - `POST /oauth/client-metadata` — 2026-07-28 CIMD client onboarding (the preferred path)
 * - `GET /oauth/client-metadata/{client_id}` — read back one CIMD document
 * - `POST /oauth/register` — RFC 7591 dynamic client registration (deprecated legacy path)
 * - `GET|PUT|DELETE /oauth/register/{client_id}` — RFC 7592 client management
 * - `GET /oauth/authorize` — authorization-code + PKCE flow (relayed to Google)
 * - `GET /oauth/callback/google` — Google OAuth relay callback
 * - `POST /oauth/token` — authorization_code (PKCE-verified) and refresh_token grants
 * - `POST /oauth/revoke` — RFC 7009 token revocation
 * Returns undefined when the path is not an authorization-server route.
 */
async function handleOAuthAuthorizationServerRoutes(oauthServer, url, req, config) {
    const path = url.pathname;
    if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server.json' || path === '/.well-known/oauth-authorization-server/mcp') {
        if (req.method !== 'GET') {
            return { status: 405, json: { error: 'method_not_allowed' }, headers: { allow: 'GET' } };
        }
        return { status: 200, json: oauthServer.metadata(), headers: { 'cache-control': 'no-store' } };
    }
    // CIMD (2026-07-28) — client-id metadata document onboarding.
    if (path === '/oauth/client-metadata') {
        if (req.method !== 'POST') {
            return { status: 405, json: { error: 'method_not_allowed' }, headers: { allow: 'POST' } };
        }
        const body = await readJsonBody(req, config.MCP_MAX_BODY_BYTES);
        return oauthServer.registerClientMetadata(body);
    }
    if (path.startsWith('/oauth/client-metadata/') && req.method === 'GET') {
        const clientId = safeDecodeURIComponent(path.slice('/oauth/client-metadata/'.length));
        if (clientId === undefined) {
            return { status: 400, json: { error: 'invalid_client_id', error_description: 'The client id path segment is not validly encoded.' }, headers: { 'cache-control': 'no-store' } };
        }
        return oauthServer.clientMetadataDocument(clientId);
    }
    if (path === '/oauth/authorize' && req.method === 'GET') {
        return oauthServer.authorize(url.searchParams);
    }
    if (path === '/oauth/callback/google' && req.method === 'GET') {
        return oauthServer.googleCallback(url.searchParams);
    }
    if (path === '/oauth/register' || path.startsWith('/oauth/register/')) {
        const rawClientId = path === '/oauth/register' ? undefined : path.slice('/oauth/register/'.length);
        let clientId;
        if (rawClientId !== undefined) {
            const decoded = safeDecodeURIComponent(rawClientId);
            if (decoded === undefined) {
                return { status: 400, json: { error: 'invalid_client_id', error_description: 'The client id path segment is not validly encoded.' }, headers: { 'cache-control': 'no-store' } };
            }
            clientId = decoded;
        }
        if (!clientId && req.method === 'POST') {
            const body = await readJsonBody(req, config.MCP_MAX_BODY_BYTES);
            return oauthServer.registerClient(body);
        }
        if (clientId && (req.method === 'GET' || req.method === 'PUT' || req.method === 'DELETE')) {
            const bearer = req.headers.authorization?.toLowerCase().startsWith('bearer ')
                ? req.headers.authorization.slice(7).trim()
                : undefined;
            const body = req.method === 'PUT' ? await readJsonBody(req, config.MCP_MAX_BODY_BYTES) : undefined;
            return oauthServer.manageClient(clientId, req.method, bearer, body);
        }
        return { status: 405, json: { error: 'method_not_allowed' }, headers: { allow: clientId ? 'GET, PUT, DELETE' : 'POST' } };
    }
    if (path === '/oauth/token' || path === '/oauth/revoke') {
        if (req.method !== 'POST') {
            return { status: 405, json: { error: 'method_not_allowed' }, headers: { allow: 'POST' } };
        }
        const raw = await readBody(req, Math.min(config.MCP_MAX_BODY_BYTES, 64 * 1024));
        const form = parseForm(raw);
        const basic = OAuthAuthorizationServer.parseBasicAuth(req.headers.authorization);
        const credentials = basic ?? { clientId: form.client_id, clientSecret: form.client_secret };
        if (path === '/oauth/token') {
            return oauthServer.token(form, credentials);
        }
        return oauthServer.revoke(form, credentials);
    }
    return undefined;
}
function safeDecodeURIComponent(value) {
    try {
        return decodeURIComponent(value);
    }
    catch {
        return undefined;
    }
}
async function readJsonBody(req, limitBytes) {
    const raw = await readBody(req, limitBytes);
    if (!raw)
        return {};
    try {
        return JSON.parse(raw);
    }
    catch {
        return null;
    }
}
export async function startHttpServer(config, logger) {
    const loopback = isLoopbackHost(config.HOST);
    if (!config.MCP_HTTP_BEARER_TOKEN &&
        !(config.MCP_HTTP_BEARER_TOKENS && config.MCP_HTTP_BEARER_TOKENS.size > 0) &&
        !config.MCP_HTTP_OAUTH_SERVER_ENABLED &&
        !(loopback && config.ALLOW_UNAUTHENTICATED_LOOPBACK)) {
        throw new Error('MCP_HTTP_BEARER_TOKEN (or MCP_HTTP_BEARER_TOKENS, or MCP_HTTP_OAUTH_SERVER_ENABLED) is required for HTTP transport (or set ALLOW_UNAUTHENTICATED_LOOPBACK=true on loopback only).');
    }
    const shared = createSharedPlatform({ config, logger });
    await registerApprovedDiscoveryTools(shared, config);
    const normalizedHost = config.HOST.includes(':') && !config.HOST.startsWith('[') ? `[${config.HOST}]` : config.HOST;
    const serverBaseUrl = config.MCP_HTTP_PUBLIC_URL ?? `http://${normalizedHost}:${config.PORT}`;
    let oauthServer;
    if (config.MCP_HTTP_OAUTH_SERVER_ENABLED) {
        if (!config.GOOGLE_OAUTH_CLIENT_ID || !config.GOOGLE_OAUTH_CLIENT_SECRET) {
            throw new Error('MCP_HTTP_OAUTH_SERVER_ENABLED requires GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET (the authorization-server flow relays to Google).');
        }
        if (!config.GOOGLE_MCP_MASTER_KEY) {
            throw new Error('MCP_HTTP_OAUTH_SERVER_ENABLED requires GOOGLE_MCP_MASTER_KEY (Google tokens are persisted in the encrypted token store).');
        }
        const googleScopes = config.MCP_HTTP_OAUTH_GOOGLE_SCOPES && config.MCP_HTTP_OAUTH_GOOGLE_SCOPES.length > 0
            ? config.MCP_HTTP_OAUTH_GOOGLE_SCOPES
            : (SCOPE_PRESETS[config.MCP_HTTP_OAUTH_GOOGLE_PRESET] ?? SCOPE_PRESETS['everything-ro']).scopes;
        oauthServer = new OAuthAuthorizationServer({
            baseUrl: serverBaseUrl,
            googleScopes,
            accessTokenTtlSeconds: config.MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS,
            logger,
            googleRelay: {
                createAuthorizationUrl: (scopes, state) => shared.oauthManager.createAuthorizationUrl(scopes, state),
                exchangeCode: (accountId, code, codeVerifier, scopes) => shared.oauthManager.exchangeCode(accountId, code, codeVerifier, scopes),
            },
            ...(config.MCP_HTTP_DOCUMENTATION_URL ? { serviceDocumentationUrl: config.MCP_HTTP_DOCUMENTATION_URL } : {}),
            // Trusted publisher JWKS for CIMD software statements — self-supplied
            // client jwks documents are never used for signature verification.
            ...(config.MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS
                ? (() => {
                    try {
                        return { softwareStatementJwks: JSON.parse(config.MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS) };
                    }
                    catch (err) {
                        throw new Error(`MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS must be a JSON object like {"keys":[...]}: ${err instanceof Error ? err.message : String(err)}`);
                    }
                })()
                : {}),
            // Pluggable state persistence (single-instance restarts).
            ...(config.MCP_HTTP_OAUTH_STATE_PATH
                ? {
                    stateStore: new FileOAuthStateStore(config.MCP_HTTP_OAUTH_STATE_PATH, config.GOOGLE_MCP_MASTER_KEY, logger),
                }
                : {}),
            // Workspace 2027 hooks: revoke/delete purges that account's cached Google data.
            onTokensRevoked: (accountAlias) => {
                const purged = shared.responseCache.purgeAccount(accountAlias);
                if (purged > 0) {
                    logger.info({ event: 'cache_purge', accountAlias, purged }, 'Purged cached reads for revoked session');
                }
            },
        });
        await oauthServer.init();
        const expectedGoogleRedirect = `${serverBaseUrl}/oauth/callback/google`;
        if (config.GOOGLE_OAUTH_REDIRECT_URI !== expectedGoogleRedirect) {
            logger.warn({ configured: config.GOOGLE_OAUTH_REDIRECT_URI, expected: expectedGoogleRedirect }, 'GOOGLE_OAUTH_REDIRECT_URI does not match the authorization-server callback URL; set it (and register it in the Google Cloud console) so the relayed authorization-code flow completes.');
        }
    }
    const mcpFetchHandler = createMcpHandler(() => buildMcpServer(shared, { deferredTools: config.MCP_DEFERRED_TOOLS }), {
        maxRequestBodySize: config.MCP_MAX_BODY_BYTES,
        onerror: (err) => logger.error({ err }, 'MCP handler error'),
    });
    const nodeMcpHandler = toNodeHandler(mcpFetchHandler, {
        maxRequestBodySize: config.MCP_MAX_BODY_BYTES,
        onerror: (err) => logger.error({ err }, 'MCP node adapter error'),
    });
    shared.setChangeNotifier(mcpFetchHandler.notify);
    const rateLimiter = new RateLimiter({ requestsPerMinute: config.MCP_RATE_LIMIT_RPM });
    // The public URL hostname (when configured) is always accepted so Docker /
    // reverse-proxy deployments (HOST=0.0.0.0 behind a public hostname) pass
    // Host-header validation.
    const publicUrlHost = (() => {
        if (!config.MCP_HTTP_PUBLIC_URL)
            return undefined;
        try {
            const hostname = new URL(config.MCP_HTTP_PUBLIC_URL).hostname;
            return hostname.includes(':') ? `[${hostname}]` : hostname;
        }
        catch {
            return undefined;
        }
    })();
    const allowedHosts = [
        ...new Set(loopback
            ? ['127.0.0.1', 'localhost', '[::1]']
            : [normalizedHost, ...(publicUrlHost ? [publicUrlHost] : []), '127.0.0.1', 'localhost']),
    ];
    const validateHost = hostHeaderValidation(allowedHosts);
    const resolveAuth = (req) => {
        if (config.MCP_HTTP_BEARER_TOKENS && config.MCP_HTTP_BEARER_TOKENS.size > 0) {
            for (const [alias, token] of config.MCP_HTTP_BEARER_TOKENS) {
                if (verifyBearerTokenConstantTime(req.headers.authorization, token)) {
                    return { ok: true, accountAlias: alias, authSubject: `alias:${alias}` };
                }
            }
        }
        if (config.MCP_HTTP_BEARER_TOKEN) {
            if (verifyBearerTokenConstantTime(req.headers.authorization, config.MCP_HTTP_BEARER_TOKEN)) {
                return { ok: true, accountAlias: 'default', authSubject: 'token:default' };
            }
        }
        // Bearer tokens issued by the built-in OAuth 2.1 authorization server
        // (authorization-code + PKCE flow relayed to Google).
        if (oauthServer) {
            const bearer = req.headers.authorization?.toLowerCase().startsWith('bearer ')
                ? req.headers.authorization.slice(7).trim()
                : undefined;
            const resolved = oauthServer.authenticate(bearer);
            if (resolved) {
                return { ok: true, accountAlias: resolved.accountAlias, authSubject: `oauth-client:${resolved.clientId}` };
            }
        }
        if ((config.MCP_HTTP_BEARER_TOKENS && config.MCP_HTTP_BEARER_TOKENS.size > 0) || config.MCP_HTTP_BEARER_TOKEN || oauthServer) {
            return { ok: false };
        }
        return { ok: loopback && config.ALLOW_UNAUTHENTICATED_LOOPBACK, accountAlias: 'default', authSubject: clientSubject(req) };
    };
    const resourceMetadata = () => ({
        resource: config.MCP_HTTP_PUBLIC_URL ?? `http://${normalizedHost}:${config.PORT}/mcp`,
        ...(config.MCP_HTTP_DOCUMENTATION_URL ? { resource_documentation: config.MCP_HTTP_DOCUMENTATION_URL } : {}),
        scopes_required: ['mcp:google-ecosystem'],
        ...(oauthServer
            ? { authorization_servers: [serverBaseUrl] }
            : config.MCP_HTTP_OAUTH_ISSUER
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
        // OAuth 2.1 authorization-server surface (RFC 8414 / RFC 7591 / RFC 7592
        // / RFC 6749 + RFC 7636 / RFC 7009) — only when explicitly enabled.
        if (oauthServer) {
            let oauthResponse;
            try {
                oauthResponse = await handleOAuthAuthorizationServerRoutes(oauthServer, url, req, config);
            }
            catch (err) {
                // Malformed bodies / oversized payloads / bad %-escapes must map to
                // 400/413 responses, never unhandled rejections.
                const bodyStatus = err.statusCode;
                const status = bodyStatus === 413 ? 413 : 400;
                logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'OAuth route error');
                if (status === 413) {
                    sendJson(res, 413, { error: 'invalid_request', error_description: 'Request body too large.' });
                }
                else {
                    sendJson(res, 400, {
                        error: 'invalid_request',
                        error_description: 'The OAuth request could not be parsed (malformed encoding or body).',
                    });
                }
                return;
            }
            if (oauthResponse) {
                await sendOAuthResponse(res, oauthResponse);
                return;
            }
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
                error_description: oauthServer
                    ? 'Provide a bearer token issued by this server (OAuth 2.1 authorization-code flow) or one of the MCP_HTTP_BEARER_TOKENS static tokens.'
                    : 'Provide a valid bearer token. MCP_HTTP_BEARER_TOKENS defines the accepted per-user tokens.',
                resource_metadata: `${serverBaseUrl}/.well-known/oauth-protected-resource`,
            }, {
                'www-authenticate': `Bearer resource_metadata="${serverBaseUrl}/.well-known/oauth-protected-resource"`,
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
            await runWithAccountScope({
                accountAlias: auth.accountAlias ?? 'default',
                authSubject: auth.authSubject ?? clientSubject(req),
                // W3C Trace Context (SEP-414) capture for tool-audit correlation.
                traceparent: typeof req.headers.traceparent === 'string' ? req.headers.traceparent : undefined,
                tracestate: typeof req.headers.tracestate === 'string' ? req.headers.tracestate : undefined,
                baggage: typeof req.headers.baggage === 'string' ? req.headers.baggage : undefined,
            }, () => nodeMcpHandler(req, res));
        }
        catch (error) {
            logger.error({ err: error }, 'Unhandled MCP HTTP error');
            if (!res.headersSent) {
                sendJson(res, 500, { error: 'Internal Server Error' });
            }
        }
    });
    server.headersTimeout = 15_000;
    // The HTTP request timeout must never cut off tools that legitimately run
    // longer than 30s (MCP_TOOL_TIMEOUT_MS is configurable up to 600s).
    server.requestTimeout = Math.max(30_000, config.MCP_TOOL_TIMEOUT_MS + 15_000);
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
        oauthAuthorizationServer: config.MCP_HTTP_OAUTH_SERVER_ENABLED,
        rateLimitRpm: config.MCP_RATE_LIMIT_RPM,
        readCacheTtlMs: config.MCP_READ_CACHE_TTL_MS,
    }, 'Unified Google Ecosystem MCP Server listening');
    const shutdown = () => {
        logger.info('Shutting down HTTP server');
        // Workspace 2027 disconnect rule: purge every cached Google read on disconnect.
        shared.responseCache.clear();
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