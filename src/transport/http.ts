import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { hostHeaderValidation, toNodeHandler } from '@modelcontextprotocol/node';
import type { AppConfig } from '../config/env.js';
import type { AppLogger } from '../logging/logger.js';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { exportMetricsOtlp } from '../engine/reliability.js';
import { isOriginAllowed, verifyBearerTokenConstantTime } from '../security/policy.js';
import { RateLimiter, type RateLimiterLike } from '../security/rate-limiter.js';
import { DistributedRateLimiter, UpstashRateLimitStore } from '../security/distributed-rate-limiter.js';
import { runWithAccountScope } from '../server/request-context.js';
import { buildMcpServer, createSharedPlatform, registerApprovedDiscoveryTools } from '../server/create-server.js';
import { OAuthAuthorizationServer, type OAuthRouteResponse } from '../auth/authorization-server.js';
import { FileOAuthStateStore } from '../auth/oauth-state-store.js';
import { FirestoreOAuthStateStore, UpstashOAuthStateStore } from '../auth/distributed-oauth-state-store.js';
import { GoogleAuth } from 'google-auth-library';
import { SCOPE_PRESETS, toReadOnlyScopes } from '../auth/types.js';

function sendJson(res: ServerResponse, statusCode: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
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

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

/**
 * Rate-limit bucket subject for one request.
 *
 * MCP_TRUST_PROXY_HOPS (default 0) opts into X-Forwarded-For parsing for
 * deployments behind known reverse proxies (MED-003): with N trusted hops,
 * the client IP is taken N entries from the RIGHT of the header (the suffix
 * appended by this server's own trusted proxies). With 0 (default) the header
 * is never trusted — a spoofed X-Forwarded-For cannot mint rate-limit
 * buckets. Only IP-shaped values are accepted so a spoofed arbitrary string
 * can never become a bucket key.
 */
function clientSubject(req: IncomingMessage, trustProxyHops = 0): string {
  if (trustProxyHops > 0) {
    const forwarded = req.headers['x-forwarded-for'];
    const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
    if (typeof raw === 'string' && raw.length > 0) {
      const hops = raw.split(',').map((v) => v.trim()).filter((v) => v.length > 0);
      const index = hops.length - trustProxyHops;
      const candidate = index >= 0 && index < hops.length ? hops[index] : undefined;
      if (candidate) {
        const bare = candidate.startsWith('[') && candidate.endsWith(']') ? candidate.slice(1, -1) : candidate;
        if (bare.length <= 45 && isIP(bare) !== 0) return bare;
      }
    }
  }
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

async function readBody(req: IncomingMessage, limitBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of req) {
    received += (chunk as Buffer).length;
    if (received > limitBytes) {
      const err = new Error('Body too large.') as Error & { statusCode?: number };
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseForm(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of body.split('&')) {
    const sep = pair.indexOf('=');
    if (sep < 0) continue;
    try {
      const key = decodeURIComponent(pair.slice(0, sep).replace(/\+/g, ' '));
      const value = decodeURIComponent(pair.slice(sep + 1).replace(/\+/g, ' '));
      out[key] = value;
    } catch {
      // Malformed % escapes in one pair never abort the whole form.
    }
  }
  return out;
}

async function sendOAuthResponse(res: ServerResponse, route: OAuthRouteResponse): Promise<void> {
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
async function handleOAuthAuthorizationServerRoutes(
  oauthServer: OAuthAuthorizationServer,
  url: URL,
  req: IncomingMessage,
  config: AppConfig,
): Promise<OAuthRouteResponse | undefined> {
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
    let clientId: string | undefined;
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

function safeDecodeURIComponent(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

async function readJsonBody(req: IncomingMessage, limitBytes: number): Promise<unknown> {
  const raw = await readBody(req, limitBytes);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function buildOAuthStateStore(config: AppConfig, logger: AppLogger) {
  const backend = config.MCP_HTTP_OAUTH_STATE_BACKEND ?? (config.MCP_HTTP_OAUTH_STATE_PATH ? 'file' : undefined);
  if (!backend) return undefined;
  if (!config.GOOGLE_MCP_MASTER_KEY) {
    throw new Error('GOOGLE_MCP_MASTER_KEY is required when an OAuth state backend is configured.');
  }
  if (backend === 'file') {
    if (!config.MCP_HTTP_OAUTH_STATE_PATH) {
      throw new Error('MCP_HTTP_OAUTH_STATE_PATH is required when MCP_HTTP_OAUTH_STATE_BACKEND=file.');
    }
    return new FileOAuthStateStore(config.MCP_HTTP_OAUTH_STATE_PATH, config.GOOGLE_MCP_MASTER_KEY, logger);
  }
  if (backend === 'upstash') {
    if (!config.UPSTASH_REDIS_REST_URL || !config.UPSTASH_REDIS_REST_TOKEN) {
      throw new Error('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required when MCP_HTTP_OAUTH_STATE_BACKEND=upstash.');
    }
    return new UpstashOAuthStateStore({
      restUrl: config.UPSTASH_REDIS_REST_URL,
      token: config.UPSTASH_REDIS_REST_TOKEN,
      masterKey: config.GOOGLE_MCP_MASTER_KEY,
      logger,
    });
  }
  if (!config.MCP_HTTP_OAUTH_FIRESTORE_PROJECT) {
    throw new Error('MCP_HTTP_OAUTH_FIRESTORE_PROJECT is required when MCP_HTTP_OAUTH_STATE_BACKEND=firestore.');
  }
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/datastore'] });
  return new FirestoreOAuthStateStore({
    projectId: config.MCP_HTTP_OAUTH_FIRESTORE_PROJECT,
    databaseId: config.MCP_HTTP_OAUTH_FIRESTORE_DATABASE,
    collection: config.MCP_HTTP_OAUTH_FIRESTORE_COLLECTION,
    documentId: config.MCP_HTTP_OAUTH_FIRESTORE_DOCUMENT,
    masterKey: config.GOOGLE_MCP_MASTER_KEY,
    logger,
    getAccessToken: async () => {
      const client = await auth.getClient();
      const token = await client.getAccessToken();
      if (!token.token) throw new Error('Could not obtain an ADC access token for Firestore OAuth state.');
      return token.token;
    },
  });
}

export async function startHttpServer(config: AppConfig, logger: AppLogger) {
  const loopback = isLoopbackHost(config.HOST);
  if (
    !config.MCP_HTTP_BEARER_TOKEN &&
    !(config.MCP_HTTP_BEARER_TOKENS && config.MCP_HTTP_BEARER_TOKENS.size > 0) &&
    !config.MCP_HTTP_OAUTH_SERVER_ENABLED &&
    !(loopback && config.ALLOW_UNAUTHENTICATED_LOOPBACK)
  ) {
    throw new Error(
      'MCP_HTTP_BEARER_TOKEN (or MCP_HTTP_BEARER_TOKENS, or MCP_HTTP_OAUTH_SERVER_ENABLED) is required for HTTP transport (or set ALLOW_UNAUTHENTICATED_LOOPBACK=true on loopback only).',
    );
  }

  const shared = createSharedPlatform({ config, logger });
  await registerApprovedDiscoveryTools(shared, config);

  // P0-8: the OAuth authorization-server surface must not run unthrottled.
  if (config.MCP_HTTP_OAUTH_SERVER_ENABLED && config.MCP_RATE_LIMIT_RPM === 0) {
    throw new Error(
      'MCP_RATE_LIMIT_RPM=0 disables rate limiting and is not allowed when MCP_HTTP_OAUTH_SERVER_ENABLED=true. Set a non-zero requests-per-minute budget (default 120 for HTTP).',
    );
  }

  const normalizedHost = config.HOST.includes(':') && !config.HOST.startsWith('[') ? `[${config.HOST}]` : config.HOST;
  // Normalised deployment base URL (trailing slashes stripped once) — every
  // derived path (/oauth/*, /.well-known/*) is built from this so a trailing
  // slash can never produce //oauth/callback/google-style URLs.
  const serverBaseUrl = (config.MCP_HTTP_PUBLIC_URL ?? `http://${normalizedHost}:${config.PORT}`).replace(/\/+$/, '');
  // The protected-resource identifier: the MCP endpoint itself (…/mcp).
  const mcpResourceUrl = (() => {
    if (!config.MCP_HTTP_PUBLIC_URL) return `http://${normalizedHost}:${config.PORT}/mcp`;
    const asUrl = new URL(serverBaseUrl);
    return asUrl.pathname.replace(/\/+$/, '').endsWith('/mcp') ? asUrl.toString() : `${serverBaseUrl}/mcp`;
  })();

  let oauthServer: OAuthAuthorizationServer | undefined;
  if (config.MCP_HTTP_OAUTH_SERVER_ENABLED) {
    if (!config.GOOGLE_OAUTH_CLIENT_ID || !config.GOOGLE_OAUTH_CLIENT_SECRET) {
      throw new Error('MCP_HTTP_OAUTH_SERVER_ENABLED requires GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET (the authorization-server flow relays to Google).');
    }
    if (!config.GOOGLE_MCP_MASTER_KEY) {
      throw new Error('MCP_HTTP_OAUTH_SERVER_ENABLED requires GOOGLE_MCP_MASTER_KEY (Google tokens are persisted in the encrypted token store).');
    }
    if (config.MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS && !config.MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS) {
      throw new Error('MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS=true requires MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS (trusted publisher JWKS).');
    }
    let googleScopes: readonly string[];
    if (config.MCP_HTTP_OAUTH_GOOGLE_SCOPES && config.MCP_HTTP_OAUTH_GOOGLE_SCOPES.length > 0) {
      googleScopes = config.MCP_HTTP_OAUTH_GOOGLE_SCOPES;
    } else {
      // MED-004: an unknown MCP_HTTP_OAUTH_GOOGLE_PRESET must FAIL startup —
      // the previous silent fallback to everything-ro widened the Google
      // consent screen to every restricted read scope on a config typo.
      const preset = SCOPE_PRESETS[config.MCP_HTTP_OAUTH_GOOGLE_PRESET];
      if (!preset) {
        throw new Error(
          `MCP_HTTP_OAUTH_GOOGLE_PRESET "${config.MCP_HTTP_OAUTH_GOOGLE_PRESET}" is not a known scope preset. Valid presets: ${Object.keys(SCOPE_PRESETS).join(', ')}. Or set MCP_HTTP_OAUTH_GOOGLE_SCOPES to an explicit comma-separated scope list.`,
        );
      }
      googleScopes = preset.scopes;
    }
    // M-09: READ_ONLY must not ask Google for write authority, even if the
    // configured preset or explicit scope list contains write scopes.
    if (config.READ_ONLY) {
      googleScopes = toReadOnlyScopes(googleScopes);
    }
    const oauthStateStore = buildOAuthStateStore(config, logger);
    oauthServer = new OAuthAuthorizationServer({
      baseUrl: serverBaseUrl,
      googleScopes,
      accessTokenTtlSeconds: config.MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS,
      logger,
      googleRelay: {
        createAuthorizationUrl: (scopes, state) => shared.oauthManager.createAuthorizationUrl(scopes, state),
        exchangeCode: (accountId, code, codeVerifier, scopes) =>
          shared.oauthManager.exchangeCode(accountId, code, codeVerifier, scopes),
        // T-003: purging the per-client Google token-store alias on OAuth
        // client deletion — a re-registered client_id starts from a clean slate.
        deleteAccount: (accountId) => shared.oauthManager.deleteAccount(accountId),
        revokeUpstream: (accountId) => shared.oauthManager.revokeUpstream(accountId),
        hasAccount: (accountId) => shared.oauthManager.hasAccount(accountId),
      },
      ...(config.MCP_HTTP_DOCUMENTATION_URL ? { serviceDocumentationUrl: config.MCP_HTTP_DOCUMENTATION_URL } : {}),
      // P1-2: canonical MCP resource URI for RFC 8707 resource indicators.
      mcpResourceUrl,
      // S-05: optional redirect host allowlist and signed-statement requirement.
      ...(config.MCP_HTTP_OAUTH_ALLOWED_REDIRECT_HOSTS
        ? { allowedRedirectHosts: config.MCP_HTTP_OAUTH_ALLOWED_REDIRECT_HOSTS }
        : {}),
      requireSignedStatements: config.MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS,
      // Trusted publisher JWKS for CIMD software statements — self-supplied
      // client jwks documents are never used for signature verification.
      ...(config.MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS
        ? (() => {
            try {
              return { softwareStatementJwks: JSON.parse(config.MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS) };
            } catch (err) {
              throw new Error(
                `MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS must be a JSON object like {"keys":[...]}: ${
                  err instanceof Error ? err.message : String(err)
                }`,
              );
            }
          })()
        : {}),
      // Pluggable state persistence (file, Upstash Redis REST, or Firestore REST).
      ...(oauthStateStore ? { stateStore: oauthStateStore } : {}),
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
      logger.warn(
        { configured: config.GOOGLE_OAUTH_REDIRECT_URI, expected: expectedGoogleRedirect },
        'GOOGLE_OAUTH_REDIRECT_URI does not match the authorization-server callback URL; set it (and register it in the Google Cloud console) so the relayed authorization-code flow completes.',
      );
    }
  }

  const mcpFetchHandler = createMcpHandler(() => buildMcpServer(shared, { deferredTools: config.MCP_DEFERRED_TOOLS }), {
    maxRequestBodySize: config.MCP_MAX_BODY_BYTES,
    onerror: (err: unknown) => logger.error({ err }, 'MCP handler error'),
  });
  const nodeMcpHandler = toNodeHandler(mcpFetchHandler, {
    maxRequestBodySize: config.MCP_MAX_BODY_BYTES,
    onerror: (err: unknown) => logger.error({ err }, 'MCP node adapter error'),
  });

  shared.setChangeNotifier(mcpFetchHandler.notify);

  // P3 #18: optional OTLP metrics push (unref'd timer; cleared on server close).
  const otlpTimer = config.MCP_OTLP_ENDPOINT
    ? setInterval(() => { void exportMetricsOtlp(config.MCP_OTLP_ENDPOINT!, shared.engine.metricsCollector); }, 60_000)
    : undefined;
  if (otlpTimer) otlpTimer.unref();

  let rateLimiter: RateLimiterLike;
  if (config.MCP_RATE_LIMIT_BACKEND === 'upstash') {
    if (!config.UPSTASH_REDIS_REST_URL || !config.UPSTASH_REDIS_REST_TOKEN) {
      throw new Error('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required when MCP_RATE_LIMIT_BACKEND=upstash.');
    }
    rateLimiter = new DistributedRateLimiter({
      requestsPerMinute: config.MCP_RATE_LIMIT_RPM,
      store: new UpstashRateLimitStore({
        restUrl: config.UPSTASH_REDIS_REST_URL,
        token: config.UPSTASH_REDIS_REST_TOKEN,
      }),
    });
  } else {
    rateLimiter = new RateLimiter({ requestsPerMinute: config.MCP_RATE_LIMIT_RPM });
  }

  // The public URL hostname (when configured) is always accepted so Docker /
  // reverse-proxy deployments (HOST=0.0.0.0 behind a public hostname) pass
  // Host-header validation.
  const publicUrlHost = (() => {
    if (!config.MCP_HTTP_PUBLIC_URL) return undefined;
    try {
      const hostname = new URL(config.MCP_HTTP_PUBLIC_URL).hostname;
      return hostname.includes(':') ? `[${hostname}]` : hostname;
    } catch {
      return undefined;
    }
  })();
  const allowedHosts = [
    ...new Set(
      loopback
        ? ['127.0.0.1', 'localhost', '[::1]']
        : [normalizedHost, ...(publicUrlHost ? [publicUrlHost] : []), '127.0.0.1', 'localhost'],
    ),
  ];
  const validateHost = hostHeaderValidation(allowedHosts);

  interface AuthResolution {
    ok: boolean;
    accountAlias?: string;
    authSubject?: string;
  }

  const resolveAuth = (req: IncomingMessage): AuthResolution => {
    if (config.MCP_HTTP_BEARER_TOKENS && config.MCP_HTTP_BEARER_TOKENS.size > 0) {
      for (const [alias, token] of config.MCP_HTTP_BEARER_TOKENS) {
        if (verifyBearerTokenConstantTime(req.headers.authorization, token)) {
          return { ok: true, accountAlias: alias, authSubject: `alias:${alias}` };
        }
      }
    }
    if (config.MCP_HTTP_BEARER_TOKEN) {
      if (verifyBearerTokenConstantTime(req.headers.authorization, config.MCP_HTTP_BEARER_TOKEN)) {
        // M-04: a single static token authenticates the deployment, not one
        // Google account. Leave accountAlias unset so _account can select a
        // stored alias (create-server falls back to 'default').
        return { ok: true, authSubject: 'token:default' };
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
    // M-04: same as the single-token path — an unauthenticated loopback
    // deployment is single-user, so _account remains selectable.
    return { ok: loopback && config.ALLOW_UNAUTHENTICATED_LOOPBACK, authSubject: clientSubject(req, config.MCP_TRUST_PROXY_HOPS) };
  };

  const resourceMetadata = () => ({
    resource: mcpResourceUrl,
    ...(config.MCP_HTTP_DOCUMENTATION_URL ? { resource_documentation: config.MCP_HTTP_DOCUMENTATION_URL } : {}),
    scopes_supported: ['mcp:google-ecosystem'], // RFC 9728 §2
    ...(oauthServer
      ? { authorization_servers: [serverBaseUrl] }
      : config.MCP_HTTP_OAUTH_ISSUER
        ? { authorization_servers: [config.MCP_HTTP_OAUTH_ISSUER] }
        : {}),
    bearer_methods_supported: ['header'], // RFC 9728 §2 (bearer token sent in Authorization header)
  });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${req.headers.host ?? `${normalizedHost}:${config.PORT}`}`);
    } catch {
      sendJson(res, 400, { error: 'Bad Request: invalid URL or Host header' });
      return;
    }

    if (!validateHost(req, res)) {
      return;
    }

    if (url.pathname === '/healthz' && req.method === 'GET') {
      // L-01: unauthenticated liveness probe only — no Node version / tool
      // counts / posture leak to unauthenticated callers.
      sendJson(res, 200, { status: 'ok' });
      return;
    }

    // RFC 9728: OAuth 2.0 Protected Resource Metadata for MCP clients.
    // P3 #18: readiness probe — checks token-store path accessibility (vs liveness).
    if (url.pathname === '/readyz' && req.method === 'GET') {
      try {
        const storePath = config.GOOGLE_MCP_TOKEN_STORE_PATH;
        if (existsSync(storePath)) {
          accessSync(storePath, constants.R_OK);
          if (!statSync(storePath).isFile()) throw new Error('token store path is not a file');
        } else {
          // A fresh deployment has no .data directory yet; the encrypted
          // token store creates it on demand. Only an existing unwritable
          // parent makes the server not ready.
          const parent = dirname(storePath);
          if (existsSync(parent)) accessSync(parent, constants.W_OK | constants.X_OK);
        }
        sendJson(res, 200, { status: 'ready' });
      } catch {
        sendJson(res, 503, { status: 'not_ready' });
      }
      return;
    }

    // P3 #18: Prometheus metrics (authenticated, only when enabled).
    if (url.pathname === '/metrics' && req.method === 'GET') {
      if (!config.MCP_METRICS_ENABLED) {
        sendJson(res, 404, { error: 'Not Found' });
        return;
      }
      const mAuth = resolveAuth(req);
      if (!mAuth.ok) {
        sendJson(res, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
        return;
      }
      const body = shared.engine.metricsCollector.render();
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store' });
      res.end(body);
      return;
    }

    if (
      url.pathname === '/.well-known/oauth-protected-resource' ||
      url.pathname === '/.well-known/oauth-protected-resource.json' ||
      url.pathname === '/.well-known/oauth-protected-resource/mcp' ||
      url.pathname === '/.well-known/oauth-protected-resource/mcp.json'
    ) {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'GET' });
        return;
      }
      sendJson(res, 200, resourceMetadata());
      return;
    }

    // OAuth 2.1 authorization-server surface (RFC 8414 / RFC 7591 / RFC 7592
    // / RFC 6749 + RFC 7636 / RFC 7009) — only when explicitly enabled.
    // Rate limiting and Origin checks apply to this surface too: registration
    // and token endpoints must not be reachable unthrottled/unfiltered while
    // /mcp sits behind rateLimiter + isOriginAllowed.
    if (oauthServer) {
      const oauthPath = url.pathname;
      // Browser-redirect endpoints are exempt from the Origin check (the
      // navigation carrying the code back comes from Google's consent page).
      const isBrowserRedirectRoute = oauthPath === '/oauth/authorize' || oauthPath === '/oauth/callback/google';
      const isOauthRoute = oauthPath.startsWith('/oauth/') || oauthPath.startsWith('/.well-known/oauth-');
      if (isOauthRoute && !isBrowserRedirectRoute && !isOriginAllowed(req.headers.origin, config.MCP_ALLOWED_ORIGINS)) {
        sendJson(res, 403, { error: 'Origin not allowed' });
        return;
      }
      // IP-keyed rate limit ahead of the OAuth mutation endpoints — even
      // before authentication resolves a subject.
      const isOauthMutationRoute =
        oauthPath === '/oauth/register' ||
        oauthPath.startsWith('/oauth/register/') ||
        oauthPath === '/oauth/client-metadata' ||
        oauthPath === '/oauth/authorize' ||
        oauthPath === '/oauth/token' ||
        oauthPath === '/oauth/revoke';
      if (isOauthMutationRoute && rateLimiter.enabled) {
        let decision;
        try {
          decision = await rateLimiter.consume(clientSubject(req, config.MCP_TRUST_PROXY_HOPS));
        } catch (err) {
          logger.error({ err }, 'Rate limiter backend unavailable');
          sendJson(res, 503, { error: 'Service Unavailable', error_description: 'Rate limiter backend unavailable.' });
          return;
        }
        const { allowed, retryAfterSeconds } = decision;
        if (!allowed) {
          sendJson(
            res,
            429,
            { error: 'Too Many Requests', retryAfterSeconds },
            { 'retry-after': String(retryAfterSeconds) },
          );
          return;
        }
      }
      let oauthResponse: OAuthRouteResponse | undefined;
      try {
        oauthResponse = await handleOAuthAuthorizationServerRoutes(oauthServer, url, req, config);
      } catch (err) {
        // Malformed bodies / oversized payloads / bad %-escapes must map to
        // 400/413 responses, never unhandled rejections.
        const bodyStatus = (err as { statusCode?: number }).statusCode;
        const status = bodyStatus === 413 ? 413 : 400;
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'OAuth route error');
        if (status === 413) {
          sendJson(res, 413, { error: 'invalid_request', error_description: 'Request body too large.' });
        } else {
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
      sendJson(
        res,
        401,
        {
          error: 'unauthorized_resource',
          error_description: oauthServer
            ? 'Provide a bearer token issued by this server (OAuth 2.1 authorization-code flow) or one of the MCP_HTTP_BEARER_TOKENS static tokens.'
            : 'Provide a valid bearer token. MCP_HTTP_BEARER_TOKENS defines the accepted per-user tokens.',
          resource_metadata: `${serverBaseUrl}/.well-known/oauth-protected-resource`,
        },
        {
          'www-authenticate': `Bearer resource_metadata="${serverBaseUrl}/.well-known/oauth-protected-resource", scope="mcp:google-ecosystem"`,
        },
      );
      return;
    }

    if (rateLimiter.enabled) {
      let decision;
      try {
        decision = await rateLimiter.consume(auth.authSubject ?? clientSubject(req, config.MCP_TRUST_PROXY_HOPS));
      } catch (err) {
        logger.error({ err }, 'Rate limiter backend unavailable');
        sendJson(res, 503, { error: 'Service Unavailable', error_description: 'Rate limiter backend unavailable.' });
        return;
      }
      const { allowed, retryAfterSeconds } = decision;
      if (!allowed) {
        sendJson(
          res,
          429,
          { error: 'Too Many Requests', retryAfterSeconds },
          { 'retry-after': String(retryAfterSeconds) },
        );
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
      await runWithAccountScope(
        {
          // C-02 (M-04): only bind an alias when authentication actually
          // resolved one. Single-token / loopback paths leave it unset so
          // `_account` can select a stored alias (getRequestAccount returns
          // undefined and create-server falls back to requestedAlias/default).
          ...(auth.accountAlias !== undefined ? { accountAlias: auth.accountAlias } : {}),
          authSubject: auth.authSubject ?? clientSubject(req),
          // W3C Trace Context (SEP-414) capture for tool-audit correlation.
          traceparent: typeof req.headers.traceparent === 'string' ? req.headers.traceparent : undefined,
          tracestate: typeof req.headers.tracestate === 'string' ? req.headers.tracestate : undefined,
          baggage: typeof req.headers.baggage === 'string' ? req.headers.baggage : undefined,
        },
        () => nodeMcpHandler(req, res) as Promise<void>,
      );
    } catch (error) {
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

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.PORT, config.HOST, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  logger.info(
    {
      transport: 'http',
      host: config.HOST,
      port: config.PORT,
      tools: shared.registry.listTools().length,
      readOnly: config.READ_ONLY,
      multiUserAuth: Boolean(config.MCP_HTTP_BEARER_TOKENS?.size),
      oauthAuthorizationServer: config.MCP_HTTP_OAUTH_SERVER_ENABLED,
      rateLimitRpm: config.MCP_RATE_LIMIT_RPM,
      readCacheTtlMs: config.MCP_READ_CACHE_TTL_MS,
    },
    'Unified Google Ecosystem MCP Server listening',
  );

  let cleanedUp = false;
  let shuttingDown = false;
  const cleanup = async (): Promise<void> => {
    if (cleanedUp) return;
    cleanedUp = true;
    process.removeListener('SIGTERM', onSignal);
    process.removeListener('SIGINT', onSignal);
    // Flush any debounced OAuth AS state so the last 250ms of registrations/
    // token issuances survive the restart (BUG-002), then stop the sweep
    // timer (LOW-005).
    await oauthServer?.flush().catch((err) => logger.warn({ err }, 'OAuth state flush failed'));
    oauthServer?.close();
    if (otlpTimer) clearInterval(otlpTimer);
    // BUG-4: flush buffered audit records, close the policy watcher, and clear
    // account caches/task handles through the shared platform cleanup hook.
    await shared.close();
  };
  // Programmatic server.close() also cleans up shared resources (not just signals).
  server.once('close', () => {
    void cleanup();
  });
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down HTTP server');
    await cleanup();
    const forceTimer = setTimeout(() => {
      logger.flush();
      process.exit(1);
    }, 5_000);
    forceTimer.unref();
    await mcpFetchHandler
      .close()
      .catch((err) => logger.warn({ err }, 'Error closing MCP handler'))
      .then(() => {
        server.closeIdleConnections?.();
        server.close(() => {
          clearTimeout(forceTimer);
          logger.flush();
          process.exit(0);
        });
      });
  };
  function onSignal(): void {
    void shutdown();
  }
  process.once('SIGTERM', onSignal);
  process.once('SIGINT', onSignal);

  return server;
}
