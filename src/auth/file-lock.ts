import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * LOW-2: cross-process advisory lockfile for encrypted file stores.
 *
 * Uses `open(lockPath, 'wx', 0o600)` for atomic creation. The lockfile carries
 * a random ownership token, the holder PID, and a timestamp so crashed holders
 * can be recovered (dead PID or age > staleMs) without permanently wedging
 * token refresh / OAuth login. Release only removes the lockfile when the
 * ownership token still matches.
 */
export interface AdvisoryLockOptions {
  timeoutMs?: number;
  staleMs?: number;
  retryDelayMs?: number;
}

interface LockPayload {
  token: string;
  pid: number;
  createdAt: number;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to another user.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function readLockPayload(lockPath: string): Promise<{ raw: string; payload?: Partial<LockPayload>; mtimeMs: number } | undefined> {
  try {
    const [raw, info] = await Promise.all([readFile(lockPath, 'utf8'), stat(lockPath)]);
    let payload: Partial<LockPayload> | undefined;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed as Partial<LockPayload>;
    } catch {
      payload = undefined;
    }
    return { raw, payload, mtimeMs: info.mtimeMs };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
}

export async function withAdvisoryFileLock<T>(
  targetPath: string,
  fn: () => Promise<T>,
  options: AdvisoryLockOptions = {},
): Promise<T> {
  const lockPath = `${targetPath}.lock`;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const staleMs = options.staleMs ?? 30_000;
  const retryDelayMs = options.retryDelayMs ?? 25;
  await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 });

  const token = randomBytes(16).toString('hex');
  const deadline = Date.now() + timeoutMs;
  let acquired = false;
  while (!acquired) {
    try {
      const fh = await open(lockPath, 'wx', 0o600);
      try {
        await fh.writeFile(JSON.stringify({ token, pid: process.pid, createdAt: Date.now() } satisfies LockPayload), 'utf8');
      } finally {
        await fh.close();
      }
      acquired = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const existing = await readLockPayload(lockPath);
      if (!existing) continue; // lock disappeared between open() and read — retry
      const ageMs = Date.now() - (typeof existing.payload?.createdAt === 'number' ? existing.payload.createdAt : existing.mtimeMs);
      const ownerPid = existing.payload?.pid;
      const ownerDead = typeof ownerPid === 'number' && !processAlive(ownerPid);
      const unreadableAndOld = existing.payload === undefined && ageMs > 1_000;
      const stale = ageMs > staleMs || (ownerDead && ageMs > 200) || unreadableAndOld;
      if (stale) {
        // Atomic rename means only one waiter can claim and remove the stale lock.
        const stalePath = `${lockPath}.stale.${token}`;
        try {
          await rename(lockPath, stalePath);
          await unlink(stalePath).catch(() => undefined);
        } catch {
          // Another waiter recovered it first.
        }
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for advisory lock ${lockPath} after ${timeoutMs}ms.`);
      }
      await sleep(retryDelayMs + Math.floor(Math.random() * 25));
    }
  }

  try {
    return await fn();
  } finally {
    const current = await readLockPayload(lockPath).catch(() => undefined);
    if (current?.payload?.token === token) {
      await unlink(lockPath).catch(() => undefined);
    }
  }
}
