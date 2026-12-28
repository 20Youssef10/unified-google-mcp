import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from 'node:crypto';
import { chmod, mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Shared AES-256-GCM envelope helpers (single implementation for the
 * encrypted Google token store and the OAuth authorization-server state
 * store): pinned async scrypt key derivation, authenticated encryption with
 * an AAD domain tag, and atomic 0600 temp-file writes with fsync.
 *
 * Envelope versions:
 *   v: 1 — legacy KDF N=16384 (kept readable; never used for new writes).
 *   v: 2 — default KDF N=32768 with explicit maxmem (LOW-3); decrypt accepts
 *          a validated power-of-two N in [16384, 131072] to bound KDF DoS.
 */

/** Legacy v1 scrypt cost (kept for decrypt compatibility). */
export const SCRYPT_N = 16384;
/** Default v2 scrypt cost (OWASP-aligned for passphrase-strength keys). */
export const SCRYPT_N_V2 = 32768;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
const SCRYPT_MIN_N = 16384;
const SCRYPT_MAX_N = 131072;
// Node's default scrypt maxmem is 32 MiB, which rejects N=32768 (needs ~32 MiB
// plus overhead). 256 MiB comfortably covers N up to 131072 at r=8.
const SCRYPT_MAXMEM = 256 * 1024 * 1024;

export interface EncryptedEnvelope {
  v: 1 | 2;
  /** KDF cost for v2 envelopes (optional; defaults to SCRYPT_N_V2). */
  n?: number;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

export function deriveKeyAsync(masterKey: string, salt: Buffer, n: number = SCRYPT_N): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(masterKey, salt, 32, { N: n, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM }, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

/**
 * T-015 (performance note): scrypt is expensive and every read of an encrypted
 * file decrypts an envelope that uses the SAME persisted salt — repeated
 * decrypts re-derived the same key over and over. The decrypt path memoises
 * derived keys keyed by hash(masterKey)+N+salt (a true LRU of 4; evicted key
 * buffers are zeroed). The encrypt path stays uncached — fresh random salt.
 */
const DERIVED_KEY_CACHE_MAX = 4;
const derivedKeyCache = new Map<string, Buffer>();

async function deriveKeyCached(masterKey: string, salt: Buffer, n: number): Promise<Buffer> {
  const cacheKey = `${createHash('sha256').update(masterKey, 'utf8').digest('hex').slice(0, 16)}:${n}:${salt.toString('base64')}`;
  const cached = derivedKeyCache.get(cacheKey);
  if (cached !== undefined) {
    // Refresh LRU position.
    derivedKeyCache.delete(cacheKey);
    derivedKeyCache.set(cacheKey, cached);
    return cached;
  }
  const derived = await deriveKeyAsync(masterKey, salt, n);
  derivedKeyCache.set(cacheKey, derived);
  while (derivedKeyCache.size > DERIVED_KEY_CACHE_MAX) {
    const oldestKey = derivedKeyCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = derivedKeyCache.get(oldestKey);
    derivedKeyCache.delete(oldestKey);
    evicted?.fill(0);
  }
  return derived;
}

/** Encrypt an arbitrary JSON-serialisable payload into an AES-256-GCM v2 envelope. */
export async function encryptJsonToEnvelope(
  masterKey: string,
  aad: Buffer,
  data: unknown,
): Promise<EncryptedEnvelope> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const n = SCRYPT_N_V2;
  const key = await deriveKeyAsync(masterKey, salt, n);
  const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return {
      v: 2,
      n,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
  } finally {
    key.fill(0);
    plaintext.fill(0);
  }
}

function resolveEnvelopeKdfN(envelope: EncryptedEnvelope): number {
  if (envelope.v === 1) return SCRYPT_N;
  const n = envelope.n ?? SCRYPT_N_V2;
  if (!Number.isInteger(n) || n < SCRYPT_MIN_N || n > SCRYPT_MAX_N || (n & (n - 1)) !== 0) {
    throw new Error('Corrupt encrypted envelope (invalid scrypt parameter n).');
  }
  return n;
}

/** Decrypt an AES-256-GCM envelope produced by {@link encryptJsonToEnvelope} (v1 or v2). Fails closed on version or length mismatches. */
export async function decryptEnvelopeToJson<T>(
  masterKey: string,
  aad: Buffer,
  envelope: EncryptedEnvelope,
): Promise<T> {
  if (!envelope || (envelope.v !== 1 && envelope.v !== 2)) {
    throw new Error(`Unsupported encrypted envelope version: ${String(envelope?.v)}`);
  }
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) {
    throw new Error('Corrupt encrypted envelope (invalid salt/iv/tag length).');
  }
  const n = resolveEnvelopeKdfN(envelope);
  const key = await deriveKeyCached(masterKey, salt, n);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  try {
    return JSON.parse(plaintext.toString('utf8')) as T;
  } finally {
    plaintext.fill(0);
  }
}

async function fsyncDirectoryBestEffort(dir: string): Promise<void> {
  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    fh = await open(dir, 'r');
    await fh.sync();
  } catch {
    // Directory fsync is not supported on every platform/filesystem.
  } finally {
    await fh?.close().catch(() => undefined);
  }
}

/**
 * Atomic write with 0600 file permissions, 0700 parent directory, a unique
 * temp file fsynced before rename, parent-directory fsync after rename
 * (LOW-2 crash durability, best-effort), and temp cleanup on failure.
 */
export async function atomicWritePrivateFile(filePath: string, contents: string): Promise<void> {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => undefined);
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    await writeFile(tmpPath, contents, { encoding: 'utf8', mode: 0o600 });
    const fh = await open(tmpPath, 'r');
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmpPath, filePath);
    await chmod(filePath, 0o600);
    await fsyncDirectoryBestEffort(dir);
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}
