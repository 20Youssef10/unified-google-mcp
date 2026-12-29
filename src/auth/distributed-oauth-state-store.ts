import type { AppLogger } from '../logging/logger.js';
import {
  assertOAuthStateSnapshot,
  decodeOAuthStateSnapshot,
  encodeOAuthStateSnapshot,
  type OAuthStateSnapshot,
  type OAuthStateStore,
} from './oauth-state-store.js';

/**
 * Reference distributed OAuthStateStore adapters (deferred roadmap item).
 * Both encrypt snapshots client-side with the same AES-256-GCM envelope used by
 * FileOAuthStateStore, so shared backends never see plaintext client/token
 * state. They are dependency-free: Redis via an injected client or Upstash REST,
 * Firestore via the REST API + an injected access-token provider.
 *
 * Note: OAuthAuthorizationServer keeps live clients/tokens in process memory;
 * these stores provide durable/shared persistence. Active-active replicas
 * should use sticky sessions or coordinate state externally.
 */

export interface RedisStringClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<unknown>;
}

export interface RedisOAuthStateStoreOptions {
  client: RedisStringClient;
  masterKey: string;
  key?: string;
  logger?: AppLogger;
}

export class RedisOAuthStateStore implements OAuthStateStore {
  private readonly client: RedisStringClient;
  private readonly masterKey: string;
  private readonly key: string;
  private readonly logger?: AppLogger;

  constructor(options: RedisOAuthStateStoreOptions) {
    if (!options.masterKey || options.masterKey.length < 16) {
      throw new Error('A GOOGLE_MCP_MASTER_KEY of at least 16 characters is required for Redis OAuth state persistence.');
    }
    this.client = options.client;
    this.masterKey = options.masterKey;
    this.key = options.key ?? 'unified-google-mcp:oauth-as-state';
    this.logger = options.logger;
  }

  async load(): Promise<OAuthStateSnapshot | undefined> {
    const raw = await this.client.get(this.key);
    if (raw === null || raw === undefined || raw === '') return undefined;
    const snapshot = await decodeOAuthStateSnapshot(this.masterKey, raw);
    this.logger?.debug({ event: 'oauth_state', backend: 'redis', key: this.key }, 'OAuth AS state snapshot loaded');
    return snapshot;
  }

  async save(snapshot: OAuthStateSnapshot): Promise<void> {
    assertOAuthStateSnapshot(snapshot);
    const raw = await encodeOAuthStateSnapshot(this.masterKey, snapshot);
    await this.client.set(this.key, raw);
    this.logger?.debug({ event: 'oauth_state', backend: 'redis', key: this.key }, 'OAuth AS state snapshot persisted');
  }
}

export interface UpstashRestClientOptions {
  restUrl: string;
  token: string;
  fetchFn?: typeof fetch;
}

/** Minimal Upstash Redis REST client (GET/SET) — no Redis driver dependency. */
export class UpstashRestClient implements RedisStringClient {
  private readonly endpoint: string;
  private readonly token: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: UpstashRestClientOptions) {
    const url = new URL(options.restUrl);
    if (url.protocol !== 'https:') {
      throw new Error('UPSTASH_REDIS_REST_URL must use https://.');
    }
    if (!options.token) throw new Error('UPSTASH_REDIS_REST_TOKEN is required.');
    this.endpoint = url.toString().replace(/\/+$/, '');
    this.token = options.token;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  private async command(args: string[]): Promise<unknown> {
    const res = await this.fetchFn(this.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Upstash Redis REST HTTP ${res.status}.`);
    }
    const payload = (await res.json()) as { result?: unknown; error?: string };
    if (payload.error) throw new Error(`Upstash Redis error: ${payload.error}`);
    return payload.result;
  }

  async get(key: string): Promise<string | null> {
    const result = await this.command(['GET', key]);
    return typeof result === 'string' ? result : null;
  }

  async set(key: string, value: string): Promise<unknown> {
    return this.command(['SET', key, value]);
  }
}

export interface UpstashOAuthStateStoreOptions {
  restUrl: string;
  token: string;
  masterKey: string;
  key?: string;
  logger?: AppLogger;
  fetchFn?: typeof fetch;
}

export class UpstashOAuthStateStore extends RedisOAuthStateStore {
  constructor(options: UpstashOAuthStateStoreOptions) {
    super({
      client: new UpstashRestClient({ restUrl: options.restUrl, token: options.token, ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}) }),
      masterKey: options.masterKey,
      ...(options.key ? { key: options.key } : {}),
      ...(options.logger ? { logger: options.logger } : {}),
    });
  }
}

export interface FirestoreOAuthStateStoreOptions {
  projectId: string;
  databaseId?: string;
  collection?: string;
  documentId?: string;
  masterKey: string;
  getAccessToken: () => Promise<string>;
  fetchFn?: typeof fetch;
  logger?: AppLogger;
}

/** Firestore REST OAuth state adapter (encrypted snapshot in a single document). */
export class FirestoreOAuthStateStore implements OAuthStateStore {
  private readonly documentUrl: string;
  private readonly masterKey: string;
  private readonly getAccessToken: () => Promise<string>;
  private readonly fetchFn: typeof fetch;
  private readonly logger?: AppLogger;

  constructor(options: FirestoreOAuthStateStoreOptions) {
    if (!/^[a-z][a-z0-9-]{4,62}$/.test(options.projectId)) {
      throw new Error('Firestore OAuth state projectId must be a valid Google Cloud project ID.');
    }
    const database = options.databaseId ?? '(default)';
    const collection = options.collection ?? 'unified-google-mcp';
    const documentId = options.documentId ?? 'oauth-as-state';
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(collection) || !/^[A-Za-z0-9_-]{1,100}$/.test(documentId)) {
      throw new Error('Firestore collection/document IDs may only contain letters, digits, "_" and "-".');
    }
    if (!options.masterKey || options.masterKey.length < 16) {
      throw new Error('A GOOGLE_MCP_MASTER_KEY of at least 16 characters is required for Firestore OAuth state persistence.');
    }
    this.documentUrl = `https://firestore.googleapis.com/v1/projects/${options.projectId}/databases/${encodeURIComponent(database)}/documents/${collection}/${documentId}`;
    this.masterKey = options.masterKey;
    this.getAccessToken = options.getAccessToken;
    this.fetchFn = options.fetchFn ?? fetch;
    this.logger = options.logger;
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const token = await this.getAccessToken();
    if (!token) throw new Error('Firestore OAuth state access token is empty.');
    return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  }

  async load(): Promise<OAuthStateSnapshot | undefined> {
    const res = await this.fetchFn(this.documentUrl, {
      method: 'GET',
      redirect: 'error',
      headers: await this.authHeaders(),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`Firestore OAuth state load HTTP ${res.status}.`);
    const body = (await res.json()) as { fields?: { payload?: { stringValue?: string } } };
    const raw = body.fields?.payload?.stringValue;
    if (typeof raw !== 'string' || raw.length === 0) return undefined;
    const snapshot = await decodeOAuthStateSnapshot(this.masterKey, raw);
    this.logger?.debug({ event: 'oauth_state', backend: 'firestore' }, 'OAuth AS state snapshot loaded');
    return snapshot;
  }

  async save(snapshot: OAuthStateSnapshot): Promise<void> {
    assertOAuthStateSnapshot(snapshot);
    const raw = await encodeOAuthStateSnapshot(this.masterKey, snapshot);
    const res = await this.fetchFn(`${this.documentUrl}?updateMask.fieldPaths=payload`, {
      method: 'PATCH',
      redirect: 'error',
      headers: await this.authHeaders(),
      body: JSON.stringify({ fields: { payload: { stringValue: raw } } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Firestore OAuth state save HTTP ${res.status}.`);
    this.logger?.debug({ event: 'oauth_state', backend: 'firestore' }, 'OAuth AS state snapshot persisted');
  }
}
