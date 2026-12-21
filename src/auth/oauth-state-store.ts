import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { chmod, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { AppLogger } from '../logging/logger.js';

/**
 * Pluggable persistence for the OAuth 2.1 authorization-server state
 * (registered clients, pending codes, issued local tokens). The default is
 * still in-memory; deployments point MCP_HTTP_OAUTH_STATE_PATH at a
 * FileOAuthStateStore to survive restarts and to share state across
 * replicas behind a common volume. Credentials/tokens are encrypted at rest
 * with AES-256-GCM under GOOGLE_MCP_MASTER_KEY (same conventions as the
 * encrypted Google token store).
 */

export interface OAuthStateSnapshot {
  v: 1;
  savedAt: number;
  clients: Array<Record<string, unknown>>;
  codes: Array<[string, Record<string, unknown>]>;
  accessTokens: Array<[string, Record<string, unknown>]>;
  refreshTokens: Array<[string, Record<string, unknown>]>;
}

/** Persistence backend contract (implement Redis/Firestore/Secret-Manager-backed variants on top of this). */
export interface OAuthStateStore {
  load(): Promise<OAuthStateSnapshot | undefined>;
  save(snapshot: OAuthStateSnapshot): Promise<void>;
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const AAD = Buffer.from('google-ecosystem-mcp-oauth-as-state-v1', 'utf8');

interface EncryptedEnvelope {
  v: 1;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

function deriveKeyAsync(masterKey: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(masterKey, salt, 32, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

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

  private async encrypt(data: OAuthStateSnapshot): Promise<EncryptedEnvelope> {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = await deriveKeyAsync(this.masterKey, salt);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(AAD);
    const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return {
      v: 1,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
  }

  private async decrypt(envelope: EncryptedEnvelope): Promise<OAuthStateSnapshot> {
    const salt = Buffer.from(envelope.salt, 'base64');
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) {
      throw new Error('Corrupt OAuth AS state envelope (invalid salt/iv/tag length).');
    }
    const key = await deriveKeyAsync(this.masterKey, salt);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]).toString(
      'utf8',
    );
    return JSON.parse(plaintext) as OAuthStateSnapshot;
  }

  async load(): Promise<OAuthStateSnapshot | undefined> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const snapshot = await this.decrypt(JSON.parse(raw) as EncryptedEnvelope);
      if (snapshot.v !== 1) return undefined;
      return snapshot;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return undefined;
      this.logger?.warn(
        { err: error instanceof Error ? error.message : String(error), event: 'oauth_as' },
        'Failed to load persisted OAuth AS state; continuing with empty state',
      );
      return undefined;
    }
  }

  async save(snapshot: OAuthStateSnapshot): Promise<void> {
    await this.withLock(async () => {
      const dir = dirname(this.filePath);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await chmod(dir, 0o700).catch(() => undefined);
      const envelope = await this.encrypt(snapshot);
      const tmpPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
      try {
        await writeFile(tmpPath, JSON.stringify(envelope), { encoding: 'utf8', mode: 0o600 });
        const fh = await open(tmpPath, 'r');
        try {
          await fh.sync();
        } finally {
          await fh.close();
        }
        await rename(tmpPath, this.filePath);
        await chmod(this.filePath, 0o600);
      } catch (err) {
        await unlink(tmpPath).catch(() => undefined);
        throw err;
      }
    }).catch((err) => {
      this.logger?.warn(
        { err: err instanceof Error ? err.message : String(err), event: 'oauth_as' },
        'Failed to persist OAuth AS state',
      );
    });
  }
}

/** No-op store: keeps the historical in-memory-only behaviour. */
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

/** Utility used by the CIMD software-statement verifier. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
