import type { AppLogger } from '../logging/logger.js';
import type { OAuthStateSnapshot, OAuthStateStore } from './oauth-state-store.js';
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
    /** How the client was onboarded: RFC 7591 DCR (legacy) or a 2026-07-28 CIMD metadata document. */
    origin?: 'dcr' | 'cimd';
    /** CIMD clients created from a signed software statement may only be updated by another signed statement. */
    softwareStatementBound?: boolean;
}
export interface LocalAccessToken {
    accountAlias: string;
    clientId: string;
    scopes: string[];
    expiresAt: number;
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
    createAuthorizationUrl(scopes: readonly string[], state: string): Promise<{
        url: string;
        codeVerifier: string;
    }>;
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
    /**
     * Optional persistence backend for the authorization-server state (clients,
     * pending codes, issued tokens). When set, state survives restarts of this
     * single instance; default remains in-memory.
     */
    stateStore?: OAuthStateStore;
    /**
     * Trusted software-publisher JWKS (configured out-of-band, e.g.
     * MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS) against which CIMD
     * `software_statement` signatures are verified. Client-supplied `jwks`
     * documents are NEVER trusted for signature verification — a self-supplied
     * key set would let any caller forge a statement. When unset, signed
     * software statements are rejected; onboarding uses unsigned metadata
     * documents (PKCE still protects the runtime flow).
     */
    softwareStatementJwks?: unknown;
    /** Optional human-readable documentation URL advertised in RFC 8414 metadata (service_documentation). */
    serviceDocumentationUrl?: string;
    /** Fired after a successful token revocation / client deletion — wired by the HTTP transport to purge cached account data. */
    onTokensRevoked?: (accountAlias: string) => void;
}
export declare class OAuthAuthorizationServer {
    private readonly baseUrl;
    private readonly googleScopes;
    private readonly accessTokenTtlSeconds;
    private readonly logger;
    private readonly clock;
    private readonly googleRelay;
    private readonly stateStore?;
    private readonly softwareStatementJwks?;
    private readonly serviceDocumentationUrl?;
    private readonly onTokensRevoked?;
    private persistTimer?;
    private readonly clients;
    private readonly pending;
    private readonly codes;
    private readonly accessTokens;
    private readonly refreshTokens;
    constructor(options: AuthorizationServerOptions);
    /** Load persisted state (call once, before serving requests). Fails closed — an undecryptable state file aborts startup instead of silently starting from empty state. */
    init(): Promise<void>;
    /** Serialise the durable part of the state (pending browser flows are deliberately not persisted). */
    snapshot(): OAuthStateSnapshot;
    private restore;
    /** Debounced persistence after any state mutation. */
    private schedulePersist;
    metadata(): Record<string, unknown>;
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
    registerClientMetadata(body: unknown): OAuthRouteResponse;
    /** Read back the stored CIMD metadata document for one client. */
    clientMetadataDocument(clientId: string): OAuthRouteResponse;
    registerClient(body: unknown): OAuthRouteResponse;
    manageClient(clientId: string, method: 'GET' | 'PUT' | 'DELETE', bearer: string | undefined, body: unknown): OAuthRouteResponse;
    private registerClientUpdate;
    authorize(params: URLSearchParams): Promise<OAuthRouteResponse>;
    googleCallback(params: URLSearchParams): Promise<OAuthRouteResponse>;
    token(form: Record<string, string>, credentials: ClientCredentials): OAuthRouteResponse;
    private authenticateClient;
    private clientAuthError;
    private tokenAuthorizationCode;
    private tokenRefresh;
    revoke(form: Record<string, string>, credentials: ClientCredentials): OAuthRouteResponse;
    /** Validate a bearer token issued by this authorization server. */
    authenticate(bearerToken: string | undefined): {
        accountAlias: string;
        scopes: string[];
        clientId: string;
    } | undefined;
    /** Resolve a basic-auth header pair from the raw Authorization header value. */
    static parseBasicAuth(authorization: string | undefined): ClientCredentials | undefined;
    private revokeTokensForClient;
    private redirectToClient;
    private authorizeErrorPage;
}
