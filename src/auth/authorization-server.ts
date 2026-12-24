import { createHash, createPublicKey, createVerify, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AppLogger } from '../logging/logger.js';
import { assertValidAccountId } from './encrypted-token-store.js';
import type { OAuthStateSnapshot, OAuthStateStore } from './oauth-state-store.js';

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
/** Pending browser authorizations older than this are swept. */
const PENDING_TTL_MS = 5 * 60_000;
/** Window during which a rotated refresh token's reuse is treated as replay (family revocation). */
const ROTATION_REPLAY_WINDOW_MS = 10 * 60_000;
const SWEEP_INTERVAL_MS = 60_000;
/** Hard caps so the in-memory maps stay bounded (oldest entries evicted beyond the cap). */
const MAX_CLIENTS = 10_000;
const MAX_CODES = 10_000;
const MAX_ACCESS_TOKENS = 50_000;
const MAX_REFRESH_TOKENS = 50_000;
const MAX_PENDING = 1_000;
const MAX_ROTATED = 10_000;
/** RES-001: upper bound a client DELETE waits on the async Google token-store
 * purge before returning 204 — linearisation is best-effort, never unbounded. */
const ALIAS_PURGE_TIMEOUT_MS = 5_000;

export interface RegisteredClient {
  clientId: string;
  clientName?: string;
  redirectUris: string[];
  grantTypes: string[];
  tokenEndpointAuthMethod: 'none' | 'client_secret_post' | 'client_secret_basic';
  clientSecret?: string;
  clientSecretHash?: Buffer;
  /** Raw registration access token — in memory ONLY (returned exactly once in the RFC 7591 201 response); empty after a state restore. */
  registrationAccessToken: string;
  /** SHA-256 digest of the registration access token — the only form persisted (LOW-007). */
  registrationAccessTokenHash: string;
  createdAt: number;
  /** How the client was onboarded: RFC 7591 DCR (legacy) or a 2026-07-28 CIMD metadata document. */
  origin?: 'dcr' | 'cimd';
  /** CIMD clients created from a signed software statement may only be updated by another signed statement. */
  softwareStatementBound?: boolean;
}

interface PendingAuthorization {
  clientId: string;
  redirectUri: string;
  originalState: string;
  codeChallenge: string;
  scope: string;
  resource: string;
  accountAlias: string;
  googleCodeVerifier: string;
  createdAt: number;
}

interface AuthorizationCodeRecord {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  resource: string;
  accountAlias: string;
  expiresAt: number;
  used: boolean;
}

export interface LocalAccessToken {
  accountAlias: string;
  clientId: string;
  scopes: string[];
  /** RFC 8707 resource audience (P1-2). */
  resource?: string;
  expiresAt: number;
}

interface RefreshTokenRecord {
  accountAlias: string;
  clientId: string;
  scopes: string[];
  resource?: string;
  expiresAt: number;
  revoked: boolean;
}

/** Recently rotated refresh-token hashes, kept briefly to detect replay (family revocation). */
interface RotatedTokenEntry {
  clientId: string;
  accountAlias: string;
  until: number;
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
  /**
   * Optional: delete the stored Google tokens for an account alias — wired by
   * the HTTP transport to OAuthManager.deleteAccount and invoked on OAuth
   * client deletion, so a re-registered client_id can never inherit the
   * deleted client's stored Google refresh tokens (T-003).
   */
  deleteAccount?(accountId: string): Promise<void>;
  /**
   * S-11: revoke the upstream Google grant for an account alias (POST to
   * https://oauth2.googleapis.com/revoke). Called on token revocation and on
   * OAuth client deletion.
   */
  revokeUpstream?(accountId: string): Promise<boolean | void>;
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
  /**
   * P1-2 / C-05: canonical MCP resource URI (RFC 8707). When set, authorize
   * and token requests must carry a matching `resource` parameter and issued
   * tokens are audience-bound to it.
   */
  mcpResourceUrl?: string;
  /**
   * P1-1 / S-05: operator-configured redirect host allowlist. When non-empty,
   * every registered redirect URI must use one of these hosts.
   */
  allowedRedirectHosts?: readonly string[];
  /**
   * S-05: require a signed software statement (verified against the trusted
   * publisher JWKS) for CIMD onboarding and reject unsigned dynamic
   * registration.
   */
  requireSignedStatements?: boolean;
  /** P1-1: fetch implementation for CIMD metadata documents (test seam). */
  cimdFetch?: typeof fetch;
  /** Fired after a successful token revocation / client deletion — wired by the HTTP transport to purge cached account data. */
  onTokensRevoked?: (accountAlias: string) => void;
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
    if (uri.username || uri.password || uri.hash) return false;
    if (uri.protocol === 'https:') return true;
    return isLoopbackUri(uri);
  } catch {
    return false;
  }
}

/**
 * Deterministic per-client Google token-store alias: a hash of the (unique)
 * client_id — NOT the human-chosen client_name, which would let two distinct
 * clients with the same name clobber each other's stored Google tokens.
 */
function aliasForClient(clientId: string): string {
  const alias = `oauth-${createHash('sha256').update(clientId, 'utf8').digest('hex').slice(0, 12)}`;
  try {
    assertValidAccountId(alias);
  } catch {
    return `oauth-client-${randomBytes(4).toString('hex')}`;
  }
  return alias;
}

/** Token map keys are SHA-256 hex digests — raw tokens never persist or sit in map keys. */
function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Verify a JWS (compact) software statement from a CIMD client metadata
 * document against a TRUSTED JWKS (server-side configuration — never the
 * client's own supplied key set). RS256 (RSA) and ES256 (EC P-256/P-384)
 * are supported; `exp`/`nbf` claims are enforced when present.
 */
function verifySoftwareStatement(
  token: string,
  jwks: unknown,
  clock: () => number = Date.now,
): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    return { ok: false, error: 'The software_statement must be a three-part JWS compact serialization.' };
  }
  const [head = '', payloadPart = '', signaturePart = ''] = parts;
  let header: { alg?: string };
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8')) as { alg?: string };
  } catch {
    return { ok: false, error: 'The software_statement header is not valid JSON.' };
  }
  if (header.alg !== 'RS256' && header.alg !== 'ES256') {
    return { ok: false, error: 'Only RS256 and ES256 software statements are supported.' };
  }
  const keys = Array.isArray((jwks as { keys?: unknown[] } | null)?.keys) ? ((jwks as { keys: unknown[] }).keys) : [];
  if (keys.length === 0) {
    return { ok: false, error: 'A jwks (with keys) must accompany a signed software statement.' };
  }
  const wantedKty = header.alg === 'RS256' ? 'RSA' : 'EC';
  const candidates = keys.filter((k) => (k as { kty?: string } | null)?.kty === wantedKty);
  if (candidates.length === 0) {
    return { ok: false, error: `The jwks contains no ${wantedKty} key for the ${header.alg} statement.` };
  }

  const data = Buffer.from(`${head}.${payloadPart}`);
  const signature = Buffer.from(signaturePart, 'base64url');
  let verified = false;
  for (const candidate of candidates) {
    try {
      const publicKey = createPublicKey({ key: candidate as never, format: 'jwk' });
      if (header.alg === 'RS256') {
        const verifier = createVerify('RSA-SHA256');
        verifier.update(data);
        verified = verifier.verify(publicKey, signature) || verified;
      } else {
        const verifier = createVerify('SHA256');
        verifier.update(data);
        verified = verifier.verify({ key: publicKey, dsaEncoding: 'ieee-p1363' }, signature) || verified;
      }
    } catch {
      // try the next candidate key
    }
  }
  if (!verified) {
    return { ok: false, error: 'The software statement signature could not be verified against the supplied jwks.' };
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'The software statement payload is not valid JSON.' };
  }
  const nowSec = Math.floor(clock() / 1000);
  if (typeof payload.exp === 'number' && payload.exp < nowSec) {
    return { ok: false, error: 'The software statement has expired (exp).' };
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) {
    return { ok: false, error: 'The software statement is not yet valid (nbf).' };
  }
  return { ok: true, payload };
}

/** True when a persisted map key is already a SHA-256 hex digest (v0.7.0+ snapshots). Legacy v0.6.x snapshots carry raw token keys and are re-hashed on load. */
function isSha256Hex(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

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
  private readonly cimdFetch: typeof fetch;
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
    this.cimdFetch = options.cimdFetch ?? ((input, init) => globalThis.fetch(input, init));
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
    return {
      issuer: this.baseUrl,
      authorization_endpoint: `${this.baseUrl}/oauth/authorize`,
      token_endpoint: `${this.baseUrl}/oauth/token`,
      // 2026-07-28 CIMD: metadata-document client onboarding (the preferred path).
      client_metadata_endpoint: `${this.baseUrl}/oauth/client-metadata`,
      client_id_metadata_document_supported: true,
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
    if (clientId.length > 2048) return false;
    try {
      const uri = new URL(clientId);
      return (
        uri.protocol === 'https:' &&
        !uri.username &&
        !uri.password &&
        !uri.hash &&
        uri.pathname.length > 1
      );
    } catch {
      return false;
    }
  }

  /**
   * P1-1: fetch and validate a Client ID Metadata Document at the client_id
   * URL. Timeout 5 s, 64 kB cap, cached with a short TTL (or Cache-Control
   * max-age capped at 5 min).
   */
  private async fetchCimdDocument(clientId: string): Promise<{ doc: Record<string, unknown> } | { error: string }> {
    const cached = this.cimdCache.get(clientId);
    if (cached && cached.expiresAt > this.clock()) {
      return { doc: cached.doc };
    }
    let text: string;
    let maxAgeSeconds = 300;
    try {
      const res = await this.cimdFetch(clientId, {
        method: 'GET',
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) return { error: `The client metadata document at ${clientId} returned HTTP ${res.status}.` };
      const declaredLength = Number(res.headers?.get?.('content-length') ?? '0');
      if (Number.isFinite(declaredLength) && declaredLength > 64 * 1024) {
        return { error: 'The client metadata document exceeds the 64 kB size cap.' };
      }
      text = await res.text();
      if (Buffer.byteLength(text, 'utf8') > 64 * 1024) {
        return { error: 'The client metadata document exceeds the 64 kB size cap.' };
      }
      const cacheControl = res.headers?.get?.('cache-control') ?? '';
      const maxAge = /max-age=(\d+)/i.exec(cacheControl);
      if (maxAge) maxAgeSeconds = Math.min(300, Math.max(0, Number(maxAge[1])));
    } catch (err) {
      return { error: `The client metadata document at ${clientId} could not be fetched: ${err instanceof Error ? err.message : String(err)}` };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { error: 'The client metadata document is not valid JSON.' };
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: 'The client metadata document must be a JSON object.' };
    }
    const doc = parsed as Record<string, unknown>;
    if (doc.client_id !== clientId) {
      return { error: 'The client metadata document client_id does not match the client_id URL exactly.' };
    }
    if (typeof doc.client_name !== 'string' || doc.client_name.length === 0) {
      return { error: 'The client metadata document must contain client_name.' };
    }
    if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0) {
      return { error: 'The client metadata document must contain redirect_uris.' };
    }
    this.cimdCache.set(clientId, { doc, expiresAt: this.clock() + maxAgeSeconds * 1000 });
    return { doc };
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
    const doc = fetched.doc;
    const softwareStatement = typeof doc.software_statement === 'string' ? doc.software_statement : undefined;
    if (this.requireSignedStatements) {
      if (!softwareStatement || !this.softwareStatementJwks) return undefined;
      const verified = verifySoftwareStatement(softwareStatement, this.softwareStatementJwks, () => this.clock());
      if (!verified.ok) return undefined;
    }
    const redirectUrisRaw = doc.redirect_uris;
    if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 8) return undefined;
    const redirectUris: string[] = [];
    for (const raw of redirectUrisRaw) {
      if (typeof raw !== 'string' || !this.isAllowedRedirect(raw)) return undefined;
      redirectUris.push(raw);
    }
    if (this.clients.size >= MAX_CLIENTS) {
      this.logger.warn({ event: 'oauth_as', clientId }, 'CIMD onboarding rejected: client capacity reached');
      return undefined;
    }
    const client: RegisteredClient = {
      clientId,
      clientName: typeof doc.client_name === 'string' ? doc.client_name.slice(0, CLIENT_NAME_MAX) : undefined,
      redirectUris,
      grantTypes: ['authorization_code', 'refresh_token'],
      tokenEndpointAuthMethod: 'none',
      registrationAccessToken: '',
      registrationAccessTokenHash: sha256Hex(base64url(randomBytes(32))),
      createdAt: this.clock(),
      origin: 'cimd',
      softwareStatementBound: Boolean(softwareStatement),
    };
    this.clients.set(clientId, client);
    this.logger.info({ event: 'oauth_as', clientId, cimd: true, signed: Boolean(softwareStatement) }, 'OAuth client onboarded from CIMD document at authorize');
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
    if (typeof rawUrlClientId === 'string' && this.isCimdUrl(rawUrlClientId)) {
      const fetched = await this.fetchCimdDocument(rawUrlClientId);
      if ('error' in fetched) {
        return errorJson(400, 'invalid_client_metadata', fetched.error);
      }
      doc = { ...fetched.doc, ...(typeof doc.software_statement === 'string' ? { software_statement: doc.software_statement } : {}) };
    }

    // Optional signed software statement — verified against the SERVER's
    // trusted publisher JWKS (never the client-supplied jwks document, which
    // would let any caller forge a statement with their own key pair). Its
    // verified claims override the outer document.
    const softwareStatement = typeof doc.software_statement === 'string' ? doc.software_statement : undefined;
    let statementPayload: Record<string, unknown> | undefined;
    if (softwareStatement) {
      if (!this.softwareStatementJwks) {
        return errorJson(
          400,
          'invalid_software_statement',
          'Signed software statements are not accepted: no trusted software-publisher JWKS is configured on this server. Onboard with an unsigned metadata document instead (PKCE still protects the flow).',
        );
      }
      const verified = verifySoftwareStatement(softwareStatement, this.softwareStatementJwks, () => this.clock());
      if (!verified.ok) {
        return errorJson(400, 'invalid_software_statement', verified.error ?? 'The software statement could not be verified.');
      }
      statementPayload = verified.payload;
      if (statementPayload.redirect_uris) doc.redirect_uris = statementPayload.redirect_uris;
      if (statementPayload.client_name) doc.client_name = statementPayload.client_name;
      if (statementPayload.grant_types) doc.grant_types = statementPayload.grant_types;
    }
    if (this.requireSignedStatements && !softwareStatement) {
      return errorJson(
        400,
        'invalid_software_statement',
        'This authorization server requires a signed software_statement for client onboarding (MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS=true).',
      );
    }

    const clientIdRaw = doc.client_id;
    if (typeof clientIdRaw !== 'string' || !/^[A-Za-z0-9._-]{8,100}$/.test(clientIdRaw)) {
      return errorJson(400, 'invalid_client_metadata', 'client_id must be 8-100 characters of [A-Za-z0-9._-].');
    }
    // RES-001: linearise against a concurrent/in-flight DELETE of the same
    // client_id — a CIMD re-registration must not observe the deleted
    // client's Google token-store alias while its purge is still running.
    await this.awaitAliasPurge(aliasForClient(clientIdRaw));
    // A verified software statement must agree with the client_id it binds.
    if (statementPayload && typeof statementPayload.client_id === 'string' && statementPayload.client_id !== clientIdRaw) {
      return errorJson(400, 'invalid_client_metadata', 'The software_statement client_id does not match the outer client_id.');
    }

    const authMethodRaw = doc.token_endpoint_auth_method ?? 'none';
    if (authMethodRaw !== 'none') {
      return errorJson(
        400,
        'invalid_client_metadata',
        'CIMD onboarding supports token_endpoint_auth_method "none" (PKCE public clients); confidential clients should use dynamic registration.',
      );
    }

    const redirectUrisRaw = doc.redirect_uris;
    if (!Array.isArray(redirectUrisRaw) || redirectUrisRaw.length === 0 || redirectUrisRaw.length > 8) {
      return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be a non-empty array (max 8 entries).');
    }
    const redirectUris: string[] = [];
    for (const raw of redirectUrisRaw) {
      if (typeof raw !== 'string' || !this.isAllowedRedirect(raw)) {
        return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be https or loopback http URLs (and match any configured host allowlist).');
      }
      redirectUris.push(raw);
    }

    const grantTypesRaw = doc.grant_types ?? ['authorization_code', 'refresh_token'];
    if (
      !Array.isArray(grantTypesRaw) ||
      grantTypesRaw.length === 0 ||
      grantTypesRaw.some((g) => g !== 'authorization_code' && g !== 'refresh_token')
    ) {
      return errorJson(400, 'invalid_client_metadata', 'Only the authorization_code and refresh_token grant types are supported.');
    }

    const clientNameRaw = doc.client_name;
    const clientName =
      clientNameRaw === undefined ? undefined : typeof clientNameRaw === 'string' ? clientNameRaw.slice(0, CLIENT_NAME_MAX) : null;
    if (clientName === null) {
      return errorJson(400, 'invalid_client_metadata', 'client_name must be a string.');
    }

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
      clientName,
      redirectUris,
      grantTypes: [...new Set(grantTypesRaw as string[])],
      tokenEndpointAuthMethod: 'none',
      registrationAccessToken,
      registrationAccessTokenHash: sha256Hex(registrationAccessToken),
      createdAt: existing?.createdAt ?? this.clock(),
      origin: 'cimd',
      softwareStatementBound: Boolean(softwareStatement),
    };
    this.clients.set(client.clientId, client);
    this.logger.info(
      { event: 'oauth_as', clientId: client.clientId, cimd: true, signed: Boolean(softwareStatement) },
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
      ...(softwareStatement ? { software_statement_verified: true } : {}),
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
      if (typeof raw !== 'string' || !this.isAllowedRedirect(raw)) {
        return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be https or loopback http URLs (and match any configured host allowlist).');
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
      const purged = this.trackAliasPurge(alias, clientId);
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
      if (typeof raw !== 'string' || !this.isAllowedRedirect(raw)) {
        return errorJson(400, 'invalid_redirect_uri', 'redirect_uris must be https or loopback http URLs (and match any configured host allowlist).');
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
    if (this.mcpResourceUrl) {
      if (!resource) {
        return errorJson(400, 'invalid_target', 'The resource parameter is required (RFC 8707).');
      }
      if (resource !== this.mcpResourceUrl || (record.resource && resource !== record.resource)) {
        return errorJson(400, 'invalid_target', 'The resource parameter does not match the authorization request.');
      }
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
    if (this.mcpResourceUrl) {
      if (!resource) {
        return errorJson(400, 'invalid_target', 'The resource parameter is required (RFC 8707).');
      }
      if (resource !== this.mcpResourceUrl || (record.resource && resource !== record.resource)) {
        return errorJson(400, 'invalid_target', 'The resource parameter does not match the original token.');
      }
    }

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
