import { readFile } from 'node:fs/promises';
import type { AppLogger } from '../logging/logger.js';
import { atomicWritePrivateFile, decryptEnvelopeToJson, encryptJsonToEnvelope, type EncryptedEnvelope } from './crypto-envelope.js';
import { withAdvisoryFileLock } from './file-lock.js';

/**
 * Persistence for the OAuth 2.1 authorization-server state (registered
 * clients, pending codes, issued local tokens). The default is still
 * in-memory; deployments point MCP_HTTP_OAUTH_STATE_PATH at a
 * FileOAuthStateStore so OAuth sessions survive restarts of a single
 * instance. Credentials/tokens are encrypted at rest with AES-256-GCM under
 * GOOGLE_MCP_MASTER_KEY (same conventions as the encrypted Google token
 * store; the envelope crypto itself lives in crypto-envelope.ts).
 *
 * IMPORTANT — single-instance only: the file lock below is strictly
 * in-process, so concurrent replicas sharing one volume would race
 * (last-writer-wins, lost updates). For multi-replica deployments implement
 * the OAuthStateStore interface on a shared backend (Redis / Firestore /
 * Secret Manager) instead.
 */

export interface OAuthStateSnapshot {
  v: 1;
  savedAt: number;
  clients: Array<Record<string, unknown>>;
  codes: Array<[string, Record<string, unknown>]>;
  accessTokens: Array<[string, Record<string, unknown>]>;
  refreshTokens: Array<[string, Record<string, unknown>]>;
  /** Non-expired rotated refresh-token hashes for replay/family-revocation detection (optional for v1 snapshot compatibility). */
  rotated?: Array<[string, Record<string, unknown>]>;
}

/** Persistence backend contract (implement Redis/Firestore/Secret-Manager-backed variants on top of this). */
export interface OAuthStateStore {
  load(): Promise<OAuthStateSnapshot | undefined>;
  save(snapshot: OAuthStateSnapshot): Promise<void>;
}

const AAD = Buffer.from('google-ecosystem-mcp-oauth-as-state-v1', 'utf8');

export class FileOAuthStateStore implements OAuthStateStore {
  private readonly filePath: string;
  private readonly masterKey: string;
  private readonly logger?: AppLogger;
  private lockChain: Promise<void> = Promise.resolve();

  constructor(filePath: string, masterKey: string, logger?: AppLogger) {
    if (!masterKey || masterKey.length < 16) {
      throw new Error('A GOOGLE_MCP_MASTER_KEY of at least 16 characters is required to persist OAuth AS state.');
    }
    this.filePath = filePath;
    this.masterKey = masterKey;
    this.logger = logger;
  }

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lockChain.then(fn, fn);
    this.lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async load(): Promise<OAuthStateSnapshot | undefined> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return undefined;
      throw error;
    }
    // Fail closed: decryption / master-key / envelope-version errors propagate
    // instead of silently starting from empty state (a wrong master key or a
    // corrupted file must be a loud, visible failure at startup).
    const snapshot = await decryptEnvelopeToJson<OAuthStateSnapshot>(this.masterKey, AAD, JSON.parse(raw) as EncryptedEnvelope);
    // M-14: fail closed on an unknown snapshot version instead of silently
    // dropping every registered client and token.
    if (snapshot.v !== 1) {
      throw new Error(`Unsupported OAuth AS state snapshot version "${String((snapshot as { v?: unknown }).v)}"; refusing to start with an unknown format.`);
    }
    // INFO-002: the injected logger is actually used — state loads/saves are
    // observable in debug-level transport logs.
    this.logger?.debug({ event: 'oauth_state', path: this.filePath }, 'OAuth AS state snapshot loaded');
    return snapshot;
  }

  /**
   * Persist a snapshot. Failures REJECT (callers — the debounced persist and
   * the shutdown flush — decide how to log/handle them); silently swallowing
   * write errors would leave restarts silently losing OAuth state.
   */
  async save(snapshot: OAuthStateSnapshot): Promise<void> {
    await this.withLock(() =>
      withAdvisoryFileLock(this.filePath, async () => {
        const envelope = await encryptJsonToEnvelope(this.masterKey, AAD, snapshot);
        await atomicWritePrivateFile(this.filePath, JSON.stringify(envelope));
        this.logger?.debug({ event: 'oauth_state', path: this.filePath }, 'OAuth AS state snapshot persisted');
      }),
    );
  }
}

/**
 * Reference / test implementation of OAuthStateStore with in-memory-only
 * state. NOT used by the server by default (production persists encrypted
 * snapshots via FileOAuthStateStore when MCP_HTTP_OAUTH_STATE_PATH is set);
 * retained as the documented minimal backend for custom integrations.
 */
/** @remarks Kept for API compatibility as the documented minimal OAuth state backend. */
export class InMemoryOAuthStateStore implements OAuthStateStore {
  private snapshot: OAuthStateSnapshot | undefined;

  load(): Promise<OAuthStateSnapshot | undefined> {
    return Promise.resolve(this.snapshot);
  }

  save(snapshot: OAuthStateSnapshot): Promise<void> {
    this.snapshot = snapshot;
    return Promise.resolve();
  }
}
