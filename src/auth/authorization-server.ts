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

export {
  LOOPBACK_HOSTS, AUTH_CODE_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS, DEFAULT_SCOPE,
  CLIENT_NAME_MAX, PENDING_TTL_MS, ROTATION_REPLAY_WINDOW_MS, SWEEP_INTERVAL_MS,
  MAX_CLIENTS, MAX_CODES, MAX_ACCESS_TOKENS, MAX_REFRESH_TOKENS, MAX_PENDING, MAX_ROTATED,
  ALIAS_PURGE_TIMEOUT_MS,
  base64url, constantTimeEquals, htmlPage, errorJson,
  isValidRedirectUri, aliasForClient, legacyAliasForClient, sha256Hex, verifySoftwareStatement, isSha256Hex,
} from './as-common.js';
import {
  AUTH_CODE_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS, DEFAULT_SCOPE, CLIENT_NAME_MAX,
  PENDING_TTL_MS, ROTATION_REPLAY_WINDOW_MS, SWEEP_INTERVAL_MS, MAX_CLIENTS, MAX_CODES,
  MAX_ACCESS_TOKENS, MAX_REFRESH_TOKENS, MAX_PENDING, MAX_ROTATED, ALIAS_PURGE_TIMEOUT_MS,
  base64url, constantTimeEquals, htmlPage, errorJson,
  isValidRedirectUri, aliasForClient, legacyAliasForClient, sha256Hex, verifySoftwareStatement, isSha256Hex,
} from './as-common.js';
export type {
  PendingAuthorization, AuthorizationCodeRecord, RefreshTokenRecord, RotatedTokenEntry,
  RegisteredClient, LocalAccessToken, ClientCredentials, OAuthRouteResponse,
  GoogleRelay, AuthorizationServerOptions,
} from './as-common.js';
import type {
  PendingAuthorization, AuthorizationCodeRecord, RefreshTokenRecord, RotatedTokenEntry,
  RegisteredClient, LocalAccessToken, ClientCredentials, OAuthRouteResponse,
  GoogleRelay, AuthorizationServerOptions,
} from './as-common.js';
import { authorizationServerMetadata } from './as-metadata.js';
import { isCimdUrl, fetchCimdDocument, MAX_CIMD_CACHE, type LookupAllFn } from './as-cimd.js';
export { MAX_CIMD_CACHE } from './as-cimd.js';
import { parseDcrRegistration } from './as-dcr.js';
import { parseClientUpdate } from './as-manage.js';
import { verifyPkceS256, validateResourceIndicator } from './as-token.js';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AppLogger } from '../logging/logger.js';
import type { OAuthStateSnapshot, OAuthStateStore } from './oauth-state-store.js';

export class OAuthAuthorizationServer {
  private readonly baseUrl: string;
  private readonly googleScopes: readonly string[];
  private readonly accessTokenTtlSeconds: number;
  private readonly logger: AppLogger;
  private readonly clock: () => number;
  private readonly googleRelay: GoogleRelay;
  private readonly stateStore?: OAuthStateStore;
  private readonly softwareStatementJwks?: unknown;
  private readonly serviceDocumentationUrl?: string;
  private readonly mcpResourceUrl?: string;
  private readonly allowedRedirectHosts: readonly string[];
  private readonly requireSignedStatements: boolean;
  private readonly cimdFetch?: typeof fetch;
  private readonly cimdLookup?: LookupAllFn;
  private readonly cimdCache = new Map<string, { doc: Record<string, unknown>; expiresAt: number }>();
  private readonly onTokensRevoked?: (accountAlias: string) => void;
  private persistTimer?: ReturnType<typeof setTimeout>;
  private sweepTimer?: ReturnType<typeof setInterval> | undefined;
  /** Recently rotated refresh-token hashes (replay detection / family revocation). */
  private readonly rotated = new Map<string, RotatedTokenEntry>();
  /** RES-001: in-flight per-alias Google token-store purges started by client
   * DELETE — a re-registration of the same client_id must await its barrier. */
  private readonly aliasPurges = new Map<string, Promise<void>>();

  // Token maps are keyed by SHA-256 hex digests of the raw tokens — raw
  // bearer/refresh/code values never appear in map keys or persisted state.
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
    this.stateStore = options.stateStore;
    this.softwareStatementJwks = options.softwareStatementJwks;
    this.serviceDocumentationUrl = options.serviceDocumentationUrl;
    this.mcpResourceUrl = options.mcpResourceUrl;
    this.allowedRedirectHosts = options.allowedRedirectHosts ?? [];
    this.requireSignedStatements = options.requireSignedStatements ?? false;
    this.cimdFetch = options.cimdFetch;
    this.cimdLookup = options.cimdLookup;
    this.onTokensRevoked = options.onTokensRevoked;
    this.startSweep();
  }

  /** Load persisted state (call once, before serving requests). Fails closed — an undecryptable state file aborts startup instead of silently starting from empty state. */
  async init(): Promise<void> {
    if (!this.stateStore) return;
    const snapshot = await this.stateStore.load();
    if (snapshot) this.restore(snapshot);
    this.sweep();
    this.logger.info(
      { event: 'oauth_as', clients: this.clients.size, accessTokens: this.accessTokens.size, refreshTokens: this.refreshTokens.size },
      'OAuth AS state restored from persistence',
    );
  }

  /**
   * Serialise the durable part of the state (pending browser flows are
   * deliberately not persisted). Plaintext client secrets are never
   * persisted — only their SHA-256 hash — and token maps are keyed by token
   * digests, so no raw bearer/refresh/code value touches disk.
   */
  snapshot(): OAuthStateSnapshot {
    return {
      v: 1,
      savedAt: this.clock(),
      clients: [...this.clients.values()].map((c) => ({
        clientId: c.clientId,
        ...(c.clientName !== undefined ? { clientName: c.clientName } : {}),
        redirectUris: c.redirectUris,
        grantTypes: c.grantTypes,
        tokenEndpointAuthMethod: c.tokenEndpointAuthMethod,
        // LOW-007: only the digest is persisted — the raw registration access
        // token never touches disk (mirrors the hashed clientSecret handling).
        registrationAccessTokenHash: c.registrationAccessTokenHash,
        createdAt: c.createdAt,
        ...(c.origin ? { origin: c.origin } : {}),
        ...(c.softwareStatementBound !== undefined ? { softwareStatementBound: c.softwareStatementBound } : {}),
        clientSecretHash: c.clientSecretHash ? c.clientSecretHash.toString('base64') : undefined,
      })) as unknown as Array<Record<string, unknown>>,
      codes: [...this.codes.entries()].map(([hash, record]) => [hash, { ...record }]) as unknown as Array<
        [string, Record<string, unknown>]
      >,
      accessTokens: [...this.accessTokens.entries()].map(([hash, record]) => [hash, { ...record }]) as unknown as Array<
        [string, Record<string, unknown>]
      >,
      refreshTokens: [...this.refreshTokens.entries()].map(([hash, record]) => [hash, { ...record }]) as unknown as Array<
        [string, Record<string, unknown>]
      >,
      // BUG-5: persist unexpired rotation-replay markers so a restart cannot
      // erase family-revocation protection for the replay window.
      rotated: [...this.rotated.entries()]
        .filter(([, entry]) => entry.until > this.clock())
        .map(([hash, entry]) => [hash, { ...entry }]),
    };
  }

  private restore(snapshot: OAuthStateSnapshot): void {
    const now = this.clock();
    for (const raw of snapshot.clients ?? []) {
      const client = { ...raw } as unknown as RegisteredClient;
      // Defense in depth: a plaintext clientSecret must never be restored.
      delete client.clientSecret;
      if (typeof raw.clientSecretHash === 'string') {
        client.clientSecretHash = Buffer.from(raw.clientSecretHash, 'base64');
      } else {
        client.clientSecretHash = undefined;
      }
      // LOW-007: migrate legacy v0.7.0 snapshots that carried the raw
      // registration access token — from v0.7.1 only the digest is persisted.
      // A hash-less client without a raw token gets an unknown random digest
      // (its management endpoint stays locked until re-registration). A valid
      // digest without a raw token (v0.7.1 snapshots) normalises the raw
      // field to '' so every `.length` access stays safe.
      if (typeof client.registrationAccessTokenHash !== 'string' || !isSha256Hex(client.registrationAccessTokenHash)) {
        const rawToken =
          typeof client.registrationAccessToken === 'string' && client.registrationAccessToken.length > 0
            ? client.registrationAccessToken
            : '';
        client.registrationAccessTokenHash = sha256Hex(rawToken.length > 0 ? rawToken : base64url(randomBytes(32)));
        client.registrationAccessToken = rawToken;
      } else if (typeof client.registrationAccessToken !== 'string') {
        client.registrationAccessToken = '';
      }
      if (client.clientId && Array.isArray(client.redirectUris)) this.clients.set(client.clientId, client);
    }
    for (const [token, raw] of snapshot.accessTokens ?? []) {
      const record = raw as unknown as LocalAccessToken;
      if (record.expiresAt > now) this.accessTokens.set(isSha256Hex(token) ? token : sha256Hex(token), record);
    }
    for (const [token, raw] of snapshot.refreshTokens ?? []) {
      const record = raw as unknown as RefreshTokenRecord;
      if (!record.revoked && record.expiresAt > now) this.refreshTokens.set(isSha256Hex(token) ? token : sha256Hex(token), record);
    }
    for (const [token, raw] of snapshot.codes ?? []) {
      const record = raw as unknown as AuthorizationCodeRecord;
      if (!record.used && record.expiresAt > now) this.codes.set(isSha256Hex(token) ? token : sha256Hex(token), record);
    }
    for (const [hash, raw] of snapshot.rotated ?? []) {
      const entry = raw as unknown as RotatedTokenEntry | undefined;
      if (
        entry &&
        typeof entry.until === 'number' &&
        entry.until > now &&
        typeof entry.clientId === 'string' &&
        typeof entry.accountAlias === 'string' &&
        isSha256Hex(hash)
      ) {
        this.rotated.set(hash, { clientId: entry.clientId, accountAlias: entry.accountAlias, until: entry.until });
      }
    }
  }

  /** Debounced persistence after any state mutation. */
  private schedulePersist(): void {
    if (!this.stateStore) return;
    if (this.persistTimer !== undefined) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined;
      const snap = this.snapshot();
      void this.stateStore?.save(snap).catch((err) => {
        this.logger.warn({ err, event: 'oauth_as' }, 'OAuth AS state persist failed');
      });
    }, 250);
    this.persistTimer.unref?.();
  }

  /** Persist any pending debounced state immediately — call before shutdown/restart so the last 250ms of mutations are not lost. */
  async flush(): Promise<void> {
    if (!this.stateStore) return;
    if (this.persistTimer !== undefined) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }
    try {
      await this.stateStore.save(this.snapshot());
    } catch (err) {
      this.logger.warn({ err, event: 'oauth_as' }, 'OAuth AS state flush failed');
    }
  }

  /** Stop background timers (tests / shutdown). */
  close(): void {
    if (this.sweepTimer !== undefined) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }
  }

  private startSweep(): void {
    this.sweepTimer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }

  /**
   * Periodic state hygiene: drop expired/used codes, expired access tokens,
   * expired/revoked refresh tokens, stale pending authorizations and aged
   * rotation-replay entries, then enforce hard caps on every map so the
   * authorization server's memory stays bounded (oldest entries evicted).
   */
  private sweep(): void {
    const now = this.clock();
    let mutated = false;
    for (const [hash, record] of this.codes) {
      if (record.used || record.expiresAt <= now) {
        this.codes.delete(hash);
        mutated = true;
      }
    }
    for (const [hash, record] of this.accessTokens) {
      if (record.expiresAt <= now) {
        this.accessTokens.delete(hash);
        mutated = true;
      }
    }
    for (const [hash, record] of this.refreshTokens) {
      if (record.revoked || record.expiresAt <= now) {
        this.refreshTokens.delete(hash);
        mutated = true;
      }
    }
    for (const [id, record] of this.pending) {
      if (now - record.createdAt > PENDING_TTL_MS) {
        this.pending.delete(id);
        mutated = true;
      }
    }
    for (const [hash, entry] of this.rotated) {
      if (now >= entry.until) {
        this.rotated.delete(hash);
      }
    }
    this.capMap(this.clients, MAX_CLIENTS, 'clients');
    this.capMap(this.codes, MAX_CODES, 'codes');
    this.capMap(this.accessTokens, MAX_ACCESS_TOKENS, 'accessTokens');
    this.capMap(this.refreshTokens, MAX_REFRESH_TOKENS, 'refreshTokens');
    this.capMap(this.pending, MAX_PENDING, 'pending');
    this.capMap(this.rotated, MAX_ROTATED, 'rotated');
    for (const [url, entry] of this.cimdCache) {
      if (entry.expiresAt <= now) this.cimdCache.delete(url);
    }
    this.capMap(this.cimdCache, MAX_CIMD_CACHE, 'cimdCache');
    if (mutated) this.schedulePersist();
  }

  private capMap<K, V>(map: Map<K, V>, cap: number, label: string): void {
    let overflow = map.size - cap;
    if (overflow <= 0) return;
    this.logger.warn({ event: 'oauth_as', map: label, size: map.size, cap }, 'OAuth AS state map over cap; evicting oldest entries');
    for (const key of map.keys()) {
      if (overflow <= 0) break;
      map.delete(key);
      overflow -= 1;
    }
  }

  // ---------------------------------------------------------------- RFC 8414

  metadata(): Record<string, unknown> {
    return authorizationServerMetadata(this.baseUrl, this.serviceDocumentationUrl);
  }
  // ---------------------------------------------------- CIMD (2026-07-28)

  private isAllowedRedirect(raw: string): boolean {
    if (!isValidRedirectUri(raw)) return false;
    if (this.allowedRedirectHosts.length === 0) return true;
    try {
      const uri = new URL(raw);
      return this.allowedRedirectHosts.includes(uri.hostname);
    } catch {
      return false;
    }
  }

  /** True when a client_id is an HTTPS URL with a path (CIMD draft). */
  private isCimdUrl(clientId: string): boolean {
    return isCimdUrl(clientId);
  }

  private async fetchCimdDocument(clientId: string): Promise<{ doc: Record<string, unknown> } | { error: string }> {
    return fetchCimdDocument(clientId, {
      ...(this.cimdFetch ? { cimdFetch: this.cimdFetch } : {}),
      clock: this.clock,
      cache: this.cimdCache,
      ...(this.cimdLookup ? { lookupAll: this.cimdLookup } : {}),
    });
  }

  /**
   * Shared software_statement verification and claim-overlay helper (HIGH-2).
   * Used by BOTH registerClientMetadata() and authorize-time CIMD onboarding
   * so verified signed claims always override the outer metadata document.
   */
  private verifyAndOverlayStatement(
    doc: Record<string, unknown>,
    expectedClientId: string,
  ):
    | { ok: true; merged: Record<string, unknown>; statementPayload?: Record<string, unknown> }
    | { ok: false; code: string; error: string } {
    const softwareStatement = typeof doc.software_statement === 'string' ? doc.software_statement : undefined;
    if (!softwareStatement) {
      if (this.requireSignedStatements) {
        return {
          ok: false,
          code: 'invalid_software_statement',
          error:
            'This authorization server requires a signed software_statement for client onboarding (MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS=true).',
        };
      }
      return { ok: true, merged: doc };
    }
    if (!this.softwareStatementJwks) {
      return {
        ok: false,
        code: 'invalid_software_statement',
        error:
          'Signed software statements are not accepted: no trusted software-publisher JWKS is configured on this server. Onboard with an unsigned metadata document instead (PKCE still protects the flow).',
      };
    }
    const verified = verifySoftwareStatement(softwareStatement, this.softwareStatementJwks, () => this.clock());
    if (!verified.ok) {
      return { ok: false, code: 'invalid_software_statement', error: verified.error };
    }
    const payload = verified.payload;
    if (payload.client_id !== undefined && payload.client_id !== expectedClientId) {
      return {
        ok: false,
        code: 'invalid_client_metadata',
        error: 'The software_statement client_id does not match the outer client_id.',
      };
    }
    const merged: Record<string, unknown> = { ...doc };
    if (payload.redirect_uris !== undefined) merged.redirect_uris = payload.redirect_uris;
    if (payload.client_name !== undefined) merged.client_name = payload.client_name;
    if (payload.grant_types !== undefined) merged.grant_types = payload.grant_types;
    return { ok: true, merged, statementPayload: payload };
  }

  /** Shared metadata field validation for CIMD clients (POST and authorize paths). */
  private validateCimdFields(doc: Record<string, unknown>):
    | { ok: true; redirectUris: string[]; grantTypes: string[]; clientName?: string }
    | { ok: false; code: string; error: string } {
    const authMethodRaw = doc.token_endpoint_auth_method ?? 'none';
    if (authMethodRaw !== 'none') {
      return {
        ok: false,
        code: 'invalid_client_metadata',
        error:
          'CIMD onboarding supports token_endpoint_auth_method "none" (PKCE public clients); confidential clients should use dynamic registration.',
      };
    }
    const redirectUrisRaw = doc.redirect_uris;
    if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 8) {
      return { ok: false, code: 'invalid_redirect_uri', error: 'redirect_uris must be a non-empty array (max 8 entries).' };
    }
    const redirectUris: string[] = [];
    for (const raw of redirectUrisRaw) {
      if (typeof raw !== 'string' || !this.isAllowedRedirect(raw)) {
        return {
          ok: false,
          code: 'invalid_redirect_uri',
          error: 'redirect_uris must be https or loopback http URLs (and match any configured host allowlist).',
        };
      }
      redirectUris.push(raw);
    }
    const grantTypesRaw = doc.grant_types ?? ['authorization_code', 'refresh_token'];
    if (
      !Array.isArray(grantTypesRaw) ||
      grantTypesRaw.length === 0 ||
      grantTypesRaw.some((g) => g !== 'authorization_code' && g !== 'refresh_token')
    ) {
      return {
        ok: false,
        code: 'invalid_client_metadata',
        error: 'Only the authorization_code and refresh_token grant types are supported.',
      };
    }
    const clientNameRaw = doc.client_name;
    const clientName =
      clientNameRaw === undefined ? undefined : typeof clientNameRaw === 'string' ? clientNameRaw.slice(0, CLIENT_NAME_MAX) : null;
    if (clientName === null) {
      return { ok: false, code: 'invalid_client_metadata', error: 'client_name must be a string.' };
    }
    return {
      ok: true,
      redirectUris,
      grantTypes: [...new Set(grantTypesRaw as string[])],
      ...(clientName !== undefined ? { clientName } : {}),
    };
  }

  /** Resolve a client for /oauth/authorize, fetching a CIMD document for a URL-shaped client_id (P1-1). */
  private async resolveClientForAuthorize(clientId: string): Promise<RegisteredClient | undefined> {
    const existing = this.clients.get(clientId);
    if (existing) return existing;
    if (!this.isCimdUrl(clientId)) return undefined;
    const fetched = await this.fetchCimdDocument(clientId);
    if ('error' in fetched) {
      this.logger.warn({ event: 'oauth_as', clientId, error: fetched.error }, 'CIMD document fetch failed at authorize');
      return undefined;
    }
    // HIGH-2: always verify a present software_statement (even when
    // requireSignedStatements=false) and apply its signed claims.
    const overlay = this.verifyAndOverlayStatement(fetched.doc, clientId);
    if (!overlay.ok) {
      this.logger.warn({ event: 'oauth_as', clientId, error: overlay.error }, 'CIMD software_statement validation failed at authorize');
      return undefined;
    }
    const fields = this.validateCimdFields(overlay.merged);
    if (!fields.ok) {
      this.logger.warn({ event: 'oauth_as', clientId, error: fields.error }, 'CIMD metadata rejected at authorize');
      return undefined;
    }
    if (this.clients.size >= MAX_CLIENTS) {
      this.logger.warn({ event: 'oauth_as', clientId }, 'CIMD onboarding rejected: client capacity reached');
      return undefined;
    }
    const client: RegisteredClient = {
      clientId,
      ...(fields.clientName !== undefined ? { clientName: fields.clientName } : {}),
      redirectUris: fields.redirectUris,
      grantTypes: fields.grantTypes,
      tokenEndpointAuthMethod: 'none',
      registrationAccessToken: '',
      registrationAccessTokenHash: sha256Hex(base64url(randomBytes(32))),
      createdAt: this.clock(),
      origin: 'cimd',
      softwareStatementBound: Boolean(overlay.statementPayload),
    };
    this.clients.set(clientId, client);
    this.logger.info({ event: 'oauth_as', clientId, cimd: true, signed: Boolean(overlay.statementPayload) }, 'OAuth client onboarded from CIMD document at authorize');
    this.schedulePersist();
    return client;
  }

  /**
   * Client ID Metadata Document onboarding: the client self-asserts its
   * identity via a metadata document (optionally a JWS-signed software
   * statement verified against the server's TRUSTED publisher JWKS —
   * client-supplied jwks documents are never used for verification). Unlike
   * RFC 7591 DCR the client_id is caller-chosen, no registration access
   * token is issued, and clients authenticate at runtime with PKCE only.
   * Re-posting the document updates the client when it was created via CIMD;
   * DCR-created clients are rejected here to prevent cross-protocol hijacks.
   *
   * P1-1: when client_id is an HTTPS URL with a path, the authorization
   * server fetches and validates the metadata document at that URL per the
   * CIMD draft. Opaque client_ids remain supported as a documented vendor
   * extension via this POST endpoint.
   */
  async registerClientMetadata(body: unknown): Promise<OAuthRouteResponse> {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return errorJson(400, 'invalid_client_metadata', 'The client metadata document must be a JSON object.');
    }
    let doc = { ...(body as Record<string, unknown>) };

    // P1-1: URL-shaped client_id → fetch the document at that URL and treat it
    // as authoritative (the POST body is only kept for a software_statement).
    const rawUrlClientId = doc.client_id;
    const urlClientId = typeof rawUrlClientId === 'string' && this.isCimdUrl(rawUrlClientId) ? rawUrlClientId : undefined;
    if (urlClientId) {
      const fetched = await this.fetchCimdDocument(urlClientId);
      if ('error' in fetched) {
        return errorJson(400, 'invalid_client_metadata', fetched.error);
      }
      doc = { ...fetched.doc, ...(typeof doc.software_statement === 'string' ? { software_statement: doc.software_statement } : {}) };
    }

    // Verify optional software_statement and fold its signed claims in
    // (client_id agreement checked against the effective URL or opaque ID).
    const expectedClientId = urlClientId ?? (typeof doc.client_id === 'string' ? doc.client_id : '');
    const overlay = this.verifyAndOverlayStatement(doc, expectedClientId);
    if (!overlay.ok) {
      return errorJson(400, overlay.code, overlay.error);
    }
    doc = overlay.merged;
    const statementPayload = overlay.statementPayload;
    const softwareStatement = typeof doc.software_statement === 'string' ? doc.software_statement : undefined;

    // BUG-1: URL-shaped CIMD client_ids are validated by isCimdUrl(), not the
    // opaque-slug regex (which rejected ':' and '/' in every URL). For URL
    // onboarding, the final client_id must equal the fetched URL.
    const clientIdRaw = doc.client_id;
    const isUrlId = typeof clientIdRaw === 'string' && this.isCimdUrl(clientIdRaw);
    if (
      typeof clientIdRaw !== 'string' ||
      (urlClientId !== undefined
        ? !isUrlId || clientIdRaw !== urlClientId
        : !/^[A-Za-z0-9._-]{8,100}$/.test(clientIdRaw))
    ) {
      return errorJson(400, 'invalid_client_metadata', 'client_id must be 8-100 characters of [A-Za-z0-9._-] (or a valid HTTPS CIMD URL).');
    }
    // RES-001: linearise against a concurrent/in-flight DELETE of the same
    // client_id — a CIMD re-registration must not observe the deleted
    // client's Google token-store alias while its purge is still running.
    await Promise.all([
      this.awaitAliasPurge(aliasForClient(clientIdRaw)),
      this.awaitAliasPurge(legacyAliasForClient(clientIdRaw)),
    ]);

    const fields = this.validateCimdFields(doc);
    if (!fields.ok) {
      return errorJson(400, fields.code, fields.error);
    }
    const { redirectUris, grantTypes, clientName } = fields;

    const existing = this.clients.get(clientIdRaw);
    if (existing && existing.origin !== 'cimd') {
      return errorJson(
        400,
        'invalid_client_metadata',
        'client_id is already registered via dynamic registration; manage it through /oauth/register/{client_id} instead.',
      );
    }
    if (existing && existing.softwareStatementBound && !softwareStatement) {
      return errorJson(400, 'invalid_client_metadata', 'This client is bound to a signed software statement; updates must carry another signed statement.');
    }
    // SEC-003: an existing UNSIGNED CIMD client must not be overwritten by an
    // unauthenticated re-post — that would let anyone swap its redirect_uris
    // and hijack future authorisation codes. Updates require the registration
    // access token (PUT /oauth/register/{client_id}) or a signed statement.
    if (existing && !existing.softwareStatementBound && !softwareStatement) {
      return errorJson(
        401,
        'invalid_client_metadata',
        'client_id is already onboarded; unsigned CIMD clients are immutable (no registration access token was ever issued). Register a different client_id, or re-post with a signed software_statement.',
      );
    }

    const registrationAccessToken =
      existing && existing.registrationAccessToken.length > 0 ? existing.registrationAccessToken : base64url(randomBytes(32));
    if (!existing && this.clients.size >= MAX_CLIENTS) {
      return errorJson(429, 'temporarily_unavailable', 'Client registration capacity reached; try again later.');
    }
    const client: RegisteredClient = {
      clientId: clientIdRaw,
      ...(clientName !== undefined ? { clientName } : {}),
      redirectUris,
      grantTypes,
      tokenEndpointAuthMethod: 'none',
      registrationAccessToken,
      registrationAccessTokenHash: sha256Hex(registrationAccessToken),
      createdAt: existing?.createdAt ?? this.clock(),
      origin: 'cimd',
      softwareStatementBound: Boolean(statementPayload),
    };
    this.clients.set(client.clientId, client);
    this.logger.info(
      { event: 'oauth_as', clientId: client.clientId, cimd: true, signed: Boolean(statementPayload) },
      'OAuth client onboarded via client metadata document (CIMD)',
    );
    this.schedulePersist();

    const response: Record<string, unknown> = {
      client_id: client.clientId,
      redirect_uris: client.redirectUris,
      grant_types: client.grantTypes,
      token_endpoint_auth_method: client.tokenEndpointAuthMethod,
      client_metadata_uri: `${this.baseUrl}/oauth/client-metadata/${encodeURIComponent(client.clientId)}`,
      onboarding: 'cimd',
      ...(statementPayload ? { software_statement_verified: true } : {}),
    };
    if (client.clientName !== undefined) response.client_name = client.clientName;
    return { status: existing ? 200 : 201, json: response, headers: { 'cache-control': 'no-store' } };
  }

  /** Read back the stored CIMD metadata document for one client. */
  clientMetadataDocument(clientId: string): OAuthRouteResponse {
    const client = this.clients.get(clientId);
    if (!client || client.origin !== 'cimd') {
      return errorJson(404, 'not_found', 'No client metadata document for this client id.');
    }
    const response: Record<string, unknown> = {
      client_id: client.clientId,
      redirect_uris: client.redirectUris,
      grant_types: client.grantTypes,
      token_endpoint_auth_method: client.tokenEndpointAuthMethod,
    };
    if (client.clientName !== undefined) response.client_name = client.clientName;
    return { status: 200, json: response, headers: { 'cache-control': 'no-store' } };
  }

  // ------------------------------------------------------- RFC 7591 / 7592

  registerClient(body: unknown): OAuthRouteResponse {
    if (this.requireSignedStatements) {
      return errorJson(
        400,
        'registration_not_allowed',
        'Dynamic client registration is disabled while signed software statements are required; onboard with a CIMD metadata document carrying a signed software_statement.',
      );
    }
    const parsed = parseDcrRegistration(body, (raw) => this.isAllowedRedirect(raw));
    if (parsed.error) return parsed.error;
    const { redirectUris, grantTypes, authMethod, clientName } = parsed;

    const registrationAccessToken = base64url(randomBytes(32));
    if (this.clients.size >= MAX_CLIENTS) {
      return errorJson(429, 'temporarily_unavailable', 'Client registration capacity reached; try again later.');
    }
    const client: RegisteredClient = {
      clientId: `mcp-${randomUUID()}`,
      clientName,
      redirectUris,
      grantTypes: [...new Set(grantTypes as string[])],
      tokenEndpointAuthMethod: authMethod,
      registrationAccessToken,
      registrationAccessTokenHash: sha256Hex(registrationAccessToken),
      createdAt: this.clock(),
    };
    if (authMethod !== 'none') {
      const secret = base64url(randomBytes(32));
      client.clientSecret = secret;
      client.clientSecretHash = createHash('sha256').update(secret, 'utf8').digest();
    }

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
    // The plaintext secret exists only in this one 201 response; the stored
    // client keeps just its SHA-256 hash (nothing plaintext at rest).
    delete client.clientSecret;
    this.clients.set(client.clientId, client);
    this.logger.info({ event: 'oauth_as', clientId: client.clientId, authMethod }, 'OAuth client registered');
    this.schedulePersist();
    return { status: 201, json: response, headers: { 'cache-control': 'no-store', 'pragma': 'no-cache' } };
  }

  /**
   * RES-001: start (and track) the Google token-store purge for a deleted
   * client's alias. The returned barrier settles when the purge completes or
   * the bounded timeout elapses (whichever first) — it never rejects, so
   * awaiting it can never fail a client DELETE. The barrier stays in
   * {@link aliasPurges} while in flight so that a concurrent CIMD
   * re-registration of the same client_id awaits it before onboarding.
   */
  private trackAliasPurge(alias: string, clientId: string): Promise<void> {
    const purge = (async () => {
      // S-11: revoke the upstream Google grant before purging the local
      // copy (kept inside the tracked barrier so it cannot be skipped).
      try {
        await this.googleRelay.revokeUpstream?.(alias);
      } catch (err) {
        this.logger.warn({ err, event: 'oauth_as', clientId }, 'Upstream Google revocation failed on client deletion');
      }
      await this.googleRelay.deleteAccount?.(alias);
    })();
    if (!purge) {
      // No token-store deletion is possible (no relay wired) — nothing to linearise.
      return Promise.resolve();
    }
    const guarded = purge.then(
      () => undefined,
      (err: unknown) => {
        this.logger.warn({ err, event: 'oauth_as', clientId }, 'Failed to purge stored Google tokens for deleted client');
      },
    );
    const barrier = Promise.race([
      guarded,
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ALIAS_PURGE_TIMEOUT_MS);
        timer.unref();
      }),
    ]);
    const tracked = barrier.finally(() => {
      if (this.aliasPurges.get(alias) === tracked) this.aliasPurges.delete(alias);
    });
    this.aliasPurges.set(alias, tracked);
    return tracked;
  }

  /** Await any in-flight token-store purge barrier for an account alias (RES-001). */
  private async awaitAliasPurge(alias: string): Promise<void> {
    const barrier = this.aliasPurges.get(alias);
    if (barrier) await barrier;
  }

  async manageClient(clientId: string, method: 'GET' | 'PUT' | 'DELETE', bearer: string | undefined, body: unknown): Promise<OAuthRouteResponse> {
    const client = this.clients.get(clientId);
    if (!client) {
      return errorJson(401, 'invalid_token', 'Unknown client id.', { 'www-authenticate': 'Bearer' });
    }
    // LOW-007: digest comparison — identical for live clients (raw token held
    // in memory) and restored clients (only the persisted hash exists).
    if (
      !bearer ||
      !client.registrationAccessTokenHash ||
      !constantTimeEquals(sha256Hex(bearer), client.registrationAccessTokenHash)
    ) {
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
      const revokedAliases = new Set<string>();
      for (const [_token, record] of this.refreshTokens) {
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
      // T-003 (HIGH-002): a deleted client must leave NOTHING claimable
      // behind. In-flight pending browser authorizations and unexpired
      // authorization codes bound to this client_id are purged too —
      // otherwise a re-registration of the same caller-chosen client_id
      // (CIMD) inherits the previous lifecycle's flows and codes.
      for (const [id, record] of this.pending) {
        if (record.clientId === clientId) this.pending.delete(id);
      }
      for (const [hash, record] of this.codes) {
        if (record.clientId === clientId) this.codes.delete(hash);
      }
      // M-12: clear rotation-replay entries for this client so a replayed old
      // refresh token cannot revoke a re-registered client's tokens.
      for (const [hash, entry] of this.rotated) {
        if (entry.clientId === clientId) this.rotated.delete(hash);
      }
      // The deterministic per-client Google token-store alias must be purged
      // as well: the stored Google refresh tokens must not outlive the client
      // that consented to them. RES-001: the purge is tracked as a deletion
      // barrier and awaited (bounded by ALIAS_PURGE_TIMEOUT_MS) so the 204 is
      // returned only once the stored Google tokens are actually gone — a
      // DELETE immediately followed by a re-registration of the same
      // client_id can no longer race the async token-store file deletion.
      const alias = aliasForClient(clientId);
      revokedAliases.add(alias);
      const purgeAliases = [alias];
      // LOW-1 migration: if a pre-v1.0.4 token bundle exists under the legacy
      // 12-hex alias, purge it too so stored Google tokens are never orphaned.
      const legacyAlias = legacyAliasForClient(clientId);
      if (legacyAlias !== alias && this.googleRelay.hasAccount) {
        const hasLegacy = await this.googleRelay.hasAccount(legacyAlias).catch(() => false);
        if (hasLegacy) {
          purgeAliases.push(legacyAlias);
          revokedAliases.add(legacyAlias);
        }
      }
      const purged = Promise.all(purgeAliases.map((a) => this.trackAliasPurge(a, clientId)));
      this.logger.info({ event: 'oauth_as', clientId }, 'OAuth client deleted');
      this.schedulePersist();
      for (const a of revokedAliases) this.onTokensRevoked?.(a);
      await purged;
      return { status: 204, headers: { 'cache-control': 'no-store' } };
    }
    // PUT — full replacement of the editable metadata (RFC 7592).
    return this.registerClientUpdate(client, body);
  }

  private registerClientUpdate(client: RegisteredClient, body: unknown): OAuthRouteResponse {
    const parsed = parseClientUpdate(body, client.clientName, (raw) => this.isAllowedRedirect(raw));
    if (parsed.error) return parsed.error;
    const { redirectUris, clientName } = parsed;
    client.redirectUris = redirectUris;
    client.clientName = clientName;
    this.schedulePersist();
    const response: Record<string, unknown> = {
      client_id: client.clientId,
      client_id_expires_at: 0,
      redirect_uris: client.redirectUris,
      grant_types: client.grantTypes,
      token_endpoint_auth_method: client.tokenEndpointAuthMethod,
      registration_client_uri: `${this.baseUrl}/oauth/register/${encodeURIComponent(client.clientId)}`,
      // RFC 7592: echo the registration token only while the raw value is
      // still held in memory (a restored client carries only its digest).
      ...(client.registrationAccessToken.length > 0 ? { registration_access_token: client.registrationAccessToken } : {}),
    };
    if (client.clientName !== undefined) response.client_name = client.clientName;
    return { status: 200, json: response, headers: { 'cache-control': 'no-store' } };
  }

  // -------------------------------------------------- authorization endpoint

  async authorize(params: URLSearchParams): Promise<OAuthRouteResponse> {
    const clientId = params.get('client_id');
    const client = clientId ? await this.resolveClientForAuthorize(clientId) : undefined;
    if (!client) {
      return this.authorizeErrorPage('Unknown client', 'The client_id is not registered on this server. Register a client first (RFC 7591), or use an HTTPS CIMD metadata-document client_id.');
    }
    const redirectUri = params.get('redirect_uri') ?? client.redirectUris[0];
    if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
      // RFC 6749 4.1.2.1 — never redirect to an unregistered redirect_uri.
      return this.authorizeErrorPage('Invalid redirect URI', 'The redirect_uri does not exactly match a registered redirect URI.');
    }
    // P1-2 / C-05: RFC 8707 resource indicator is required when configured.
    let resource = params.get('resource') ?? '';
    if (this.mcpResourceUrl) {
      if (!resource) {
        return this.redirectToClient(redirectUri, params.get('state'), {
          error: 'invalid_target',
          error_description: 'The resource parameter is required (RFC 8707) and must equal the canonical MCP resource URI.',
        });
      }
      if (resource !== this.mcpResourceUrl) {
        return this.redirectToClient(redirectUri, params.get('state'), {
          error: 'invalid_target',
          error_description: 'The resource parameter does not match the canonical MCP resource URI.',
        });
      }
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
        resource,
        // Per-client alias derived from the unique client_id — two clients
        // sharing a client_name can never overwrite each other's tokens.
        accountAlias: aliasForClient(client.clientId),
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
    // Consume the pending flow IMMEDIATELY — before ANY await. HIGH-003: the
    // previous check-then-delete across the exchangeCode await let two
    // concurrent callbacks carrying the same state both pass the existence
    // check and race two upstream Google token exchanges.
    this.pending.delete(pendingId);
    const googleError = params.get('error');
    if (googleError) {
      return this.redirectToClient(record.redirectUri, record.originalState, { error: 'access_denied', error_description: `Google authorization failed: ${googleError}` });
    }
    const googleCode = params.get('code');
    if (!googleCode) {
      return this.redirectToClient(record.redirectUri, record.originalState, { error: 'invalid_request', error_description: 'Google did not return an authorization code.' });
    }
    if (this.clock() - record.createdAt > 5 * 60_000) {
      return this.authorizeErrorPage('Authorization expired', 'The Google authorization timed out; restart the flow.');
    }

    try {
      await this.googleRelay.exchangeCode(record.accountAlias, googleCode, record.googleCodeVerifier, this.googleScopes);
    } catch (err) {
      this.logger.warn({ err, event: 'oauth_as' }, 'Google code exchange failed');
      return this.authorizeErrorPage('Google sign-in failed', 'The Google authorization code could not be exchanged. Restart the flow.');
    }

    const code = base64url(randomBytes(32));
    this.codes.set(sha256Hex(code), {
      clientId: record.clientId,
      redirectUri: record.redirectUri,
      codeChallenge: record.codeChallenge,
      scope: record.scope,
      resource: record.resource,
      accountAlias: record.accountAlias,
      expiresAt: this.clock() + AUTH_CODE_TTL_SECONDS * 1000,
      used: false,
    });
    this.logger.info({ event: 'oauth_as', clientId: record.clientId, accountAlias: record.accountAlias }, 'Authorization code issued');
    this.schedulePersist();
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
    const codeHash = code ? sha256Hex(code) : undefined;
    const record = codeHash ? this.codes.get(codeHash) : undefined;
    if (!record) {
      return errorJson(400, 'invalid_grant', 'The authorization code is unknown or expired.');
    }
    if (record.used) {
      // RFC 6749 4.1.2 — a replayed code revokes tokens previously issued for it.
      this.codes.delete(codeHash!);
      this.revokeTokensForClient(record.clientId, record.accountAlias);
      return errorJson(400, 'invalid_grant', 'The authorization code has already been used (issued tokens revoked).');
    }
    if (this.clock() > record.expiresAt) {
      this.codes.delete(codeHash!);
      return errorJson(400, 'invalid_grant', 'The authorization code has expired.');
    }
    if (record.clientId !== credentials.clientId) {
      return errorJson(400, 'invalid_grant', 'The authorization code was issued to a different client.');
    }
    // P1-2: validate the RFC 8707 resource indicator on the token request.
    const resource = form.resource;
    const resourceError = validateResourceIndicator(resource, this.mcpResourceUrl, record.resource);
    if (resourceError) return resourceError;
    const redirectUri = form.redirect_uri;
    if (!redirectUri || redirectUri !== record.redirectUri) {
      return errorJson(400, 'invalid_grant', 'redirect_uri does not match the authorization request.');
    }
    if (!verifyPkceS256(form.code_verifier, record.codeChallenge)) {
      return errorJson(400, 'invalid_grant', 'PKCE verification failed.');
    }

    record.used = true;
    const now = this.clock();
    const accessToken = base64url(randomBytes(32));
    const refreshToken = base64url(randomBytes(32));
    this.accessTokens.set(sha256Hex(accessToken), {
      accountAlias: record.accountAlias,
      clientId: record.clientId,
      scopes: [record.scope],
      resource: record.resource || resource,
      expiresAt: now + this.accessTokenTtlSeconds * 1000,
    });
    this.refreshTokens.set(sha256Hex(refreshToken), {
      accountAlias: record.accountAlias,
      clientId: record.clientId,
      scopes: [record.scope],
      resource: record.resource || resource,
      expiresAt: now + REFRESH_TOKEN_TTL_SECONDS * 1000,
      revoked: false,
    });
    // NOTE: the used code stays in the map (marked used) so a REPLAY is still
    // recognisable and triggers token revocation (RFC 6749 4.1.2); the sweep
    // removes consumed codes after that window.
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

  private tokenRefresh(form: Record<string, string>, credentials: ClientCredentials): OAuthRouteResponse {
    const client = credentials.clientId ? this.clients.get(credentials.clientId) : undefined;
    const auth = this.authenticateClient(credentials, client);
    if (auth !== 'ok') return this.clientAuthError(auth);

    const presented = form.refresh_token;
    const presentedHash = presented ? sha256Hex(presented) : undefined;
    const record = presentedHash ? this.refreshTokens.get(presentedHash) : undefined;
    if (!record) {
      // OAuth 2.1 refresh-token rotation: re-presenting a token that was
      // recently rotated is a replay — revoke the whole token family.
      const replayed = presentedHash ? this.rotated.get(presentedHash) : undefined;
      if (replayed && this.clock() < replayed.until) {
        this.rotated.delete(presentedHash!);
        this.revokeTokensForClient(replayed.clientId, replayed.accountAlias);
        this.logger.warn({ event: 'oauth_as', clientId: replayed.clientId }, 'Refresh token replay detected; token family revoked');
        return errorJson(400, 'invalid_grant', 'Refresh token replay detected; every token issued to this client has been revoked.');
      }
      return errorJson(400, 'invalid_grant', 'The refresh token is unknown or revoked.');
    }
    if (record.revoked || this.clock() > record.expiresAt || record.clientId !== credentials.clientId) {
      return errorJson(400, 'invalid_grant', 'The refresh token is revoked, expired or bound to another client.');
    }
    // P1-2: the refresh request must carry the same resource indicator.
    const resource = form.resource;
    const resourceError = validateResourceIndicator(resource, this.mcpResourceUrl, record.resource);
    if (resourceError) return resourceError;

    // Rotate: a fresh refresh token is issued and the presented one dies.
    const now = this.clock();
    const accessToken = base64url(randomBytes(32));
    const newRefreshToken = base64url(randomBytes(32));
    this.accessTokens.set(sha256Hex(accessToken), {
      accountAlias: record.accountAlias,
      clientId: record.clientId,
      scopes: record.scopes,
      resource: record.resource,
      expiresAt: now + this.accessTokenTtlSeconds * 1000,
    });
    this.refreshTokens.delete(presentedHash!);
    this.refreshTokens.set(sha256Hex(newRefreshToken), {
      accountAlias: record.accountAlias,
      clientId: record.clientId,
      scopes: record.scopes,
      resource: record.resource,
      expiresAt: now + REFRESH_TOKEN_TTL_SECONDS * 1000,
      revoked: false,
    });
    this.rotated.set(presentedHash!, {
      clientId: record.clientId,
      accountAlias: record.accountAlias,
      until: now + ROTATION_REPLAY_WINDOW_MS,
    });
    this.logger.info({ event: 'oauth_as', clientId: record.clientId, accountAlias: record.accountAlias, rotated: true }, 'Access token refreshed (refresh token rotated)');
    this.schedulePersist();
    return {
      status: 200,
      json: {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: this.accessTokenTtlSeconds,
        refresh_token: newRefreshToken,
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
      const tokenHash = sha256Hex(token);
      const access = this.accessTokens.get(tokenHash);
      const refresh = this.refreshTokens.get(tokenHash);
      const revokedAliases = new Set<string>();
      if (access && access.clientId === credentials.clientId) {
        this.accessTokens.delete(tokenHash);
        revokedAliases.add(access.accountAlias);
      }
      if (refresh && refresh.clientId === credentials.clientId) {
        refresh.revoked = true;
        revokedAliases.add(refresh.accountAlias);
        // M-13: revoking a refresh token also revokes the access tokens minted
        // alongside it (RFC 7009 §2.1 SHOULD).
        for (const [hash, record] of this.accessTokens) {
          if (record.clientId === refresh.clientId && record.accountAlias === refresh.accountAlias) {
            this.accessTokens.delete(hash);
          }
        }
        // S-11: revoke the upstream Google grant too.
        void this.googleRelay.revokeUpstream?.(refresh.accountAlias).catch((err) => {
          this.logger.warn({ err, event: 'oauth_as' }, 'Upstream Google revocation failed');
        });
      }
      if (revokedAliases.size > 0) {
        this.schedulePersist();
        // Workspace 2027 hooks: revoked sessions must not keep cached Google data.
        for (const alias of revokedAliases) this.onTokensRevoked?.(alias);
      }
    }
    return { status: 200, json: {}, headers: { 'cache-control': 'no-store' } };
  }

  // ------------------------------------------------- resource-server bridge

  /** Validate a bearer token issued by this authorization server. */
  authenticate(bearerToken: string | undefined): { accountAlias: string; scopes: string[]; clientId: string; resource?: string } | undefined {
    if (!bearerToken) return undefined;
    const found = this.accessTokens.get(sha256Hex(bearerToken));
    if (!found) return undefined;
    if (this.clock() > found.expiresAt) {
      this.accessTokens.delete(sha256Hex(bearerToken));
      return undefined;
    }
    // P1-2 / C-05: audience validation — a token issued for another resource
    // is not accepted here.
    if (this.mcpResourceUrl && found.resource !== this.mcpResourceUrl) {
      return undefined;
    }
    return { accountAlias: found.accountAlias, scopes: found.scopes, clientId: found.clientId, ...(found.resource ? { resource: found.resource } : {}) };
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
    for (const [hash, record] of this.accessTokens) {
      if (record.clientId === clientId && record.accountAlias === accountAlias) this.accessTokens.delete(hash);
    }
    for (const record of this.refreshTokens.values()) {
      if (record.clientId === clientId && record.accountAlias === accountAlias) record.revoked = true;
    }
    this.schedulePersist();
    // Authorization-code replay (RFC 6749 4.1.2) must purge cached Google
    // data for the affected alias too — same as an explicit revocation.
    this.onTokensRevoked?.(accountAlias);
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
