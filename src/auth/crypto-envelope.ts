import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from 'node:crypto';
import { chmod, mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Shared AES-256-GCM envelope helpers (single implementation for the
 * encrypted Google token store and the OAuth authorization-server state
 * store): pinned async scrypt key derivation, authenticated encryption with
 * an AAD domain tag, and atomic 0600 temp-file writes with fsync.
 */

export const SCRYPT_N = 16384;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;

export interface EncryptedEnvelope {
  v: 1;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

export function deriveKeyAsync(masterKey: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(masterKey, salt, 32, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

/**
 * T-015 (performance note): scrypt with N=16384 is expensive (~50-100 ms per
 * call), and every read of an encrypted file decrypts an envelope that uses
 * the SAME persisted salt — so repeated decrypts re-derived the same key over
 * and over (resolveAuthClient alone does two full decrypts per tool call).
 * The decrypt path therefore memoises the derived key keyed by
 * hash(masterKey)+salt (an LRU of 4; master-key hash prefix guarantees two
 * stores with different master keys never collide on the same salt). The
 * encrypt path stays uncached — it always uses a fresh random salt, so a
 * cache entry there would be pure pollution. The derived key was already
 * held in process memory during every decryption; memoising a handful of
 * them adds no new exposure class (the master key itself is in memory too).
 */
const DERIVED_KEY_CACHE_MAX = 4;
const derivedKeyCache = new Map<string, Buffer>();

async function deriveKeyCached(masterKey: string, salt: Buffer): Promise<Buffer> {
  const cacheKey = `${createHash('sha256').update(masterKey, 'utf8').digest('hex').slice(0, 16)}:${salt.toString('base64')}`;
  const cached = derivedKeyCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const derived = await deriveKeyAsync(masterKey, salt);
  derivedKeyCache.set(cacheKey, derived);
  if (derivedKeyCache.size > DERIVED_KEY_CACHE_MAX) {
    const oldest = derivedKeyCache.keys().next().value;
    if (oldest !== undefined) derivedKeyCache.delete(oldest);
  }
  return derived;
}

/** Encrypt an arbitrary JSON-serialisable payload into an AES-256-GCM envelope. */
export async function encryptJsonToEnvelope(
  masterKey: string,
  aad: Buffer,
  data: unknown,
): Promise<EncryptedEnvelope> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveKeyAsync(masterKey, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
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

/** Decrypt an AES-256-GCM envelope produced by {@link encryptJsonToEnvelope}. Fails closed on version or length mismatches. */
export async function decryptEnvelopeToJson<T>(
  masterKey: string,
  aad: Buffer,
  envelope: EncryptedEnvelope,
): Promise<T> {
  if (!envelope || envelope.v !== 1) {
    throw new Error(`Unsupported encrypted envelope version: ${String(envelope?.v)}`);
  }
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) {
    throw new Error('Corrupt encrypted envelope (invalid salt/iv/tag length).');
  }
  const key = await deriveKeyCached(masterKey, salt);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return JSON.parse(plaintext) as T;
}

/**
 * Atomic write with 0600 file permissions, 0700 parent directory, a unique
 * temp file fsynced before rename, and temp cleanup on failure.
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
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}
