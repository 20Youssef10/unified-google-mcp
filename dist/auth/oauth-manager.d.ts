import { OAuth2Client } from 'google-auth-library';
import type { StoredTokenBundle, TokenStore } from './types.js';
export interface OAuthManagerOptions {
    clientId?: string;
    clientSecret?: string;
    redirectUri: string;
    tokenStore?: TokenStore;
}
/**
 * Multi-account Google OAuth 2.0 manager with PKCE generation
 * and single-flight token refresh to prevent concurrent refresh races.
 */
export declare class OAuthManager {
    private readonly clientId?;
    private readonly clientSecret?;
    private readonly redirectUri;
    private readonly tokenStore?;
    private readonly inFlightRefreshes;
    constructor(options: OAuthManagerOptions);
    createBaseClient(): OAuth2Client;
    createAuthorizationUrl(scopes: readonly string[], state: string): Promise<{
        url: string;
        codeVerifier: string;
    }>;
    exchangeCode(accountId: string, code: string, codeVerifier: string, requestedScopes: readonly string[]): Promise<StoredTokenBundle>;
    /** True when any interactive OAuth account is stored for this alias. */
    hasAccount(accountId: string): Promise<boolean>;
    /** Stored account aliases — used for prompt argument completion and resource discovery. */
    listAccounts(): Promise<string[]>;
    getAuthenticatedClient(accountId: string, requiredScopes: readonly string[]): Promise<OAuth2Client>;
    private refreshWithSingleFlight;
}
