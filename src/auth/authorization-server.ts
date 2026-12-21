import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AppLogger } from '../logging/logger.js';
import { assertValidAccountId } from './encrypted-token-store.js';

/**
 * OAuth 2.1 Authorization Server for the Streamable HTTP transport.
 *
 * Implements the surface an OAuth-capable MCP client expects from a host
 * (RFC 8414 metadata, RFC 7591/7592 dynamic client registration, the
 * authorization-code + PKCE flow of RFC 6749/7636, and RFC 7009 revocation)
 * while relaying the actual user consent to Google through the existing
 * OAuthManager (PKCE, offline tokens stored in the encrypted token store).
 *
 * Flow:
 *   1. MCP client registers dynamically (POST /oauth/register) — public
 *      (PKCE-only) or confidential (client_secret_post / basic) clients.
 *   2. GET /oauth/authorize validates client/redirect/PKCE and redirects to
 *      Google's consent page with the server's own opaque pending-id as the
 *      Google `state`.
 *   3. Google calls back at /oauth/callback/google; the code is exchanged for
 *      Google tokens (stored under a per-client alias), and the client is
 *      redirected back with a short-lived single-use authorization code.
 *   4. POST /oauth/token exchanges that code (PKCE S256-verified) for a local
 *      bearer access token + refresh token bound to the stored Google alias.
 *   5. /mcp accepts those local tokens as the HTTP bearer authentication
 *      (request-scoped account binding), alongside the static token maps.
 *
 * Everything is in-memory (clients, pending authorizations, codes, local
 * tokens); Google refresh tokens persist in the encrypted token store, so a
 * restart only requires re-running the client authorization, not a new
 * Google consent.
 */

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const AUTH_CODE_TTL_SECONDS = 600;
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_SCOPE = 'mcp:google-ecosystem';
const CLIENT_NAME_MAX = 100;

export interface RegisteredClient {
  clientId: string;
  clientName?: string;
  redirectUris: string[];
  grantTypes: string[];
  tokenEndpointAuthMethod: 'none' | 'client_secret_post' | 'client_secret_basic';
  clientSecret?: string;
  clientSecretHash?: Buffer;
  registrationAccessToken: string;
  createdAt: number;
}

interface PendingAuthorization {
  clientId: string;
  redirectUri: string;
  originalState: string;
  codeChallenge: string;
  scope: string;
  accountAlias: string;
  googleCodeVerifier: string;
  createdAt: number;
}

interface AuthorizationCodeRecord {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  accountAlias: string;
  expiresAt: number;
  used: boolean;
}

export interface LocalAccessToken {
  accountAlias: string;
  clientId: string;
  scopes: string[];
  expiresAt: number;
}

interface RefreshTokenRecord {
  accountAlias: string;
  clientId: string;
  scopes: string[];
  expiresAt: number;
  revoked: boolean;
}

export interface ClientCredentials {
  clientId: string | undefined;
  clientSecret: string | undefined;
}

/** One route response — the HTTP layer turns this into a node:http reply. */
export interface OAuthRouteResponse {
  status: number;
  /** JSON body (applied with content-type application/json). */
  json?: unknown;
  /** 302 redirect target (Location header). */
  redirectUrl?: string;
  /** Minimal HTML body (content-type text/html; charset=utf-8). */
  html?: string;
  headers: Record<string, string>;
}

export interface GoogleRelay {
  /** Create Google's authorization URL (PKCE verifier is retained internally). */
  createAuthorizationUrl(scopes: readonly string[], state: string): Promise<{ url: string; codeVerifier: string }>;
  /** Exchange the Google code and store it under the account alias. */
  exchangeCode(accountId: string, code: string, codeVerifier: string, scopes: readonly string[]): Promise<unknown>;
}

export interface AuthorizationServerOptions {
  /** Base URL of this HTTP deployment, without a trailing slash. */
  baseUrl: string;
  /** Google OAuth scopes requested during the relayed authorization. */
  googleScopes: readonly string[];
  /** Access-token lifetime in seconds (default 3600). */
  accessTokenTtlSeconds?: number;
  logger: AppLogger;
  clock?: () => number;
  googleRelay: GoogleRelay;
}

function base64url(input: Buffer): string {
  return input.toString('base64url');
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function timingSafeLookup<T>(
  candidates: Map<string, T>,
  token: string | undefined,
): { entry: T; token: string } | undefined {
  if (!token) return undefined;
  const tokenBuf = Buffer.from(token, 'utf8');
  for (const [key, entry] of candidates) {
    const keyBuf = Buffer.from(key, 'utf8');
    if (keyBuf.length === tokenBuf.length && timingSafeEqual(keyBuf, tokenBuf)) {
      return { entry, token: key };
    }
  }
  return undefined;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function htmlPage(title: string, detail: string): string {
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>',
    escapeHtml(title),
    '</title></head><body style="font-family: system-ui; max-width: 40rem; margin: 4rem auto; color: #1a1a1a;">',
    '<h1>',
    escapeHtml(title),
    '</h1><p>',
    escapeHtml(detail),
    '</p></body></html>',
  ].join('');
}

function errorJson(status: number, error: string, errorDescription: string, headers: Record<string, string> = {}): OAuthRouteResponse {
  return {
    status,
    json: { error, error_description: errorDescription },
    headers: { 'cache-control': 'no-store', ...headers },
  };
}

function isLoopbackUri(uri: URL): boolean {
  return uri.protocol === 'http:' && LOOPBACK_HOSTS.has(uri.hostname);
}

function isValidRedirectUri(raw: string): boolean {
  try {
    const uri = new URL(raw);
    if (uri.protocol === 'https:') return !uri.username && !uri.password;
    return isLoopbackUri(uri);
  } catch {
    return false;
  }
}

function sanitizeAlias(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  const candidate = cleaned.length > 0 ? `oauth-${cleaned}` : `oauth-client`;
  try {
    assertValidAccountId(candidate);
    return candidate;
  } catch {
    return `oauth-client-${randomBytes(4).toString('hex')}`;
  }
}

export class OAuthAuthorizationServer {
  private readonly baseUrl: string;
  private readonly googleScopes: readonly string[];
  private readonly accessTokenTtlSeconds: number;
  private readonly logger: AppLogger;
  private readonly clock: () => number;
  private readonly googleRelay: GoogleRelay;

  private readonly clients = new Map<string, RegisteredClient>();
  private readonly pending = new Map<string, PendingAuthorization>();
  private readonly codes = new Map<string, AuthorizationCodeRecord>();
  private readonly accessTokens = new Map<string, LocalAccessToken>();
  private readonly refreshTokens = new Map<string, RefreshTokenRecord>();

  constructor(options: AuthorizationServerOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.googleScopes = options.googleScopes;
    this.accessTokenTtlSeconds = options.accessTokenTtlSeconds ?? 3600;
    this.logger = options.logger;
    this.clock = options.clock ?? Date.now;
    this.googleRelay = options.googleRelay;
  }

  // ---------------------------------------------------------------- RFC 8414

  metadata(): Record<string, unknown> {
    return {
      issuer: this.baseUrl,
      authorization_endpoint: `${this.baseUrl}/oauth/authorize`,
      token_endpoint: `${this.baseUrl}/oauth/token`,
      registration_endpoint: `${this.baseUrl}/oauth/register`,
      revocation_endpoint: `${this.baseUrl}/oauth/revoke`,
      scopes_supported: [DEFAULT_SCOPE],
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      code_challenge_methods_supported: ['S256'],
      service_documentation: 'https://github.com/unified-google-mcp#readme',
      authorization_response_iss_parameter_supported: true,
    };
  }

  // ------------------------------------------------------- RFC 7591 / 7592

  registerClient(body: unknown): OAuthRouteResponse {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return errorJson(400, 'invalid_client_metadata', 'The registration request body must be a JSON object.');
    }
    const metadata = body as Record<string, unknown>;

    const redirectUrisRaw = metadata.redirect_uris;
    if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 8) {
      return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be a non-empty array (max 8 entries).');
    }
    const redirectUris: string[] = [];
    for (const raw of redirectUrisRaw) {
      if (typeof raw !== 'string' || !isValidRedirectUri(raw)) {
        return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be https or loopback http URLs (no fragments, no credentials).');
      }
      redirectUris.push(raw);
    }

    const grantTypesRaw = metadata.grant_types;
    const grantTypes = grantTypesRaw === undefined ? ['authorization_code', 'refresh_token'] : grantTypesRaw;
    if (
      !Array.isArray(grantTypes) ||
      grantTypes.length === 0 ||
      grantTypes.some((g) => g !== 'authorization_code' && g !== 'refresh_token')
    ) {
      return errorJson(400, 'invalid_client_metadata', 'Only the authorization_code and refresh_token grant types are supported.');
    }

    const authMethodRaw = metadata.token_endpoint_auth_method;
    const authMethod =
      authMethodRaw === undefined || authMethodRaw === 'none'
        ? 'none'
        : authMethodRaw === 'client_secret_post' || authMethodRaw === 'client_secret_basic'
          ? (authMethodRaw as 'client_secret_post' | 'client_secret_basic')
          : null;
    if (authMethod === null) {
      return errorJson(400, 'invalid_client_metadata', 'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.');
    }

    const clientNameRaw = metadata.client_name;
    const clientName =
      clientNameRaw === undefined ? undefined : typeof clientNameRaw === 'string' ? clientNameRaw.slice(0, CLIENT_NAME_MAX) : null;
    if (clientName === null) {
      return errorJson(400, 'invalid_client_metadata', 'client_name must be a string.');
    }

    const client: RegisteredClient = {
      clientId: `mcp-${randomUUID()}`,
      clientName,
      redirectUris,
      grantTypes: [...new Set(grantTypes as string[])],
      tokenEndpointAuthMethod: authMethod,
      registrationAccessToken: base64url(randomBytes(32)),
      createdAt: this.clock(),
    };
    if (authMethod !== 'none') {
      const secret = base64url(randomBytes(32));
      client.clientSecret = secret;
      client.clientSecretHash = createHash('sha256').update(secret, 'utf8').digest();
    }
    this.clients.set(client.clientId, client);
    this.logger.info({ event: 'oauth_as', clientId: client.clientId, authMethod }, 'OAuth client registered');

    const response: Record<string, unknown> = {
      client_id: client.clientId,
      client_id_expires_at: 0,
      redirect_uris: client.redirectUris,
      grant_types: client.grantTypes,
      token_endpoint_auth_method: client.tokenEndpointAuthMethod,
      registration_client_uri: `${this.baseUrl}/oauth/register/${encodeURIComponent(client.clientId)}`,
      registration_access_token: client.registrationAccessToken,
    };
    if (client.clientName !== undefined) response.client_name = client.clientName;
    if (client.clientSecret !== undefined) response.client_secret = client.clientSecret;
    response.client_secret_expires_at = 0;
    return { status: 201, json: response, headers: { 'cache-control': 'no-store', 'pragma': 'no-cache' } };
  }

  manageClient(clientId: string, method: 'GET' | 'PUT' | 'DELETE', bearer: string | undefined, body: unknown): OAuthRouteResponse {
    const client = this.clients.get(clientId);
    if (!client) {
      return errorJson(401, 'invalid_token', 'Unknown client id.', { 'www-authenticate': 'Bearer' });
    }
    if (!bearer || !constantTimeEquals(bearer, client.registrationAccessToken)) {
      return errorJson(401, 'invalid_token', 'Invalid registration access token.', { 'www-authenticate': 'Bearer' });
    }
    if (method === 'GET') {
      const response: Record<string, unknown> = {
        client_id: client.clientId,
        client_id_expires_at: 0,
        redirect_uris: client.redirectUris,
        grant_types: client.grantTypes,
        token_endpoint_auth_method: client.tokenEndpointAuthMethod,
        registration_client_uri: `${this.baseUrl}/oauth/register/${encodeURIComponent(client.clientId)}`,
      };
      if (client.clientName !== undefined) response.client_name = client.clientName;
      return { status: 200, json: response, headers: { 'cache-control': 'no-store' } };
    }
    if (method === 'DELETE') {
      this.clients.delete(clientId);
      for (const [token, record] of this.refreshTokens) {
        if (record.clientId === clientId) record.revoked = true;
      }
      for (const [token, record] of this.accessTokens) {
        if (record.clientId === clientId) this.accessTokens.delete(token);
      }
      this.logger.info({ event: 'oauth_as', clientId }, 'OAuth client deleted');
      return { status: 204, headers: { 'cache-control': 'no-store' } };
    }
    // PUT — full replacement of the editable metadata (RFC 7592).
    return this.registerClientUpdate(client, body);
  }

  private registerClientUpdate(client: RegisteredClient, body: unknown): OAuthRouteResponse {
    if (body === null || typeof body !== 'object') {
      return errorJson(400, 'invalid_client_metadata', 'The update body must be a JSON object.');
    }
    const metadata = body as Record<string, unknown>;
    const redirectUrisRaw = metadata.redirect_uris;
    if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 8) {
      return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be a non-empty array (max 8 entries).');
    }
    const redirectUris: string[] = [];
    for (const raw of redirectUrisRaw) {
      if (typeof raw !== 'string' || !isValidRedirectUri(raw)) {
        return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be https or loopback http URLs.');
      }
      redirectUris.push(raw);
    }
    const clientNameRaw = metadata.client_name;
    const clientName = clientNameRaw === undefined ? client.clientName : typeof clientNameRaw === 'string' ? clientNameRaw.slice(0, CLIENT_NAME_MAX) : null;
    if (clientName === null) {
      return errorJson(400, 'invalid_client_metadata', 'client_name must be a string.');
    }
    client.redirectUris = redirectUris;
    client.clientName = clientName;
    const response: Record<string, unknown> = {
      client_id: client.clientId,
      client_id_expires_at: 0,
      redirect_uris: client.redirectUris,
      grant_types: client.grantTypes,
      token_endpoint_auth_method: client.tokenEndpointAuthMethod,
      registration_client_uri: `${this.baseUrl}/oauth/register/${encodeURIComponent(client.clientId)}`,
      registration_access_token: client.registrationAccessToken,
    };
    if (client.clientName !== undefined) response.client_name = client.clientName;
    return { status: 200, json: response, headers: { 'cache-control': 'no-store' } };
  }

  // -------------------------------------------------- authorization endpoint

  async authorize(params: URLSearchParams): Promise<OAuthRouteResponse> {
    const clientId = params.get('client_id');
    const client = clientId ? this.clients.get(clientId) : undefined;
    if (!client) {
      return this.authorizeErrorPage('Unknown client', 'The client_id is not registered on this server. Register a client first (RFC 7591).');
    }
    const redirectUri = params.get('redirect_uri') ?? client.redirectUris[0];
    if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
      // RFC 6749 4.1.2.1 — never redirect to an unregistered redirect_uri.
      return this.authorizeErrorPage('Invalid redirect URI', 'The redirect_uri does not exactly match a registered redirect URI.');
    }
    const responseType = params.get('response_type');
    if (responseType !== 'code') {
      return this.redirectToClient(redirectUri, params.get('state'), { error: 'unsupported_response_type' });
    }
    const codeChallenge = params.get('code_challenge');
    const codeChallengeMethod = params.get('code_challenge_method');
    if (!codeChallenge || codeChallenge.length < 43 || codeChallenge.length > 128) {
      return this.redirectToClient(redirectUri, params.get('state'), { error: 'invalid_request', error_description: 'code_challenge (43-128 chars) is required (OAuth 2.1 requires PKCE).' });
    }
    if (codeChallengeMethod !== 'S256') {
      return this.redirectToClient(redirectUri, params.get('state'), { error: 'invalid_request', error_description: 'code_challenge_method must be S256.' });
    }
    const state = params.get('state');
    if (!state || state.length < 8) {
      return this.authorizeErrorPage('Missing state', 'The state parameter (min 8 characters) is required to protect against CSRF.');
    }
    const scope = params.get('scope') ?? DEFAULT_SCOPE;
    if (scope.split(/\s+/).some((s) => s !== DEFAULT_SCOPE)) {
      return this.redirectToClient(redirectUri, state, { error: 'invalid_scope', error_description: `Only the scope "${DEFAULT_SCOPE}" is supported.` });
    }

    const pendingId = base64url(randomBytes(24));
    try {
      const { url, codeVerifier } = await this.googleRelay.createAuthorizationUrl(this.googleScopes, pendingId);
      this.pending.set(pendingId, {
        clientId: client.clientId,
        redirectUri,
        originalState: state,
        codeChallenge,
        scope,
        accountAlias: sanitizeAlias(client.clientName ?? client.clientId),
        googleCodeVerifier: codeVerifier,
        createdAt: this.clock(),
      });
      this.logger.info({ event: 'oauth_as', clientId: client.clientId }, 'OAuth authorization started (relaying to Google)');
      return { status: 302, redirectUrl: url, headers: { 'cache-control': 'no-store' } };
    } catch (err) {
      this.logger.warn({ err, event: 'oauth_as' }, 'Failed to create Google authorization URL');
      return this.authorizeErrorPage('Authorization unavailable', 'The server could not start the Google authorization (check GOOGLE_OAUTH_CLIENT_ID/SECRET).');
    }
  }

  async googleCallback(params: URLSearchParams): Promise<OAuthRouteResponse> {
    const pendingId = params.get('state') ?? '';
    const record = this.pending.get(pendingId);
    if (!record) {
      return this.authorizeErrorPage('Unknown or expired authorization', 'The authorization request is unknown or has expired; restart the authorization flow.');
    }
    const googleError = params.get('error');
    if (googleError) {
      this.pending.delete(pendingId);
      return this.redirectToClient(record.redirectUri, record.originalState, { error: 'access_denied', error_description: `Google authorization failed: ${googleError}` });
    }
    const googleCode = params.get('code');
    if (!googleCode) {
      this.pending.delete(pendingId);
      return this.redirectToClient(record.redirectUri, record.originalState, { error: 'invalid_request', error_description: 'Google did not return an authorization code.' });
    }
    if (this.clock() - record.createdAt > 5 * 60_000) {
      this.pending.delete(pendingId);
      return this.authorizeErrorPage('Authorization expired', 'The Google authorization timed out; restart the flow.');
    }

    try {
      await this.googleRelay.exchangeCode(record.accountAlias, googleCode, record.googleCodeVerifier, this.googleScopes);
    } catch (err) {
      this.pending.delete(pendingId);
      this.logger.warn({ err, event: 'oauth_as' }, 'Google code exchange failed');
      return this.authorizeErrorPage('Google sign-in failed', 'The Google authorization code could not be exchanged. Restart the flow.');
    }

    this.pending.delete(pendingId);
    const code = base64url(randomBytes(32));
    this.codes.set(code, {
      clientId: record.clientId,
      redirectUri: record.redirectUri,
      codeChallenge: record.codeChallenge,
      scope: record.scope,
      accountAlias: record.accountAlias,
      expiresAt: this.clock() + AUTH_CODE_TTL_SECONDS * 1000,
      used: false,
    });
    this.logger.info({ event: 'oauth_as', clientId: record.clientId, accountAlias: record.accountAlias }, 'Authorization code issued');
    return this.redirectToClient(record.redirectUri, record.originalState, { code });
  }

  // ------------------------------------------------------------ token endpoint

  token(form: Record<string, string>, credentials: ClientCredentials): OAuthRouteResponse {
    const grantType = form.grant_type;
    if (grantType === 'authorization_code') {
      return this.tokenAuthorizationCode(form, credentials);
    }
    if (grantType === 'refresh_token') {
      return this.tokenRefresh(form, credentials);
    }
    return errorJson(400, 'unsupported_grant_type', 'Only authorization_code and refresh_token grants are supported.');
  }

  private authenticateClient(credentials: ClientCredentials, expected: RegisteredClient | undefined): 'ok' | 'unknown' | 'bad-secret' | 'missing-id' {
    if (!expected) return 'unknown';
    if (expected.tokenEndpointAuthMethod === 'none') {
      if (!credentials.clientId || credentials.clientId !== expected.clientId) return 'missing-id';
      if (credentials.clientSecret) return 'bad-secret';
      return 'ok';
    }
    if (!credentials.clientId || credentials.clientId !== expected.clientId) return 'missing-id';
    if (!credentials.clientSecret || !expected.clientSecretHash) return 'bad-secret';
    const provided = createHash('sha256').update(credentials.clientSecret, 'utf8').digest();
    if (provided.length !== expected.clientSecretHash.length || !timingSafeEqual(provided, expected.clientSecretHash)) return 'bad-secret';
    return 'ok';
  }

  private clientAuthError(auth: 'unknown' | 'bad-secret' | 'missing-id'): OAuthRouteResponse {
    if (auth === 'unknown') {
      return errorJson(401, 'invalid_client', 'Unknown client.', { 'www-authenticate': 'Basic' });
    }
    return errorJson(401, 'invalid_client', 'Client authentication failed.');
  }

  private tokenAuthorizationCode(form: Record<string, string>, credentials: ClientCredentials): OAuthRouteResponse {
    const client = credentials.clientId ? this.clients.get(credentials.clientId) : undefined;
    const auth = this.authenticateClient(credentials, client);
    if (auth !== 'ok') return this.clientAuthError(auth);

    const code = form.code;
    const record = code ? this.codes.get(code) : undefined;
    if (!record) {
      return errorJson(400, 'invalid_grant', 'The authorization code is unknown or expired.');
    }
    if (record.used) {
      // RFC 6749 4.1.2 — a replayed code revokes tokens previously issued for it.
      this.revokeTokensForClient(record.clientId, record.accountAlias);
      this.codes.delete(code!);
      return errorJson(400, 'invalid_grant', 'The authorization code has already been used (issued tokens revoked).');
    }
    if (this.clock() > record.expiresAt) {
      this.codes.delete(code!);
      return errorJson(400, 'invalid_grant', 'The authorization code has expired.');
    }
    if (record.clientId !== credentials.clientId) {
      return errorJson(400, 'invalid_grant', 'The authorization code was issued to a different client.');
    }
    const redirectUri = form.redirect_uri;
    if (!redirectUri || redirectUri !== record.redirectUri) {
      return errorJson(400, 'invalid_grant', 'redirect_uri does not match the authorization request.');
    }
    const verifier = form.code_verifier;
    if (!verifier || verifier.length < 43 || verifier.length > 128) {
      return errorJson(400, 'invalid_grant', 'code_verifier is required (43-128 characters, RFC 7636).');
    }
    const derived = base64url(createHash('sha256').update(verifier, 'ascii').digest());
    if (!constantTimeEquals(derived, record.codeChallenge)) {
      return errorJson(400, 'invalid_grant', 'PKCE verification failed.');
    }

    record.used = true;
    const now = this.clock();
    const accessToken = base64url(randomBytes(32));
    const refreshToken = base64url(randomBytes(32));
    this.accessTokens.set(accessToken, {
      accountAlias: record.accountAlias,
      clientId: record.clientId,
      scopes: [record.scope],
      expiresAt: now + this.accessTokenTtlSeconds * 1000,
    });
    this.refreshTokens.set(refreshToken, {
      accountAlias: record.accountAlias,
      clientId: record.clientId,
      scopes: [record.scope],
      expiresAt: now + REFRESH_TOKEN_TTL_SECONDS * 1000,
      revoked: false,
    });
    this.logger.info({ event: 'oauth_as', clientId: record.clientId, accountAlias: record.accountAlias }, 'Access token issued');
    return {
      status: 200,
      json: {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: this.accessTokenTtlSeconds,
        refresh_token: refreshToken,
        scope: record.scope,
      },
      headers: { 'cache-control': 'no-store', 'pragma': 'no-cache' },
    };
  }

  private tokenRefresh(form: Record<string, string>, credentials: ClientCredentials): OAuthRouteResponse {
    const client = credentials.clientId ? this.clients.get(credentials.clientId) : undefined;
    const auth = this.authenticateClient(credentials, client);
    if (auth !== 'ok') return this.clientAuthError(auth);

    const found = timingSafeLookup(this.refreshTokens, form.refresh_token);
    if (!found) {
      return errorJson(400, 'invalid_grant', 'The refresh token is unknown or revoked.');
    }
    const record = found.entry;
    if (record.revoked || this.clock() > record.expiresAt || record.clientId !== credentials.clientId) {
      return errorJson(400, 'invalid_grant', 'The refresh token is revoked, expired or bound to another client.');
    }
    const accessToken = base64url(randomBytes(32));
    this.accessTokens.set(accessToken, {
      accountAlias: record.accountAlias,
      clientId: record.clientId,
      scopes: record.scopes,
      expiresAt: this.clock() + this.accessTokenTtlSeconds * 1000,
    });
    this.logger.info({ event: 'oauth_as', clientId: record.clientId, accountAlias: record.accountAlias }, 'Access token refreshed');
    return {
      status: 200,
      json: {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: this.accessTokenTtlSeconds,
        refresh_token: found.token,
        scope: record.scopes.join(' '),
      },
      headers: { 'cache-control': 'no-store', 'pragma': 'no-cache' },
    };
  }

  // ------------------------------------------------------- revocation (7009)

  revoke(form: Record<string, string>, credentials: ClientCredentials): OAuthRouteResponse {
    const client = credentials.clientId ? this.clients.get(credentials.clientId) : undefined;
    const auth = this.authenticateClient(credentials, client);
    if (auth !== 'ok') {
      // RFC 7009 — invalid credentials still respond 401; unknown tokens 200.
      return this.clientAuthError(auth);
    }
    const token = form.token;
    if (token) {
      const access = timingSafeLookup(this.accessTokens, token);
      if (access && access.entry.clientId === credentials.clientId) this.accessTokens.delete(access.token);
      const refresh = timingSafeLookup(this.refreshTokens, token);
      if (refresh && refresh.entry.clientId === credentials.clientId) refresh.entry.revoked = true;
    }
    return { status: 200, json: {}, headers: { 'cache-control': 'no-store' } };
  }

  // ------------------------------------------------- resource-server bridge

  /** Validate a bearer token issued by this authorization server. */
  authenticate(bearerToken: string | undefined): { accountAlias: string; scopes: string[]; clientId: string } | undefined {
    const found = timingSafeLookup(this.accessTokens, bearerToken);
    if (!found) return undefined;
    if (this.clock() > found.entry.expiresAt) {
      this.accessTokens.delete(found.token);
      return undefined;
    }
    return { accountAlias: found.entry.accountAlias, scopes: found.entry.scopes, clientId: found.entry.clientId };
  }

  /** Resolve a basic-auth header pair from the raw Authorization header value. */
  static parseBasicAuth(authorization: string | undefined): ClientCredentials | undefined {
    if (!authorization?.toLowerCase().startsWith('basic ')) return undefined;
    try {
      const decoded = Buffer.from(authorization.slice(6).trim(), 'base64').toString('utf8');
      const sep = decoded.indexOf(':');
      if (sep <= 0) return undefined;
      return { clientId: decoded.slice(0, sep), clientSecret: decoded.slice(sep + 1) };
    } catch {
      return undefined;
    }
  }

  private revokeTokensForClient(clientId: string, accountAlias: string): void {
    for (const [token, record] of this.accessTokens) {
      if (record.clientId === clientId && record.accountAlias === accountAlias) this.accessTokens.delete(token);
    }
    for (const record of this.refreshTokens.values()) {
      if (record.clientId === clientId && record.accountAlias === accountAlias) record.revoked = true;
    }
  }

  private redirectToClient(redirectUri: string, state: string | null, params: Record<string, string>): OAuthRouteResponse {
    const url = new URL(redirectUri);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (state) url.searchParams.set('state', state);
    url.searchParams.set('iss', this.baseUrl);
    return { status: 302, redirectUrl: url.toString(), headers: { 'cache-control': 'no-store' } };
  }

  private authorizeErrorPage(title: string, detail: string): OAuthRouteResponse {
    return { status: 400, html: htmlPage(title, detail), headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" } };
  }
}
