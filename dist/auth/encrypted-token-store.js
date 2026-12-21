import { readFile } from 'node:fs/promises';
import { atomicWritePrivateFile, decryptEnvelopeToJson, encryptJsonToEnvelope } from './crypto-envelope.js';
const ACCOUNT_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const AAD = Buffer.from('google-ecosystem-mcp-token-store-v1', 'utf8');
export function assertValidAccountId(accountId) {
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
export class EncryptedFileTokenStore {
    filePath;
    masterKey;
    lockChain = Promise.resolve();
    constructor(filePath, masterKey) {
        if (!masterKey || masterKey.length < 16) {
            throw new Error('GOOGLE_MCP_MASTER_KEY must be at least 16 characters long.');
        }
        this.filePath = filePath;
        this.masterKey = masterKey;
    }
    withLock(fn) {
        const next = this.lockChain.then(fn, fn);
        this.lockChain = next.then(() => undefined, () => undefined);
        return next;
    }
    async readAll() {
        try {
            const raw = await readFile(this.filePath, 'utf8');
            const envelope = JSON.parse(raw);
            const parsed = await decryptEnvelopeToJson(this.masterKey, AAD, envelope);
            const safeMap = Object.create(null);
            for (const [k, v] of Object.entries(parsed)) {
                if (ACCOUNT_ID_REGEX.test(k) && !RESERVED_KEYS.has(k)) {
                    safeMap[k] = v;
                }
            }
            return safeMap;
        }
        catch (error) {
            const code = error.code;
            if (code === 'ENOENT') {
                return Object.create(null);
            }
            throw error;
        }
    }
    async writeAll(data) {
        const envelope = await encryptJsonToEnvelope(this.masterKey, AAD, data);
        await atomicWritePrivateFile(this.filePath, JSON.stringify(envelope, null, 2));
    }
    async get(accountId) {
        assertValidAccountId(accountId);
        return this.withLock(async () => {
            const all = await this.readAll();
            return all[accountId];
        });
    }
    async set(accountId, bundle) {
        assertValidAccountId(accountId);
        await this.withLock(async () => {
            const all = await this.readAll();
            all[accountId] = bundle;
            await this.writeAll(all);
        });
    }
    async delete(accountId) {
        assertValidAccountId(accountId);
        await this.withLock(async () => {
            const all = await this.readAll();
            delete all[accountId];
            await this.writeAll(all);
        });
    }
    async listAccounts() {
        return this.withLock(async () => {
            const all = await this.readAll();
            return Object.keys(all).sort();
        });
    }
}
//# sourceMappingURL=encrypted-token-store.js.map