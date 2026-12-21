import type { AppLogger } from '../logging/logger.js';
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
}
export declare class OAuthAuthorizationServer {
    private readonly baseUrl;
    private readonly googleScopes;
    private readonly accessTokenTtlSeconds;
    private readonly logger;
    private readonly clock;
    private readonly googleRelay;
    private readonly clients;
    private readonly pending;
    private readonly codes;
    private readonly accessTokens;
    private readonly refreshTokens;
    constructor(options: AuthorizationServerOptions);
    metadata(): Record<string, unknown>;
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
