/**
 * Shared AES-256-GCM envelope helpers (single implementation for the
 * encrypted Google token store and the OAuth authorization-server state
 * store): pinned async scrypt key derivation, authenticated encryption with
 * an AAD domain tag, and atomic 0600 temp-file writes with fsync.
 */
export declare const SCRYPT_N = 16384;
export declare const SCRYPT_R = 8;
export declare const SCRYPT_P = 1;
export interface EncryptedEnvelope {
    v: 1;
    salt: string;
    iv: string;
    tag: string;
    ciphertext: string;
}
export declare function deriveKeyAsync(masterKey: string, salt: Buffer): Promise<Buffer>;
/** Encrypt an arbitrary JSON-serialisable payload into an AES-256-GCM envelope. */
export declare function encryptJsonToEnvelope(masterKey: string, aad: Buffer, data: unknown): Promise<EncryptedEnvelope>;
/** Decrypt an AES-256-GCM envelope produced by {@link encryptJsonToEnvelope}. Fails closed on version or length mismatches. */
export declare function decryptEnvelopeToJson<T>(masterKey: string, aad: Buffer, envelope: EncryptedEnvelope): Promise<T>;
/**
 * Atomic write with 0600 file permissions, 0700 parent directory, a unique
 * temp file fsynced before rename, and temp cleanup on failure.
 */
export declare function atomicWritePrivateFile(filePath: string, contents: string): Promise<void>;
