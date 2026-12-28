import { createHash, createPublicKey, createVerify, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AppLogger } from '../logging/logger.js';
import { assertValidAccountId } from './encrypted-token-store.js';
import type { OAuthStateStore } from './oauth-state-store.js';
import type { LookupAllFn } from './as-cimd.js';

/**
 * Shared types, constants and pure validation/crypto helpers for the built-in
 * OAuth 2.1 authorization server endpoint modules (Phase 3 split).
 */
export const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
export const AUTH_CODE_TTL_SECONDS = 600;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const DEFAULT_SCOPE = 'mcp:google-ecosystem';
export const CLIENT_NAME_MAX = 100;
/** Pending browser authorizations older than this are swept. */
export const PENDING_TTL_MS = 5 * 60_000;
/** Window during which a rotated refresh token's reuse is treated as replay (family revocation). */
export const ROTATION_REPLAY_WINDOW_MS = 10 * 60_000;
export const SWEEP_INTERVAL_MS = 60_000;
/** Hard caps so the in-memory maps stay bounded (oldest entries evicted beyond the cap). */
export const MAX_CLIENTS = 10_000;
export const MAX_CODES = 10_000;
export const MAX_ACCESS_TOKENS = 50_000;
export const MAX_REFRESH_TOKENS = 50_000;
export const MAX_PENDING = 1_000;
export const MAX_ROTATED = 10_000;
/** RES-001: upper bound a client DELETE waits on the async Google token-store
 * purge before returning 204 — linearisation is best-effort, never unbounded. */
export const ALIAS_PURGE_TIMEOUT_MS = 5_000;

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

export interface PendingAuthorization {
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

export interface AuthorizationCodeRecord {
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

export interface RefreshTokenRecord {
  accountAlias: string;
  clientId: string;
  scopes: string[];
  resource?: string;
  expiresAt: number;
  revoked: boolean;
}

/** Recently rotated refresh-token hashes, kept briefly to detect replay (family revocation). */
export interface RotatedTokenEntry {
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
  /** Optional existence check used to clean up legacy pre-v1.0.4 token aliases on client deletion. */
  hasAccount?(accountId: string): Promise<boolean>;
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
  /** P1-1: fetch implementation for CIMD metadata documents (test seam; default transport is DNS-pinned https). */
  cimdFetch?: typeof fetch;
  /** Optional DNS resolver override for CIMD SSRF validation (defaults to dns.promises.lookup all addresses). */
  cimdLookup?: LookupAllFn;
  /** Fired after a successful token revocation / client deletion — wired by the HTTP transport to purge cached account data. */
  onTokensRevoked?: (accountAlias: string) => void;
}

export function base64url(input: Buffer): string {
  return input.toString('base64url');
}

export function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function htmlPage(title: string, detail: string): string {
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

export function errorJson(status: number, error: string, errorDescription: string, headers: Record<string, string> = {}): OAuthRouteResponse {
  return {
    status,
    json: { error, error_description: errorDescription },
    headers: { 'cache-control': 'no-store', ...headers },
  };
}

export function isLoopbackUri(uri: URL): boolean {
  return uri.protocol === 'http:' && LOOPBACK_HOSTS.has(uri.hostname);
}

export function isValidRedirectUri(raw: string): boolean {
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
export function aliasForClient(clientId: string): string {
  // LOW-1: 128 bits of SHA-256 (32 hex chars) — 48-bit truncation risked collisions.
  const alias = `oauth-${createHash('sha256').update(clientId, 'utf8').digest('hex').slice(0, 32)}`;
  try {
    assertValidAccountId(alias);
  } catch {
    return `oauth-client-${randomBytes(4).toString('hex')}`;
  }
  return alias;
}

/**
 * Pre-v1.0.4 48-bit alias derivation, retained ONLY for migration cleanup of
 * Google token bundles stored under the legacy 12-hex alias. Never used to mint
 * new aliases.
 */
export function legacyAliasForClient(clientId: string): string {
  return `oauth-${createHash('sha256').update(clientId, 'utf8').digest('hex').slice(0, 12)}`;
}

/** Token map keys are SHA-256 hex digests — raw tokens never persist or sit in map keys. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Verify a JWS (compact) software statement from a CIMD client metadata
 * document against a TRUSTED JWKS (server-side configuration — never the
 * client's own supplied key set). RS256 (RSA) and ES256 (EC P-256 only)
 * are supported; ES256 candidates must have `crv: "P-256"` and must match
 * `header.kid` when present. `exp`/`nbf` claims are enforced when present.
 */
export function verifySoftwareStatement(
  token: string,
  jwks: unknown,
  clock: () => number = Date.now,
): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    return { ok: false, error: 'The software_statement must be a three-part JWS compact serialization.' };
  }
  const [head = '', payloadPart = '', signaturePart = ''] = parts;
  let header: { alg?: unknown; kid?: unknown };
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8')) as { alg?: unknown; kid?: unknown };
  } catch {
    return { ok: false, error: 'The software_statement header is not valid JSON.' };
  }
  if (header.alg !== 'RS256' && header.alg !== 'ES256') {
    return { ok: false, error: 'Only RS256 and ES256 software statements are supported.' };
  }
  if (header.kid !== undefined && typeof header.kid !== 'string') {
    return { ok: false, error: 'The software_statement kid header must be a string when present.' };
  }
  const kid = typeof header.kid === 'string' && header.kid.length > 0 ? header.kid : undefined;
  const keys = Array.isArray((jwks as { keys?: unknown[] } | null)?.keys) ? ((jwks as { keys: unknown[] }).keys) : [];
  if (keys.length === 0) {
    return { ok: false, error: 'A jwks (with keys) must accompany a signed software statement.' };
  }
  const wantedKty = header.alg === 'RS256' ? 'RSA' : 'EC';
  const candidates = keys.filter((raw) => {
    const k = raw as { kty?: string; crv?: string; kid?: string; use?: string; key_ops?: string[] } | null;
    if (!k || k.kty !== wantedKty) return false;
    // ES256 is defined over P-256 only (never P-384/P-521 under ES256).
    if (header.alg === 'ES256' && k.crv !== 'P-256') return false;
    if (k.use !== undefined && k.use !== 'sig') return false;
    if (Array.isArray(k.key_ops) && !k.key_ops.includes('verify')) return false;
    if (kid !== undefined && k.kid !== kid) return false;
    return true;
  });
  if (candidates.length === 0) {
    const reason = kid !== undefined ? ` matching kid "${kid}"` : '';
    return { ok: false, error: `The jwks contains no ${wantedKty} key${reason} for the ${header.alg} statement.` };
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
        verified = verifier.verify(publicKey, signature);
      } else {
        const verifier = createVerify('SHA256');
        verifier.update(data);
        verified = verifier.verify({ key: publicKey, dsaEncoding: 'ieee-p1363' }, signature);
      }
      // Short-circuit on the first valid candidate key.
      if (verified) break;
    } catch {
      // try the next candidate key
    }
  }
  if (!verified) {
    return { ok: false, error: 'The software statement signature could not be verified against the supplied jwks.' };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, error: 'The software statement payload is not valid JSON.' };
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'The software statement payload must be a JSON object.' };
  }
  const record = payload as Record<string, unknown>;
  const nowSec = Math.floor(clock() / 1000);
  if (typeof record.exp === 'number' && record.exp < nowSec) {
    return { ok: false, error: 'The software statement has expired (exp).' };
  }
  if (typeof record.nbf === 'number' && record.nbf > nowSec + 60) {
    return { ok: false, error: 'The software statement is not yet valid (nbf).' };
  }
  return { ok: true, payload: record };
}

/** True when a persisted map key is already a SHA-256 hex digest (v0.7.0+ snapshots). Legacy v0.6.x snapshots carry raw token keys and are re-hashed on load. */
export function isSha256Hex(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

