import { readFile } from 'node:fs/promises';
import type { StoredTokenBundle, TokenStore } from './types.js';
import { atomicWritePrivateFile, decryptEnvelopeToJson, encryptJsonToEnvelope, type EncryptedEnvelope } from './crypto-envelope.js';
import { withAdvisoryFileLock } from './file-lock.js';

const ACCOUNT_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const AAD = Buffer.from('google-ecosystem-mcp-token-store-v1', 'utf8');

export function assertValidAccountId(accountId: string): void {
  if (!ACCOUNT_ID_REGEX.test(accountId) || RESERVED_KEYS.has(accountId)) {
    throw new Error(`Invalid accountId "${accountId}". Use 1-64 chars: [a-zA-Z0-9._-].`);
  }
}

/**
 * Local file-backed TokenStore encrypted at rest with AES-256-GCM + AAD.
 * Uses pinned async scrypt parameters, accountId allowlist validation,
 * prototype-free maps, in-process lock, atomic temp files with fsync, and 0600/0700 perms.
 * (Envelope crypto lives in crypto-envelope.ts, shared with the OAuth AS state store.)
 */
export class EncryptedFileTokenStore implements TokenStore {
  private readonly filePath: string;
  private readonly masterKey: string;
  private lockChain: Promise<void> = Promise.resolve();

  constructor(filePath: string, masterKey: string) {
    if (!masterKey || masterKey.length < 16) {
      throw new Error('GOOGLE_MCP_MASTER_KEY must be at least 16 characters long.');
    }
    this.filePath = filePath;
    this.masterKey = masterKey;
  }

  private withProcessLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lockChain.then(fn, fn);
    this.lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** Serialise an entire read-modify-write transaction in-process and cross-process (LOW-2). */
  private withExclusiveLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.withProcessLock(() => withAdvisoryFileLock(this.filePath, fn));
  }

  private async readAll(): Promise<Record<string, StoredTokenBundle>> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const envelope = JSON.parse(raw) as EncryptedEnvelope;
      const parsed = await decryptEnvelopeToJson<Record<string, StoredTokenBundle>>(this.masterKey, AAD, envelope);
      // BUG-10: fail closed on null/primitives/arrays instead of throwing a raw
      // TypeError or iterating string/array indices as account IDs.
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Corrupt encrypted token store: decrypted payload must be a JSON object map.');
      }
      const safeMap = Object.create(null) as Record<string, StoredTokenBundle>;
      for (const [k, v] of Object.entries(parsed)) {
        if (ACCOUNT_ID_REGEX.test(k) && !RESERVED_KEYS.has(k)) {
          safeMap[k] = v;
        }
      }
      return safeMap;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return Object.create(null) as Record<string, StoredTokenBundle>;
      }
      throw error;
    }
  }

  private async writeAll(data: Record<string, StoredTokenBundle>): Promise<void> {
    const envelope = await encryptJsonToEnvelope(this.masterKey, AAD, data);
    await atomicWritePrivateFile(this.filePath, JSON.stringify(envelope, null, 2));
  }

  async get(accountId: string): Promise<StoredTokenBundle | undefined> {
    assertValidAccountId(accountId);
    // Atomic rename makes lock-free reads safe and avoids lockfile churn on the hot path.
    return this.withProcessLock(async () => {
      const all = await this.readAll();
      return all[accountId];
    });
  }

  async set(accountId: string, bundle: StoredTokenBundle): Promise<void> {
    assertValidAccountId(accountId);
    await this.withExclusiveLock(async () => {
      const all = await this.readAll();
      all[accountId] = bundle;
      await this.writeAll(all);
    });
  }

  async delete(accountId: string): Promise<void> {
    assertValidAccountId(accountId);
    await this.withExclusiveLock(async () => {
      const all = await this.readAll();
      delete all[accountId];
      await this.writeAll(all);
    });
  }

  async listAccounts(): Promise<string[]> {
    return this.withProcessLock(async () => {
      const all = await this.readAll();
      return Object.keys(all).sort();
    });
  }
}
