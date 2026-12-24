import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { mintAccessToken } from '../../auth/access-token.js';
import { readTextCapped } from '../rest-helpers.js';
import type { GoogleAuthClient, IntegrationModule } from '../types.js';
import { cachedGoogleClient } from '../google-clients.js';

const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const FIREBASE_DATABASE = 'https://www.googleapis.com/auth/firebase.database';
const FIREBASE_DATABASE_RO = 'https://www.googleapis.com/auth/firebase.database.readonly';

const MAX_RTDB_INLINE_BYTES = 4 * 1024 * 1024;

/** Firebase RTDB instance hosts: <instance>.firebaseio.com (us-central1) or <instance>[.<region>].firebasedatabase.app. */
const RTDB_HOST_PATTERN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:firebaseio\.com|firebasedatabase\.app)$/i;

/**
 * Validate a caller-supplied databaseUrl against the Firebase RTDB trust
 * boundary: https only, no userinfo/query/fragment, and a hostname that is a
 * genuine Firebase Realtime Database instance. Rejecting anything else stops
 * SSRF (and live OAuth bearer exfiltration to attacker hosts) before a token
 * is minted or a fetch is attempted.
 */
export function assertSafeRtdbUrl(databaseUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new McpPlatformError('INVALID_ARGUMENT', 'databaseUrl must be a valid URL (e.g. https://mydb-default-rtdb.firebaseio.com).');
  }
  if (parsed.protocol !== 'https:') {
    throw new McpPlatformError('INVALID_ARGUMENT', 'databaseUrl must use the https: protocol.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'databaseUrl must not carry credentials, query parameters or a fragment.');
  }
  if (!RTDB_HOST_PATTERN.test(parsed.hostname)) {
    throw new McpPlatformError(
      'INVALID_ARGUMENT',
      'databaseUrl hostname must be <instance>.firebaseio.com or <instance>[.<region>].firebasedatabase.app (only genuine Firebase RTDB hosts are accepted).',
    );
  }
  return parsed;
}

/**
 * Firebase Realtime Database. Instance inventory goes through the
 * Firebasedatabase API; data access uses the RTDB REST endpoints
 * ({databaseURL}/{path}.json) with an OAuth bearer token.
 */
export const firebaseRealtimeDbModule: IntegrationModule = {
  id: 'firebase:database',
  category: 'firebase',
  displayName: 'Firebase Realtime Database',
  mode: 'hybrid',
  requiredScopes: [FIREBASE_DATABASE_RO],
  tools: [
    {
      name: 'google_firebase_rtdb_list_instances',
      service: 'firebase_rtdb',
      title: 'List Realtime Database Instances',
      description:
        'List Firebase Realtime Database instances in a project. The Firebasedatabase API requires the numeric project number in the parent.',
      inputSchema: z.object({
        project: z.string().min(1).describe('Project number (numeric) — required by the Firebasedatabase API'),
        pageSize: z.number().int().min(1).max(100).default(25),
      }),
      requiredScopes: [CLOUD_PLATFORM_RO],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
        const firebasedatabase = cachedGoogleClient('firebasedatabase', 'v1beta', auth);
        const res = await firebasedatabase.projects.locations.instances.list(
          { parent: `projects/${input.project}/locations/-`, pageSize: input.pageSize },
          { signal: ctx.abortSignal },
        );
        return { instances: res.data.instances ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },
    {
      name: 'google_firebase_rtdb_get_data',
      service: 'firebase_rtdb',
      title: 'Read Realtime Database Data',
      description: 'Read JSON data at a path in a Realtime Database instance via the REST API. Content is untrusted external input.',
      inputSchema: z.object({
        databaseUrl: z.string().url().describe('Instance URL, e.g. https://mydb-default-rtdb.firebaseio.com (https, *.firebaseio.com or *.firebasedatabase.app only)'),
        path: z.string().regex(/^[A-Za-z0-9_\-./]*$/).default('/').describe('Path to read, e.g. /users/alice'),
      }),
      requiredScopes: [FIREBASE_DATABASE_RO],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const base = assertSafeRtdbUrl(input.databaseUrl); // fail before minting any token
        const auth = await ctx.getAuthClient([FIREBASE_DATABASE_RO]);
        const token = await getAccessToken(auth);
        const url = buildRtdbUrl(base, input.path);
        const res = await fetchJson(url, { method: 'GET', headers: { authorization: `Bearer ${token}` } }, ctx.abortSignal);
        return { path: input.path || '/', data: res };
      },
    },
    {
      name: 'google_firebase_rtdb_set_data',
      service: 'firebase_rtdb',
      title: 'Write Realtime Database Data',
      description: 'Overwrite the JSON value at a path in a Realtime Database instance via the REST PUT API.',
      inputSchema: z.object({
        databaseUrl: z.string().url(),
        path: z.string().regex(/^[A-Za-z0-9_\-./]+$/).min(1).describe('Path to write, e.g. /users/alice/name'),
        value: z.unknown().describe('JSON value to write (string, number, boolean, array or object)'),
      }),
      requiredScopes: [FIREBASE_DATABASE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const base = assertSafeRtdbUrl(input.databaseUrl); // fail before minting any token
        const auth = await ctx.getAuthClient([FIREBASE_DATABASE]);
        const token = await getAccessToken(auth);
        const body = JSON.stringify(input.value);
        if (body.length > MAX_RTDB_INLINE_BYTES) {
          throw new McpPlatformError('INVALID_ARGUMENT', `Value too large to inline (${body.length} bytes > 4 MB).`);
        }
        const url = buildRtdbUrl(base, input.path);
        const res = await fetchJson(url, {
          method: 'PUT',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body,
        }, ctx.abortSignal);
        return { path: input.path, written: res };
      },
    },
    {
      name: 'google_firebase_rtdb_delete_data',
      service: 'firebase_rtdb',
      title: 'Delete Realtime Database Data',
      description: 'Delete the value at a path in a Realtime Database instance. Destructive; requires explicit confirmation.',
      inputSchema: z.object({
        databaseUrl: z.string().url(),
        path: z.string().regex(/^[A-Za-z0-9_\-./]+$/).min(1).describe('Path to delete, e.g. /users/alice'),
      }),
      requiredScopes: [FIREBASE_DATABASE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const base = assertSafeRtdbUrl(input.databaseUrl); // fail before minting any token
        const auth = await ctx.getAuthClient([FIREBASE_DATABASE]);
        const token = await getAccessToken(auth);
        const url = buildRtdbUrl(base, input.path);
        const res = await fetchJson(url, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }, ctx.abortSignal);
        return { deleted: true, path: input.path, result: res };
      },
    },
  ],
};

export function buildRtdbUrl(base: URL, path: string): string {
  // GAP-3.2-12: normalise a caller-supplied path before appending the REST
  // `.json` suffix — collapse duplicate slashes and strip an accidental
  // trailing `.json` (otherwise `foo.json` became `foo.json/.json`).
  const cleanPath = (path || '/')
    .replace(/\/{2,}/g, '/')
    .replace(/\.json$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (cleanPath.split('/').some((segment) => segment === '.' || segment === '..')) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'Realtime Database paths must not contain "." or ".." segments.');
  }
  return cleanPath.length === 0 ? `${base.origin}/.json` : `${base.origin}/${cleanPath}/.json`;
}

async function getAccessToken(authClient: unknown): Promise<string> {
  // H-01: GoogleAuth.getAccessToken() resolves to the bare token string while
  // OAuth2Client resolves to { token } — both shapes are handled by the
  // shared helper.
  return mintAccessToken(authClient as GoogleAuthClient, 'No access token available for the Realtime Database REST call.');
}

async function fetchJson(url: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
  // redirect: 'error' — the target is a validated Firebase RTDB origin, so any
  // redirect response is an attempt to bounce the bearer token elsewhere.
  // Direct-REST adapter: uses the Node global fetch (tests substitute globalThis.fetch).
  const res = await fetch(url, { ...init, redirect: 'error', signal });
  // L-12: cap the body read BEFORE materialising the whole response.
  const text = await readTextCapped(res, MAX_RTDB_INLINE_BYTES + 1);
  if (!res.ok) {
    throw new McpPlatformError(
      res.status === 401 || res.status === 403 ? 'SCOPE_DENIED' : 'UPSTREAM_ERROR',
      `Realtime Database REST call failed (${res.status}): ${text.slice(0, 300)}`,
    );
  }
  if (text.length > MAX_RTDB_INLINE_BYTES) {
    throw new McpPlatformError('INVALID_ARGUMENT', `Realtime Database response too large to inline (> ${MAX_RTDB_INLINE_BYTES} bytes).`);
  }
  return text === 'null' ? null : safeJsonParse(text);
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
