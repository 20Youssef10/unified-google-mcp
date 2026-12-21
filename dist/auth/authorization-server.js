import { createHash, createPublicKey, createVerify, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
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
 * Everything is in-memory by default (clients, pending authorizations, codes,
 * local tokens) unless an `OAuthStateStore` is configured; Google refresh
 * tokens persist in the encrypted token store, so a restart only requires
 * re-running the client authorization, not a new Google consent.
 */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const AUTH_CODE_TTL_SECONDS = 600;
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_SCOPE = 'mcp:google-ecosystem';
const CLIENT_NAME_MAX = 100;
function base64url(input) {
    return input.toString('base64url');
}
function constantTimeEquals(a, b) {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length)
        return false;
    return timingSafeEqual(bufA, bufB);
}
function timingSafeLookup(candidates, token) {
    if (!token)
        return undefined;
    const tokenBuf = Buffer.from(token, 'utf8');
    for (const [key, entry] of candidates) {
        const keyBuf = Buffer.from(key, 'utf8');
        if (keyBuf.length === tokenBuf.length && timingSafeEqual(keyBuf, tokenBuf)) {
            return { entry, token: key };
        }
    }
    return undefined;
}
function escapeHtml(value) {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}
function htmlPage(title, detail) {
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
function errorJson(status, error, errorDescription, headers = {}) {
    return {
        status,
        json: { error, error_description: errorDescription },
        headers: { 'cache-control': 'no-store', ...headers },
    };
}
function isLoopbackUri(uri) {
    return uri.protocol === 'http:' && LOOPBACK_HOSTS.has(uri.hostname);
}
function isValidRedirectUri(raw) {
    try {
        const uri = new URL(raw);
        if (uri.protocol === 'https:')
            return !uri.username && !uri.password;
        return isLoopbackUri(uri);
    }
    catch {
        return false;
    }
}
function sanitizeAlias(raw) {
    const cleaned = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
    const candidate = cleaned.length > 0 ? `oauth-${cleaned}` : `oauth-client`;
    try {
        assertValidAccountId(candidate);
        return candidate;
    }
    catch {
        return `oauth-client-${randomBytes(4).toString('hex')}`;
    }
}
/**
 * Verify a JWS (compact) software statement from a CIMD client metadata
 * document against a TRUSTED JWKS (server-side configuration — never the
 * client's own supplied key set). RS256 (RSA) and ES256 (EC P-256/P-384)
 * are supported; `exp`/`nbf` claims are enforced when present.
 */
function verifySoftwareStatement(token, jwks) {
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
        return { ok: false, error: 'The software_statement must be a three-part JWS compact serialization.' };
    }
    const [head = '', payloadPart = '', signaturePart = ''] = parts;
    let header;
    try {
        header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
    }
    catch {
        return { ok: false, error: 'The software_statement header is not valid JSON.' };
    }
    if (header.alg !== 'RS256' && header.alg !== 'ES256') {
        return { ok: false, error: 'Only RS256 and ES256 software statements are supported.' };
    }
    const keys = Array.isArray(jwks?.keys) ? (jwks.keys) : [];
    if (keys.length === 0) {
        return { ok: false, error: 'A jwks (with keys) must accompany a signed software statement.' };
    }
    const wantedKty = header.alg === 'RS256' ? 'RSA' : 'EC';
    const candidates = keys.filter((k) => k?.kty === wantedKty);
    if (candidates.length === 0) {
        return { ok: false, error: `The jwks contains no ${wantedKty} key for the ${header.alg} statement.` };
    }
    const data = Buffer.from(`${head}.${payloadPart}`);
    const signature = Buffer.from(signaturePart, 'base64url');
    let verified = false;
    for (const candidate of candidates) {
        try {
            const publicKey = createPublicKey({ key: candidate, format: 'jwk' });
            if (header.alg === 'RS256') {
                const verifier = createVerify('RSA-SHA256');
                verifier.update(data);
                verified = verifier.verify(publicKey, signature) || verified;
            }
            else {
                const verifier = createVerify('SHA256');
                verifier.update(data);
                verified = verifier.verify({ key: publicKey, dsaEncoding: 'ieee-p1363' }, signature) || verified;
            }
        }
        catch {
            // try the next candidate key
        }
    }
    if (!verified) {
        return { ok: false, error: 'The software statement signature could not be verified against the supplied jwks.' };
    }
    let payload;
    try {
        payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
    }
    catch {
        return { ok: false, error: 'The software statement payload is not valid JSON.' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === 'number' && payload.exp < nowSec) {
        return { ok: false, error: 'The software statement has expired (exp).' };
    }
    if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) {
        return { ok: false, error: 'The software statement is not yet valid (nbf).' };
    }
    return { ok: true, payload };
}
export class OAuthAuthorizationServer {
    baseUrl;
    googleScopes;
    accessTokenTtlSeconds;
    logger;
    clock;
    googleRelay;
    stateStore;
    softwareStatementJwks;
    serviceDocumentationUrl;
    onTokensRevoked;
    persistTimer;
    clients = new Map();
    pending = new Map();
    codes = new Map();
    accessTokens = new Map();
    refreshTokens = new Map();
    constructor(options) {
        this.baseUrl = options.baseUrl.replace(/\/+$/, '');
        this.googleScopes = options.googleScopes;
        this.accessTokenTtlSeconds = options.accessTokenTtlSeconds ?? 3600;
        this.logger = options.logger;
        this.clock = options.clock ?? Date.now;
        this.googleRelay = options.googleRelay;
        this.stateStore = options.stateStore;
        this.softwareStatementJwks = options.softwareStatementJwks;
        this.serviceDocumentationUrl = options.serviceDocumentationUrl;
        this.onTokensRevoked = options.onTokensRevoked;
    }
    /** Load persisted state (call once, before serving requests). Fails closed — an undecryptable state file aborts startup instead of silently starting from empty state. */
    async init() {
        if (!this.stateStore)
            return;
        const snapshot = await this.stateStore.load();
        if (snapshot)
            this.restore(snapshot);
        this.logger.info({ event: 'oauth_as', clients: this.clients.size, accessTokens: this.accessTokens.size, refreshTokens: this.refreshTokens.size }, 'OAuth AS state restored from persistence');
    }
    /** Serialise the durable part of the state (pending browser flows are deliberately not persisted). */
    snapshot() {
        return {
            v: 1,
            savedAt: this.clock(),
            clients: [...this.clients.values()].map((c) => ({
                ...c,
                clientSecretHash: c.clientSecretHash ? c.clientSecretHash.toString('base64') : undefined,
            })),
            codes: [...this.codes.entries()].map(([token, record]) => [token, { ...record }]),
            accessTokens: [...this.accessTokens.entries()].map(([token, record]) => [token, { ...record }]),
            refreshTokens: [...this.refreshTokens.entries()].map(([token, record]) => [token, { ...record }]),
        };
    }
    restore(snapshot) {
        const now = this.clock();
        for (const raw of snapshot.clients ?? []) {
            const client = { ...raw };
            if (typeof raw.clientSecretHash === 'string') {
                client.clientSecretHash = Buffer.from(raw.clientSecretHash, 'base64');
            }
            else {
                client.clientSecretHash = undefined;
            }
            if (client.clientId && Array.isArray(client.redirectUris))
                this.clients.set(client.clientId, client);
        }
        for (const [token, raw] of snapshot.accessTokens ?? []) {
            const record = raw;
            if (record.expiresAt > now)
                this.accessTokens.set(token, record);
        }
        for (const [token, raw] of snapshot.refreshTokens ?? []) {
            const record = raw;
            if (!record.revoked && record.expiresAt > now)
                this.refreshTokens.set(token, record);
        }
        for (const [token, raw] of snapshot.codes ?? []) {
            const record = raw;
            if (!record.used && record.expiresAt > now)
                this.codes.set(token, record);
        }
    }
    /** Debounced persistence after any state mutation. */
    schedulePersist() {
        if (!this.stateStore)
            return;
        if (this.persistTimer !== undefined)
            return;
        this.persistTimer = setTimeout(() => {
            this.persistTimer = undefined;
            const snap = this.snapshot();
            void this.stateStore?.save(snap).catch((err) => {
                this.logger.warn({ err, event: 'oauth_as' }, 'OAuth AS state persist failed');
            });
        }, 250);
        this.persistTimer.unref?.();
    }
    // ---------------------------------------------------------------- RFC 8414
    metadata() {
        return {
            issuer: this.baseUrl,
            authorization_endpoint: `${this.baseUrl}/oauth/authorize`,
            token_endpoint: `${this.baseUrl}/oauth/token`,
            // 2026-07-28 CIMD: metadata-document client onboarding (the preferred path).
            client_metadata_endpoint: `${this.baseUrl}/oauth/client-metadata`,
            // RFC 7591 dynamic registration (deprecated in 2026-07-28; kept for legacy clients).
            registration_endpoint: `${this.baseUrl}/oauth/register`,
            revocation_endpoint: `${this.baseUrl}/oauth/revoke`,
            scopes_supported: [DEFAULT_SCOPE],
            response_types_supported: ['code'],
            response_modes_supported: ['query'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
            code_challenge_methods_supported: ['S256'],
            ...(this.serviceDocumentationUrl ? { service_documentation: this.serviceDocumentationUrl } : {}),
            authorization_response_iss_parameter_supported: true,
        };
    }
    // ---------------------------------------------------- CIMD (2026-07-28)
    /**
     * Client ID Metadata Document onboarding: the client self-asserts its
     * identity via a metadata document (optionally a JWS-signed software
     * statement verified against the server's TRUSTED publisher JWKS —
     * client-supplied jwks documents are never used for verification). Unlike
     * RFC 7591 DCR the client_id is caller-chosen, no registration access
     * token is issued, and clients authenticate at runtime with PKCE only.
     * Re-posting the document updates the client when it was created via CIMD;
     * DCR-created clients are rejected here to prevent cross-protocol hijacks.
     */
    registerClientMetadata(body) {
        if (body === null || typeof body !== 'object' || Array.isArray(body)) {
            return errorJson(400, 'invalid_client_metadata', 'The client metadata document must be a JSON object.');
        }
        const doc = { ...body };
        // Optional signed software statement — verified against the SERVER's
        // trusted publisher JWKS (never the client-supplied jwks document, which
        // would let any caller forge a statement with their own key pair). Its
        // verified claims override the outer document.
        const softwareStatement = typeof doc.software_statement === 'string' ? doc.software_statement : undefined;
        let statementPayload;
        if (softwareStatement) {
            if (!this.softwareStatementJwks) {
                return errorJson(400, 'invalid_software_statement', 'Signed software statements are not accepted: no trusted software-publisher JWKS is configured on this server. Onboard with an unsigned metadata document instead (PKCE still protects the flow).');
            }
            const verified = verifySoftwareStatement(softwareStatement, this.softwareStatementJwks);
            if (!verified.ok) {
                return errorJson(400, 'invalid_software_statement', verified.error ?? 'The software statement could not be verified.');
            }
            statementPayload = verified.payload;
            if (statementPayload.redirect_uris)
                doc.redirect_uris = statementPayload.redirect_uris;
            if (statementPayload.client_name)
                doc.client_name = statementPayload.client_name;
            if (statementPayload.grant_types)
                doc.grant_types = statementPayload.grant_types;
        }
        const clientIdRaw = doc.client_id;
        if (typeof clientIdRaw !== 'string' || !/^[A-Za-z0-9._-]{8,100}$/.test(clientIdRaw)) {
            return errorJson(400, 'invalid_client_metadata', 'client_id must be 8-100 characters of [A-Za-z0-9._-].');
        }
        const authMethodRaw = doc.token_endpoint_auth_method ?? 'none';
        if (authMethodRaw !== 'none') {
            return errorJson(400, 'invalid_client_metadata', 'CIMD onboarding supports token_endpoint_auth_method "none" (PKCE public clients); confidential clients should use dynamic registration.');
        }
        const redirectUrisRaw = doc.redirect_uris;
        if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 8) {
            return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be a non-empty array (max 8 entries).');
        }
        const redirectUris = [];
        for (const raw of redirectUrisRaw) {
            if (typeof raw !== 'string' || !isValidRedirectUri(raw)) {
                return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be https or loopback http URLs.');
            }
            redirectUris.push(raw);
        }
        const grantTypesRaw = doc.grant_types ?? ['authorization_code', 'refresh_token'];
        if (!Array.isArray(grantTypesRaw) ||
            grantTypesRaw.length === 0 ||
            grantTypesRaw.some((g) => g !== 'authorization_code' && g !== 'refresh_token')) {
            return errorJson(400, 'invalid_client_metadata', 'Only the authorization_code and refresh_token grant types are supported.');
        }
        const clientNameRaw = doc.client_name;
        const clientName = clientNameRaw === undefined ? undefined : typeof clientNameRaw === 'string' ? clientNameRaw.slice(0, CLIENT_NAME_MAX) : null;
        if (clientName === null) {
            return errorJson(400, 'invalid_client_metadata', 'client_name must be a string.');
        }
        const existing = this.clients.get(clientIdRaw);
        if (existing && existing.origin !== 'cimd') {
            return errorJson(400, 'invalid_client_metadata', 'client_id is already registered via dynamic registration; manage it through /oauth/register/{client_id} instead.');
        }
        if (existing && existing.softwareStatementBound && !softwareStatement) {
            return errorJson(400, 'invalid_client_metadata', 'This client is bound to a signed software statement; updates must carry another signed statement.');
        }
        const client = {
            clientId: clientIdRaw,
            clientName,
            redirectUris,
            grantTypes: [...new Set(grantTypesRaw)],
            tokenEndpointAuthMethod: 'none',
            registrationAccessToken: existing?.registrationAccessToken ?? base64url(randomBytes(32)),
            createdAt: existing?.createdAt ?? this.clock(),
            origin: 'cimd',
            softwareStatementBound: Boolean(softwareStatement),
        };
        this.clients.set(client.clientId, client);
        this.logger.info({ event: 'oauth_as', clientId: client.clientId, cimd: true, signed: Boolean(softwareStatement) }, 'OAuth client onboarded via client metadata document (CIMD)');
        this.schedulePersist();
        const response = {
            client_id: client.clientId,
            redirect_uris: client.redirectUris,
            grant_types: client.grantTypes,
            token_endpoint_auth_method: client.tokenEndpointAuthMethod,
            client_metadata_uri: `${this.baseUrl}/oauth/client-metadata/${encodeURIComponent(client.clientId)}`,
            onboarding: 'cimd',
            ...(softwareStatement ? { software_statement_verified: true } : {}),
        };
        if (client.clientName !== undefined)
            response.client_name = client.clientName;
        return { status: existing ? 200 : 201, json: response, headers: { 'cache-control': 'no-store' } };
    }
    /** Read back the stored CIMD metadata document for one client. */
    clientMetadataDocument(clientId) {
        const client = this.clients.get(clientId);
        if (!client || client.origin !== 'cimd') {
            return errorJson(404, 'not_found', 'No client metadata document for this client id.');
        }
        const response = {
            client_id: client.clientId,
            redirect_uris: client.redirectUris,
            grant_types: client.grantTypes,
            token_endpoint_auth_method: client.tokenEndpointAuthMethod,
        };
        if (client.clientName !== undefined)
            response.client_name = client.clientName;
        return { status: 200, json: response, headers: { 'cache-control': 'no-store' } };
    }
    // ------------------------------------------------------- RFC 7591 / 7592
    registerClient(body) {
        if (body === null || typeof body !== 'object' || Array.isArray(body)) {
            return errorJson(400, 'invalid_client_metadata', 'The registration request body must be a JSON object.');
        }
        const metadata = body;
        const redirectUrisRaw = metadata.redirect_uris;
        if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 8) {
            return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be a non-empty array (max 8 entries).');
        }
        const redirectUris = [];
        for (const raw of redirectUrisRaw) {
            if (typeof raw !== 'string' || !isValidRedirectUri(raw)) {
                return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be https or loopback http URLs (no fragments, no credentials).');
            }
            redirectUris.push(raw);
        }
        const grantTypesRaw = metadata.grant_types;
        const grantTypes = grantTypesRaw === undefined ? ['authorization_code', 'refresh_token'] : grantTypesRaw;
        if (!Array.isArray(grantTypes) ||
            grantTypes.length === 0 ||
            grantTypes.some((g) => g !== 'authorization_code' && g !== 'refresh_token')) {
            return errorJson(400, 'invalid_client_metadata', 'Only the authorization_code and refresh_token grant types are supported.');
        }
        const authMethodRaw = metadata.token_endpoint_auth_method;
        const authMethod = authMethodRaw === undefined || authMethodRaw === 'none'
            ? 'none'
            : authMethodRaw === 'client_secret_post' || authMethodRaw === 'client_secret_basic'
                ? authMethodRaw
                : null;
        if (authMethod === null) {
            return errorJson(400, 'invalid_client_metadata', 'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.');
        }
        const clientNameRaw = metadata.client_name;
        const clientName = clientNameRaw === undefined ? undefined : typeof clientNameRaw === 'string' ? clientNameRaw.slice(0, CLIENT_NAME_MAX) : null;
        if (clientName === null) {
            return errorJson(400, 'invalid_client_metadata', 'client_name must be a string.');
        }
        const client = {
            clientId: `mcp-${randomUUID()}`,
            clientName,
            redirectUris,
            grantTypes: [...new Set(grantTypes)],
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
        this.schedulePersist();
        const response = {
            client_id: client.clientId,
            client_id_expires_at: 0,
            redirect_uris: client.redirectUris,
            grant_types: client.grantTypes,
            token_endpoint_auth_method: client.tokenEndpointAuthMethod,
            registration_client_uri: `${this.baseUrl}/oauth/register/${encodeURIComponent(client.clientId)}`,
            registration_access_token: client.registrationAccessToken,
        };
        if (client.clientName !== undefined)
            response.client_name = client.clientName;
        if (client.clientSecret !== undefined)
            response.client_secret = client.clientSecret;
        response.client_secret_expires_at = 0;
        return { status: 201, json: response, headers: { 'cache-control': 'no-store', 'pragma': 'no-cache' } };
    }
    manageClient(clientId, method, bearer, body) {
        const client = this.clients.get(clientId);
        if (!client) {
            return errorJson(401, 'invalid_token', 'Unknown client id.', { 'www-authenticate': 'Bearer' });
        }
        if (!bearer || !constantTimeEquals(bearer, client.registrationAccessToken)) {
            return errorJson(401, 'invalid_token', 'Invalid registration access token.', { 'www-authenticate': 'Bearer' });
        }
        if (method === 'GET') {
            const response = {
                client_id: client.clientId,
                client_id_expires_at: 0,
                redirect_uris: client.redirectUris,
                grant_types: client.grantTypes,
                token_endpoint_auth_method: client.tokenEndpointAuthMethod,
                registration_client_uri: `${this.baseUrl}/oauth/register/${encodeURIComponent(client.clientId)}`,
            };
            if (client.clientName !== undefined)
                response.client_name = client.clientName;
            return { status: 200, json: response, headers: { 'cache-control': 'no-store' } };
        }
        if (method === 'DELETE') {
            this.clients.delete(clientId);
            const revokedAliases = new Set();
            for (const [token, record] of this.refreshTokens) {
                if (record.clientId === clientId) {
                    record.revoked = true;
                    revokedAliases.add(record.accountAlias);
                }
            }
            for (const [token, record] of this.accessTokens) {
                if (record.clientId === clientId) {
                    this.accessTokens.delete(token);
                    revokedAliases.add(record.accountAlias);
                }
            }
            this.logger.info({ event: 'oauth_as', clientId }, 'OAuth client deleted');
            this.schedulePersist();
            for (const alias of revokedAliases)
                this.onTokensRevoked?.(alias);
            return { status: 204, headers: { 'cache-control': 'no-store' } };
        }
        // PUT — full replacement of the editable metadata (RFC 7592).
        return this.registerClientUpdate(client, body);
    }
    registerClientUpdate(client, body) {
        if (body === null || typeof body !== 'object') {
            return errorJson(400, 'invalid_client_metadata', 'The update body must be a JSON object.');
        }
        const metadata = body;
        const redirectUrisRaw = metadata.redirect_uris;
        if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 8) {
            return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be a non-empty array (max 8 entries).');
        }
        const redirectUris = [];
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
        this.schedulePersist();
        const response = {
            client_id: client.clientId,
            client_id_expires_at: 0,
            redirect_uris: client.redirectUris,
            grant_types: client.grantTypes,
            token_endpoint_auth_method: client.tokenEndpointAuthMethod,
            registration_client_uri: `${this.baseUrl}/oauth/register/${encodeURIComponent(client.clientId)}`,
            registration_access_token: client.registrationAccessToken,
        };
        if (client.clientName !== undefined)
            response.client_name = client.clientName;
        return { status: 200, json: response, headers: { 'cache-control': 'no-store' } };
    }
    // -------------------------------------------------- authorization endpoint
    async authorize(params) {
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
        }
        catch (err) {
            this.logger.warn({ err, event: 'oauth_as' }, 'Failed to create Google authorization URL');
            return this.authorizeErrorPage('Authorization unavailable', 'The server could not start the Google authorization (check GOOGLE_OAUTH_CLIENT_ID/SECRET).');
        }
    }
    async googleCallback(params) {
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
        }
        catch (err) {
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
        this.schedulePersist();
        return this.redirectToClient(record.redirectUri, record.originalState, { code });
    }
    // ------------------------------------------------------------ token endpoint
    token(form, credentials) {
        const grantType = form.grant_type;
        if (grantType === 'authorization_code') {
            return this.tokenAuthorizationCode(form, credentials);
        }
        if (grantType === 'refresh_token') {
            return this.tokenRefresh(form, credentials);
        }
        return errorJson(400, 'unsupported_grant_type', 'Only authorization_code and refresh_token grants are supported.');
    }
    authenticateClient(credentials, expected) {
        if (!expected)
            return 'unknown';
        if (expected.tokenEndpointAuthMethod === 'none') {
            if (!credentials.clientId || credentials.clientId !== expected.clientId)
                return 'missing-id';
            if (credentials.clientSecret)
                return 'bad-secret';
            return 'ok';
        }
        if (!credentials.clientId || credentials.clientId !== expected.clientId)
            return 'missing-id';
        if (!credentials.clientSecret || !expected.clientSecretHash)
            return 'bad-secret';
        const provided = createHash('sha256').update(credentials.clientSecret, 'utf8').digest();
        if (provided.length !== expected.clientSecretHash.length || !timingSafeEqual(provided, expected.clientSecretHash))
            return 'bad-secret';
        return 'ok';
    }
    clientAuthError(auth) {
        if (auth === 'unknown') {
            return errorJson(401, 'invalid_client', 'Unknown client.', { 'www-authenticate': 'Basic' });
        }
        return errorJson(401, 'invalid_client', 'Client authentication failed.');
    }
    tokenAuthorizationCode(form, credentials) {
        const client = credentials.clientId ? this.clients.get(credentials.clientId) : undefined;
        const auth = this.authenticateClient(credentials, client);
        if (auth !== 'ok')
            return this.clientAuthError(auth);
        const code = form.code;
        const record = code ? this.codes.get(code) : undefined;
        if (!record) {
            return errorJson(400, 'invalid_grant', 'The authorization code is unknown or expired.');
        }
        if (record.used) {
            // RFC 6749 4.1.2 — a replayed code revokes tokens previously issued for it.
            this.revokeTokensForClient(record.clientId, record.accountAlias);
            this.codes.delete(code);
            return errorJson(400, 'invalid_grant', 'The authorization code has already been used (issued tokens revoked).');
        }
        if (this.clock() > record.expiresAt) {
            this.codes.delete(code);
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
        this.schedulePersist();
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
    tokenRefresh(form, credentials) {
        const client = credentials.clientId ? this.clients.get(credentials.clientId) : undefined;
        const auth = this.authenticateClient(credentials, client);
        if (auth !== 'ok')
            return this.clientAuthError(auth);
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
        this.schedulePersist();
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
    revoke(form, credentials) {
        const client = credentials.clientId ? this.clients.get(credentials.clientId) : undefined;
        const auth = this.authenticateClient(credentials, client);
        if (auth !== 'ok') {
            // RFC 7009 — invalid credentials still respond 401; unknown tokens 200.
            return this.clientAuthError(auth);
        }
        const token = form.token;
        if (token) {
            const access = timingSafeLookup(this.accessTokens, token);
            const refresh = timingSafeLookup(this.refreshTokens, token);
            const revokedAliases = new Set();
            if (access && access.entry.clientId === credentials.clientId) {
                this.accessTokens.delete(access.token);
                revokedAliases.add(access.entry.accountAlias);
            }
            if (refresh && refresh.entry.clientId === credentials.clientId) {
                refresh.entry.revoked = true;
                revokedAliases.add(refresh.entry.accountAlias);
            }
            if (revokedAliases.size > 0) {
                this.schedulePersist();
                // Workspace 2027 hooks: revoked sessions must not keep cached Google data.
                for (const alias of revokedAliases)
                    this.onTokensRevoked?.(alias);
            }
        }
        return { status: 200, json: {}, headers: { 'cache-control': 'no-store' } };
    }
    // ------------------------------------------------- resource-server bridge
    /** Validate a bearer token issued by this authorization server. */
    authenticate(bearerToken) {
        const found = timingSafeLookup(this.accessTokens, bearerToken);
        if (!found)
            return undefined;
        if (this.clock() > found.entry.expiresAt) {
            this.accessTokens.delete(found.token);
            return undefined;
        }
        return { accountAlias: found.entry.accountAlias, scopes: found.entry.scopes, clientId: found.entry.clientId };
    }
    /** Resolve a basic-auth header pair from the raw Authorization header value. */
    static parseBasicAuth(authorization) {
        if (!authorization?.toLowerCase().startsWith('basic '))
            return undefined;
        try {
            const decoded = Buffer.from(authorization.slice(6).trim(), 'base64').toString('utf8');
            const sep = decoded.indexOf(':');
            if (sep <= 0)
                return undefined;
            return { clientId: decoded.slice(0, sep), clientSecret: decoded.slice(sep + 1) };
        }
        catch {
            return undefined;
        }
    }
    revokeTokensForClient(clientId, accountAlias) {
        for (const [token, record] of this.accessTokens) {
            if (record.clientId === clientId && record.accountAlias === accountAlias)
                this.accessTokens.delete(token);
        }
        for (const record of this.refreshTokens.values()) {
            if (record.clientId === clientId && record.accountAlias === accountAlias)
                record.revoked = true;
        }
        this.schedulePersist();
    }
    redirectToClient(redirectUri, state, params) {
        const url = new URL(redirectUri);
        for (const [key, value] of Object.entries(params))
            url.searchParams.set(key, value);
        if (state)
            url.searchParams.set('state', state);
        url.searchParams.set('iss', this.baseUrl);
        return { status: 302, redirectUrl: url.toString(), headers: { 'cache-control': 'no-store' } };
    }
    authorizeErrorPage(title, detail) {
        return { status: 400, html: htmlPage(title, detail), headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" } };
    }
}
//# sourceMappingURL=authorization-server.js.map