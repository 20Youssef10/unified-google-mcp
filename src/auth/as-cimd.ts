/** CIMD (2026-07-28) URL client_id validation and hardened document fetching. */

import type { LookupAddress } from 'node:dns';
import { lookup as systemDnsLookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import https from 'node:https';
import { readTextCappedStrict } from '../integrations/rest-helpers.js';

/** Hard cap on the number of cached CIMD documents. */
export const MAX_CIMD_CACHE = 1_000;
/** Maximum CIMD document body size in bytes (64 kB). */
export const CIMD_MAX_BYTES = 64 * 1024;
/** CIMD fetch timeout in milliseconds. */
const CIMD_TIMEOUT_MS = 5_000;

export type LookupAllFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export interface CimdFetchContext {
  /** Optional custom fetch (test seam). When omitted, a DNS-pinned https transport is used. */
  cimdFetch?: typeof fetch;
  clock: () => number;
  cache: Map<string, { doc: Record<string, unknown>; expiresAt: number }>;
  /** Injectable DNS resolver (all addresses) — used for SSRF checks. */
  lookupAll?: LookupAllFn;
  maxCacheEntries?: number;
}

const defaultLookupAll: LookupAllFn = async (hostname) => systemDnsLookup(hostname, { all: true, verbatim: true });

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

function ipv4Bytes(address: string): number[] | null {
  if (isIP(address) !== 4) return null;
  const parts = address.split('.').map((p) => Number(p));
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? parts : null;
}

function isPrivateOrReservedIpv4Parts(o: number[]): boolean {
  const [a = 0, b = 0, c = 0] = o;
  return (
    a === 0 || // 0.0.0.0/8 "this network"
    a === 10 || // RFC 1918
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 CGNAT shared space
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local (incl. cloud metadata 169.254.169.254)
    (a === 172 && b >= 16 && b <= 31) || // RFC 1918
    (a === 192 && b === 168) || // RFC 1918
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF protocol assignments / TEST-NET-1
    (a === 192 && b === 88 && c === 99) || // 6to4 relay anycast
    (a === 198 && (b === 18 || b === 19)) || // benchmarking 198.18.0.0/15
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast 224/4, reserved 240/4, limited broadcast
  );
}

/** Expand a validated IPv6 address into 16 bytes (handles '::' and embedded IPv4). */
function ipv6Bytes(address: string): number[] | null {
  if (isIP(address) !== 6) return null;
  const lower = address.toLowerCase().split('%')[0] ?? '';
  const halves = lower.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const words: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i] ?? '';
      if (token.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = ipv4Bytes(token);
        if (!v4) return null;
        words.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
      } else {
        const n = Number.parseInt(token, 16);
        if (!Number.isInteger(n) || n < 0 || n > 0xffff) return null;
        words.push(n);
      }
    }
    return words;
  };

  const left = parseGroups(halves[0] ?? '');
  const right = parseGroups(halves[1] ?? '');
  if (!left || !right) return null;
  const words =
    halves.length === 2
      ? [...left, ...Array.from({ length: Math.max(0, 8 - left.length - right.length) }, () => 0), ...right]
      : left;
  if (words.length !== 8) return null;
  const out: number[] = [];
  for (const w of words) out.push((w >> 8) & 0xff, w & 0xff);
  return out;
}

/**
 * Return true when an IPv4 or IPv6 address belongs to loopback, private,
 * link-local, CGNAT, multicast, or reserved/special-use space. Unwraps
 * IPv4-mapped IPv6, 6to4 and NAT64 embedded IPv4 addresses before checking.
 */
export function isPrivateOrReservedAddress(address: string): boolean {
  const clean = stripIpv6Brackets(address.trim());
  const family = isIP(clean);
  if (family === 4) {
    const bytes = ipv4Bytes(clean);
    return !bytes || isPrivateOrReservedIpv4Parts(bytes);
  }
  if (family === 6) {
    const b = ipv6Bytes(clean);
    if (!b) return true;
    // ::/96 unspecified + IPv4-compatible (includes :: and ::1).
    if (b.slice(0, 12).every((n) => n === 0)) return true;
    // ::ffff:0:0/96 IPv4-mapped.
    if (b.slice(0, 10).every((n) => n === 0) && b[10] === 0xff && b[11] === 0xff) {
      return isPrivateOrReservedIpv4Parts(b.slice(12));
    }
    // 64:ff9b::/96 NAT64 well-known prefix — check embedded IPv4.
    if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((n) => n === 0)) {
      return isPrivateOrReservedIpv4Parts(b.slice(12));
    }
    // 2002::/16 6to4 — check embedded IPv4 (bytes 2..5).
    if (b[0] === 0x20 && b[1] === 0x02) {
      if (isPrivateOrReservedIpv4Parts(b.slice(2, 6))) return true;
    }
    return (
      (b[0]! & 0xfe) === 0xfc || // fc00::/7 unique local
      (b[0] === 0xfe && (b[1]! & 0xc0) === 0x80) || // fe80::/10 link-local
      (b[0] === 0xfe && (b[1]! & 0xc0) === 0xc0) || // fec0::/10 deprecated site-local
      b[0] === 0xff || // ff00::/8 multicast
      (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) // 2001:db8::/32 documentation
    );
  }
  // Unparseable address strings are never safe fetch targets.
  return true;
}

function isBlockedHostname(hostnameRaw: string): boolean {
  const hostname = stripIpv6Brackets(hostnameRaw).toLowerCase().replace(/\.$/, '');
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local');
}

/** Resolve a hostname and reject if any returned address is private/reserved. */
export async function assertPublicDnsAnswers(hostname: string, lookupAll: LookupAllFn): Promise<Array<{ address: string; family: number }>> {
  const answers = await lookupAll(hostname);
  if (!Array.isArray(answers) || answers.length === 0) {
    throw new Error(`DNS lookup for ${hostname} returned no addresses.`);
  }
  for (const answer of answers) {
    if (!answer || typeof answer.address !== 'string' || isPrivateOrReservedAddress(answer.address)) {
      throw new Error(`DNS lookup for ${hostname} resolved to a private, loopback, link-local, or reserved address.`);
    }
  }
  return answers;
}

export function isCimdUrl(clientId: string): boolean {
  if (clientId.length > 2048) return false;
  try {
    const uri = new URL(clientId);
    if (
      uri.protocol !== 'https:' ||
      uri.username ||
      uri.password ||
      uri.hash ||
      uri.pathname.length <= 1 ||
      isBlockedHostname(uri.hostname)
    ) {
      return false;
    }
    // Reject private/loopback IP literals up front; DNS hostnames are checked
    // by fetchCimdDocument before any connection is made.
    const bare = stripIpv6Brackets(uri.hostname);
    if (isIP(bare) !== 0 && isPrivateOrReservedAddress(bare)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Production CIMD transport: validates every DNS answer and pins the socket
 * connection to the validated addresses via a custom `lookup` callback on a
 * non-keepalive Agent (eliminating DNS-rebinding TOCTOU). Redirects are never
 * followed and the body stream is capped at CIMD_MAX_BYTES.
 */
async function fetchCimdPinned(
  clientId: string,
  lookupAll: LookupAllFn,
): Promise<{ status: number; cacheControl: string; text: string }> {
  const uri = new URL(clientId);
  return new Promise((resolve, reject) => {
    const pinnedLookup = ((hostname: string, options: { all?: boolean; family?: number | string }, callback: (...args: unknown[]) => void) => {
      void (async () => {
        try {
          const answers = await assertPublicDnsAnswers(hostname, lookupAll);
          const requestedFamily = Number(options.family ?? 0);
          const familyFiltered = requestedFamily === 4 || requestedFamily === 6
            ? answers.filter((a) => a.family === requestedFamily)
            : answers;
          const selected = familyFiltered.length > 0 ? familyFiltered : answers;
          if (options.all) {
            const list: LookupAddress[] = selected.map((a) => ({ address: a.address, family: a.family }));
            callback(null, list);
          } else {
            const first = selected[0]!;
            callback(null, first.address, first.family);
          }
        } catch (err) {
          callback(err instanceof Error ? err : new Error(String(err)));
        }
      })();
    }) as unknown as LookupFunction;

    const req = https.request(
      uri,
      {
        method: 'GET',
        headers: { accept: 'application/json' },
        agent: false,
        servername: isIP(stripIpv6Brackets(uri.hostname)) === 0 ? stripIpv6Brackets(uri.hostname) : undefined,
        lookup: pinnedLookup,
        timeout: CIMD_TIMEOUT_MS,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          res.resume();
          resolve({ status, cacheControl: '', text: '' });
          return;
        }
        const cacheControl = String(res.headers['cache-control'] ?? '');
        const declared = Number(res.headers['content-length'] ?? '');
        if (Number.isFinite(declared) && declared > CIMD_MAX_BYTES) {
          req.destroy(new Error('The client metadata document exceeds the 64 kB size cap.'));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > CIMD_MAX_BYTES) {
            req.destroy(new Error('The client metadata document exceeds the 64 kB size cap.'));
            return;
          }
          chunks.push(Buffer.from(chunk));
        });
        res.on('error', (err: Error) => reject(err));
        res.on('aborted', () => reject(new Error('CIMD response stream was aborted.')));
        res.on('end', () => {
          resolve({ status, cacheControl, text: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );
    req.setTimeout(CIMD_TIMEOUT_MS, () => {
      req.destroy(new Error('CIMD document fetch timed out after 5 seconds.'));
    });
    req.on('error', (err: Error) => reject(err));
    req.end();
  });
}

/**
 * P1-1 + HIGH-1: fetch and validate a Client ID Metadata Document at the
 * client_id URL. SSRF guards (literal IP and DNS checks + pinned default
 * transport), timeout 5 s, strict streaming 64 kB cap (rejects overflow before
 * full buffering), redirect refusal, and an LRU cache capped at
 * MAX_CIMD_CACHE entries (expired/zero-TTL entries are not retained).
 */
export async function fetchCimdDocument(clientId: string, ctx: CimdFetchContext): Promise<{ doc: Record<string, unknown> } | { error: string }> {
  const now = ctx.clock();
  const cached = ctx.cache.get(clientId);
  if (cached) {
    if (cached.expiresAt > now) {
      // Refresh insertion order so cap eviction drops genuinely oldest entries.
      ctx.cache.delete(clientId);
      ctx.cache.set(clientId, cached);
      return { doc: cached.doc };
    }
    ctx.cache.delete(clientId);
  }

  if (!isCimdUrl(clientId)) {
    return { error: 'The client_id URL is not a valid public HTTPS CIMD URL.' };
  }
  const uri = new URL(clientId);
  const bareHost = stripIpv6Brackets(uri.hostname);
  const literalFamily = isIP(bareHost);
  const lookupAll = ctx.lookupAll ?? defaultLookupAll;
  const maxCache = ctx.maxCacheEntries ?? MAX_CIMD_CACHE;

  let text: string;
  let maxAgeSeconds = 300;
  try {
    if (ctx.cimdFetch) {
      // Custom fetch test seam: literal IPs/localhost already rejected above;
      // run DNS pre-check when an explicit lookupAll resolver is supplied.
      if (literalFamily === 0 && ctx.lookupAll) {
        await assertPublicDnsAnswers(bareHost, lookupAll);
      }
      const res = await ctx.cimdFetch(clientId, {
        method: 'GET',
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(CIMD_TIMEOUT_MS),
      });
      if (!res.ok) return { error: `The client metadata document at ${clientId} returned HTTP ${res.status}.` };
      text = await readTextCappedStrict(res, CIMD_MAX_BYTES, 'The client metadata document');
      const cacheControl = res.headers?.get?.('cache-control') ?? '';
      const maxAge = /max-age=(\d+)/i.exec(cacheControl);
      if (maxAge) maxAgeSeconds = Math.min(300, Math.max(0, Number(maxAge[1])));
    } else {
      const pinned = await fetchCimdPinned(clientId, lookupAll);
      if (pinned.status < 200 || pinned.status >= 300) {
        return { error: `The client metadata document at ${clientId} returned HTTP ${pinned.status}.` };
      }
      text = pinned.text;
      const maxAge = /max-age=(\d+)/i.exec(pinned.cacheControl);
      if (maxAge) maxAgeSeconds = Math.min(300, Math.max(0, Number(maxAge[1])));
    }
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : String(err);
    if (rawMessage.includes('exceeds the 65536-byte')) {
      return { error: 'The client metadata document exceeds the 64 kB size cap.' };
    }
    return { error: `The client metadata document at ${clientId} could not be fetched: ${rawMessage}` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: 'The client metadata document is not valid JSON.' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: 'The client metadata document must be a JSON object.' };
  }
  const doc = parsed as Record<string, unknown>;
  if (doc.client_id !== clientId) {
    return { error: 'The client metadata document client_id does not match the client_id URL exactly.' };
  }
  if (typeof doc.client_name !== 'string' || doc.client_name.length === 0) {
    return { error: 'The client metadata document must contain client_name.' };
  }
  if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0) {
    return { error: 'The client metadata document must contain redirect_uris.' };
  }

  // Do not cache max-age=0 documents (they would never be served from cache
  // yet would occupy slots forever until swept).
  if (maxAgeSeconds > 0 && maxCache > 0) {
    while (ctx.cache.size >= maxCache) {
      const oldest = ctx.cache.keys().next().value;
      if (oldest === undefined) break;
      ctx.cache.delete(oldest);
    }
    ctx.cache.set(clientId, { doc, expiresAt: now + maxAgeSeconds * 1000 });
  }
  return { doc };
}
