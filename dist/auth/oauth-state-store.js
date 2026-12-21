import { readFile } from 'node:fs/promises';
import { atomicWritePrivateFile, decryptEnvelopeToJson, encryptJsonToEnvelope } from './crypto-envelope.js';
const AAD = Buffer.from('google-ecosystem-mcp-oauth-as-state-v1', 'utf8');
export class FileOAuthStateStore {
    filePath;
    masterKey;
    logger;
    lockChain = Promise.resolve();
    constructor(filePath, masterKey, logger) {
        if (!masterKey || masterKey.length < 16) {
            throw new Error('A GOOGLE_MCP_MASTER_KEY of at least 16 characters is required to persist OAuth AS state.');
        }
        this.filePath = filePath;
        this.masterKey = masterKey;
        this.logger = logger;
    }
    withLock(fn) {
        const next = this.lockChain.then(fn, fn);
        this.lockChain = next.then(() => undefined, () => undefined);
        return next;
    }
    async load() {
        let raw;
        try {
            raw = await readFile(this.filePath, 'utf8');
        }
        catch (error) {
            const code = error.code;
            if (code === 'ENOENT')
                return undefined;
            throw error;
        }
        // Fail closed: decryption / master-key / envelope-version errors propagate
        // instead of silently starting from empty state (a wrong master key or a
        // corrupted file must be a loud, visible failure at startup).
        const snapshot = await decryptEnvelopeToJson(this.masterKey, AAD, JSON.parse(raw));
        if (snapshot.v !== 1)
            return undefined;
        return snapshot;
    }
    async save(snapshot) {
        await this.withLock(async () => {
            const envelope = await encryptJsonToEnvelope(this.masterKey, AAD, snapshot);
            await atomicWritePrivateFile(this.filePath, JSON.stringify(envelope));
        }).catch((err) => {
            this.logger?.warn({ err: err instanceof Error ? err.message : String(err), event: 'oauth_as' }, 'Failed to persist OAuth AS state');
        });
    }
}
/** No-op store: keeps the historical in-memory-only behaviour. */
export class InMemoryOAuthStateStore {
    snapshot;
    load() {
        return Promise.resolve(this.snapshot);
    }
    save(snapshot) {
        this.snapshot = snapshot;
        return Promise.resolve();
    }
}
//# sourceMappingURL=oauth-state-store.js.map