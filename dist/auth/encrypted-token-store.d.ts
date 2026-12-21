import type { StoredTokenBundle, TokenStore } from './types.js';
export declare function assertValidAccountId(accountId: string): void;
/**
 * Local file-backed TokenStore encrypted at rest with AES-256-GCM + AAD.
 * Uses pinned async scrypt parameters, accountId allowlist validation,
 * prototype-free maps, in-process lock, atomic temp files with fsync, and 0600/0700 perms.
 * (Envelope crypto lives in crypto-envelope.ts, shared with the OAuth AS state store.)
 */
export declare class EncryptedFileTokenStore implements TokenStore {
    private readonly filePath;
    private readonly masterKey;
    private lockChain;
    constructor(filePath: string, masterKey: string);
    private withLock;
    private readAll;
    private writeAll;
    get(accountId: string): Promise<StoredTokenBundle | undefined>;
    set(accountId: string, bundle: StoredTokenBundle): Promise<void>;
    delete(accountId: string): Promise<void>;
    listAccounts(): Promise<string[]>;
}
