import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { chmod, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const ACCOUNT_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const AAD = Buffer.from('google-ecosystem-mcp-token-store-v1', 'utf8');
export function assertValidAccountId(accountId) {
    if (!ACCOUNT_ID_REGEX.test(accountId) || RESERVED_KEYS.has(accountId)) {
        throw new Error(`Invalid accountId "${accountId}". Use 1-64 chars: [a-zA-Z0-9._-].`);
    }
}
function deriveKeyAsync(masterKey, salt) {
    return new Promise((resolve, reject) => {
        scrypt(masterKey, salt, 32, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }, (err, derivedKey) => {
            if (err)
                reject(err);
            else
                resolve(derivedKey);
        });
    });
}
/**
 * Local file-backed TokenStore encrypted at rest with AES-256-GCM + AAD.
 * Uses pinned async scrypt parameters, accountId allowlist validation,
 * prototype-free maps, in-process lock, atomic temp files with fsync, and 0600/0700 perms.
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
    async encrypt(data) {
        const salt = randomBytes(16);
        const iv = randomBytes(12);
        const key = await deriveKeyAsync(this.masterKey, salt);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(AAD);
        const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        const tag = cipher.getAuthTag();
        return {
            v: 1,
            salt: salt.toString('base64'),
            iv: iv.toString('base64'),
            tag: tag.toString('base64'),
            ciphertext: ciphertext.toString('base64'),
        };
    }
    async decrypt(envelope) {
        if (!envelope || envelope.v !== 1) {
            throw new Error(`Unsupported token store envelope version: ${String(envelope?.v)}`);
        }
        const salt = Buffer.from(envelope.salt, 'base64');
        const iv = Buffer.from(envelope.iv, 'base64');
        const tag = Buffer.from(envelope.tag, 'base64');
        const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
        if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) {
            throw new Error('Corrupt encrypted token envelope (invalid salt/iv/tag length).');
        }
        const key = await deriveKeyAsync(this.masterKey, salt);
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(AAD);
        decipher.setAuthTag(tag);
        const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
        const parsed = JSON.parse(plaintext);
        const safeMap = Object.create(null);
        for (const [k, v] of Object.entries(parsed)) {
            if (ACCOUNT_ID_REGEX.test(k) && !RESERVED_KEYS.has(k)) {
                safeMap[k] = v;
            }
        }
        return safeMap;
    }
    async readAll() {
        try {
            const raw = await readFile(this.filePath, 'utf8');
            const envelope = JSON.parse(raw);
            return await this.decrypt(envelope);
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
        const dir = dirname(this.filePath);
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await chmod(dir, 0o700).catch(() => undefined);
        const envelope = await this.encrypt(data);
        const tmpPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
        try {
            await writeFile(tmpPath, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });
            const fh = await open(tmpPath, 'r');
            try {
                await fh.sync();
            }
            finally {
                await fh.close();
            }
            await rename(tmpPath, this.filePath);
            await chmod(this.filePath, 0o600);
        }
        catch (err) {
            await unlink(tmpPath).catch(() => undefined);
            throw err;
        }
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