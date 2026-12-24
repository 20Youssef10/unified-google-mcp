import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { McpPlatformError, normaliseError } from '../engine/errors.js';
import { scopeSatisfiedBy } from './types.js';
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
export class OAuthManager {
  private readonly clientId?: string;
  private readonly clientSecret?: string;
  private readonly redirectUri: string;
  private readonly tokenStore?: TokenStore;
  private readonly inFlightRefreshes = new Map<string, Promise<StoredTokenBundle>>();
  /**
   * S-10: per-account generation counter. `deleteAccount` bumps it so an
   * in-flight refresh that started before the deletion never writes the token
   * back afterwards.
   */
  private readonly generations = new Map<string, number>();

  constructor(options: OAuthManagerOptions) {
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.redirectUri = options.redirectUri;
    this.tokenStore = options.tokenStore;
  }

  createBaseClient(): OAuth2Client {
    if (!this.clientId || !this.clientSecret) {
      throw new McpPlatformError(
        'AUTH_REQUIRED',
        'GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are not configured.',
      );
    }
    return new OAuth2Client({
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      redirectUri: this.redirectUri,
    });
  }

  async createAuthorizationUrl(scopes: readonly string[], state: string): Promise<{
    url: string;
    codeVerifier: string;
  }> {
    if (!state || state.length < 16) {
      throw new McpPlatformError('INVALID_ARGUMENT', 'OAuth state parameter must be at least 16 characters.');
    }
    const client = this.createBaseClient();
    const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
    const url = client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [...scopes],
      state,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });
    return { url, codeVerifier };
  }

  async exchangeCode(
    accountId: string,
    code: string,
    codeVerifier: string,
    _requestedScopes: readonly string[],
  ): Promise<StoredTokenBundle> {
    if (!this.tokenStore) {
      throw new McpPlatformError('AUTH_REQUIRED', 'TokenStore is not configured (set GOOGLE_MCP_MASTER_KEY).');
    }
    const client = this.createBaseClient();
    let tokens;
    try {
      const res = await client.getToken({ code, codeVerifier });
      tokens = res.tokens;
    } catch (err) {
      throw normaliseError(err);
    }
    if (!tokens.access_token) {
      throw new McpPlatformError('AUTH_REQUIRED', 'Google did not return an access token.');
    }
    // M-11: fail closed when Google omits the granted scope list — assuming
    // every requested scope was granted would overstate the token's authority.
    const grantedScopes = tokens.scope ? tokens.scope.split(/\s+/).filter(Boolean) : [];
    if (grantedScopes.length === 0) {
      throw new McpPlatformError('AUTH_REQUIRED', 'Google did not return the granted scope list for the new token.');
    }
    const bundle: StoredTokenBundle = {
      accountId,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? undefined,
      expiryDate: tokens.expiry_date ?? undefined,
      scopes: grantedScopes,
      tokenType: tokens.token_type ?? 'Bearer',
      updatedAt: new Date().toISOString(),
    };
    await this.tokenStore.set(accountId, bundle);
    return bundle;
  }

  /** True when any interactive OAuth account is stored for this alias. */
  async hasAccount(accountId: string): Promise<boolean> {
    if (!this.tokenStore) {
      return false;
    }
    try {
      const bundle = await this.tokenStore.get(accountId);
      return Boolean(bundle);
    } catch (err) {
      // M-10: only a missing account is "false"; a decryption / master-key
      // failure must surface as AUTH_REQUIRED instead of silently falling back
      // to ADC.
      throw new McpPlatformError('AUTH_REQUIRED', `Stored credentials for account "${accountId}" could not be read: ${err instanceof Error ? err.message : String(err)}`, {
        cause: err,
      });
    }
  }

  /**
   * Delete the stored Google credentials for an account alias. Used by the
   * OAuth authorization server on client deletion so a deleted client's
   * deterministic token-store alias (and any re-registration of the same
   * client_id) can never inherit its stored refresh tokens.
   */
  async deleteAccount(accountId: string): Promise<void> {
    if (!this.tokenStore) return;
    // S-10: bump the generation BEFORE deleting so any in-flight refresh that
    // started earlier sees the change and skips its tokenStore.set.
    this.generations.set(accountId, (this.generations.get(accountId) ?? 0) + 1);
    this.inFlightRefreshes.delete(accountId);
    await this.tokenStore.delete(accountId);
  }

  /**
   * S-11: revoke the upstream Google grant (refresh token) for an account
   * alias, matching the CLI's best-effort revocation. Returns true when Google
   * accepted the revocation request.
   */
  async revokeUpstream(accountId: string): Promise<boolean> {
    if (!this.tokenStore) return false;
    let bundle: StoredTokenBundle | undefined;
    try {
      bundle = await this.tokenStore.get(accountId);
    } catch {
      return false;
    }
    const token = bundle?.refreshToken ?? bundle?.accessToken;
    if (!token) return false;
    try {
      const res = await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }).toString(),
        signal: AbortSignal.timeout(15_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Stored account aliases — used for prompt argument completion and resource discovery. */
  async listAccounts(): Promise<string[]> {
    if (!this.tokenStore) {
      return [];
    }
    try {
      return await this.tokenStore.listAccounts();
    } catch (err) {
      // M-10: decryption failures must not masquerade as "no accounts".
      throw new McpPlatformError('AUTH_REQUIRED', `Stored account list could not be read: ${err instanceof Error ? err.message : String(err)}`, {
        cause: err,
      });
    }
  }

  async getAuthenticatedClient(
    accountId: string,
    requiredScopes: readonly string[],
    options: { readOnly?: boolean } = {},
  ): Promise<OAuth2Client> {
    if (!this.tokenStore) {
      throw new McpPlatformError('AUTH_REQUIRED', 'TokenStore is not configured (set GOOGLE_MCP_MASTER_KEY).');
    }
    const bundle = await this.tokenStore.get(accountId);
    if (!bundle) {
      throw new McpPlatformError(
        'AUTH_REQUIRED',
        `No stored credentials for account "${accountId}". Run the auth login CLI first.`,
      );
    }
    return this.buildAuthenticatedClient(accountId, bundle, requiredScopes, options);
  }

  /**
   * Single-read variant used by the platform auth resolver: returns undefined
   * only when the account is not stored (decryption errors throw AUTH_REQUIRED).
   */
  async getAuthenticatedClientIfStored(
    accountId: string,
    requiredScopes: readonly string[],
    options: { readOnly?: boolean } = {},
  ): Promise<OAuth2Client | undefined> {
    if (!this.tokenStore) return undefined;
    let bundle: StoredTokenBundle | undefined;
    try {
      bundle = await this.tokenStore.get(accountId);
    } catch (err) {
      throw new McpPlatformError('AUTH_REQUIRED', `Stored credentials for account "${accountId}" could not be read: ${err instanceof Error ? err.message : String(err)}`, {
        cause: err,
      });
    }
    if (!bundle) return undefined;
    return this.buildAuthenticatedClient(accountId, bundle, requiredScopes, options);
  }

  private async buildAuthenticatedClient(
    accountId: string,
    initialBundle: StoredTokenBundle,
    requiredScopes: readonly string[],
    options: { readOnly?: boolean } = {},
  ): Promise<OAuth2Client> {
    let bundle = initialBundle;
    // Scope check uses Google's scope-implication semantics: a broader
    // granted scope (cloud-platform, documents, firebase, ...) satisfies the
    // narrower read scope it covers — otherwise every read tool would fail
    // with a false SCOPE_DENIED for presets like workspace-rw or
    // gcp-platform-read. L-16: drive.readonly ⇒ drive.file only for reads.
    const grantedScopes = new Set(bundle.scopes);
    const missingScopes = requiredScopes.filter(
      (scope) => !scopeSatisfiedBy(scope, grantedScopes, { allowDriveReadForFile: options.readOnly === true }),
    );
    if (missingScopes.length > 0 && requiredScopes.length > 0) {
      throw new McpPlatformError(
        'SCOPE_DENIED',
        `Account "${accountId}" is missing required OAuth scope(s): ${missingScopes.join(', ')}`,
      );
    }

    const expiresSoon = bundle.expiryDate !== undefined && bundle.expiryDate - Date.now() < 60_000;
    if (expiresSoon) {
      if (!bundle.refreshToken) {
        throw new McpPlatformError(
          'AUTH_REQUIRED',
          `Access token for account "${accountId}" has expired and no refresh token is stored.`,
        );
      }
      bundle = await this.refreshWithSingleFlight(accountId, bundle);
    }

    const client = this.createBaseClient();
    client.setCredentials({
      access_token: bundle.accessToken,
      refresh_token: bundle.refreshToken,
      expiry_date: bundle.expiryDate,
      token_type: bundle.tokenType ?? 'Bearer',
      scope: bundle.scopes.join(' '),
    });
    return client;
  }

  private async refreshWithSingleFlight(
    accountId: string,
    bundle: StoredTokenBundle,
  ): Promise<StoredTokenBundle> {
    const existing = this.inFlightRefreshes.get(accountId);
    if (existing) {
      return existing;
    }

    const generationAtStart = this.generations.get(accountId) ?? 0;
    const promise = (async () => {
      try {
        const client = this.createBaseClient();
        client.setCredentials({ refresh_token: bundle.refreshToken });
        const { credentials } = await client.refreshAccessToken();
        if (!credentials.access_token) {
          throw new McpPlatformError('AUTH_REQUIRED', 'Token refresh returned no access token.');
        }
        const updated: StoredTokenBundle = {
          ...bundle,
          accessToken: credentials.access_token,
          refreshToken: credentials.refresh_token ?? bundle.refreshToken,
          expiryDate: credentials.expiry_date ?? undefined,
          scopes: credentials.scope ? credentials.scope.split(/\s+/).filter(Boolean) : bundle.scopes,
          updatedAt: new Date().toISOString(),
        };
        // S-10: if the account was deleted while this refresh was in flight,
        // do NOT resurrect it in the token store.
        if ((this.generations.get(accountId) ?? 0) === generationAtStart) {
          await this.tokenStore!.set(accountId, updated);
        }
        return updated;
      } finally {
        if ((this.generations.get(accountId) ?? 0) === generationAtStart) {
          this.inFlightRefreshes.delete(accountId);
        }
      }
    })();

    this.inFlightRefreshes.set(accountId, promise);
    return promise;
  }
}
