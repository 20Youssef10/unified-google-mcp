import { google } from 'googleapis';
import type { GoogleAuthClient } from './types.js';
import { getRequestAccount } from '../server/request-context.js';

type GoogleApiName = keyof typeof google;

const MAX_CACHED_CLIENTS = 512;
/**
 * Phase 3 backlog: cache `googleapis` client instances per
 * (api, version, account, access token). Account comes from the request's
 * AsyncLocalStorage scope so multi-user deployments never share a client;
 * the access token is part of the key so a token refresh/rotation invalidates
 * the entry automatically. Bounded LRU keeps memory predictable.
 *
 * The return type is intentionally loose (`any`) because googleapis's
 * namespace constructors have overloaded signatures whose inferred return
 * types collapse to intersections when indexed dynamically; callers already
 * type their API method chains through the REST/gapis response shapes.
 */
const clientCache = new Map<string, unknown>();

interface TokenBearingAuth {
  credentials?: { access_token?: string; expiry_date?: number };
}

// oxlint-disable-next-line typescript/no-explicit-any
export function cachedGoogleClient<K extends GoogleApiName>(api: K, version: string, auth: GoogleAuthClient): any {
  const accountId = getRequestAccount() ?? 'default';
  const token = (auth as TokenBearingAuth).credentials?.access_token ?? 'adc';
  const key = `${String(api)}:${version}:${accountId}:${token}`;
  const existing = clientCache.get(key);
  if (existing !== undefined) {
    // Refresh LRU order.
    clientCache.delete(key);
    clientCache.set(key, existing);
    return existing;
  }
  const factory = google[api] as (options: { version: string; auth: GoogleAuthClient }) => unknown;
  const client = factory({ version, auth });
  if (clientCache.size >= MAX_CACHED_CLIENTS) {
    const oldest = clientCache.keys().next().value;
    if (oldest !== undefined) clientCache.delete(oldest);
  }
  clientCache.set(key, client);
  return client;
}

/** Clear the client cache (tests / shutdown). */
export function clearGoogleClientCache(): void {
  clientCache.clear();
}
