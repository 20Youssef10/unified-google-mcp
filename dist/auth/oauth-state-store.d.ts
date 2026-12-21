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
export declare class FileOAuthStateStore implements OAuthStateStore {
    private readonly filePath;
    private readonly masterKey;
    private readonly logger?;
    private lockChain;
    constructor(filePath: string, masterKey: string, logger?: AppLogger);
    private withLock;
    private encrypt;
    private decrypt;
    load(): Promise<OAuthStateSnapshot | undefined>;
    save(snapshot: OAuthStateSnapshot): Promise<void>;
}
/** No-op store: keeps the historical in-memory-only behaviour. */
export declare class InMemoryOAuthStateStore implements OAuthStateStore {
    private snapshot;
    load(): Promise<OAuthStateSnapshot | undefined>;
    save(snapshot: OAuthStateSnapshot): Promise<void>;
}
/** Utility used by the CIMD software-statement verifier. */
export declare function sha256Hex(value: string): string;
