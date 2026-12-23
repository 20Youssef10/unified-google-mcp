import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { McpPlatformError } from '../src/engine/errors.js';
import { ResourceSubscriptionTracker } from '../src/server/resources.js';
import { OAuthAuthorizationServer } from '../src/auth/authorization-server.js';
import { FileOAuthStateStore } from '../src/auth/oauth-state-store.js';
import { scopeSatisfiedBy, SCOPE_PRESETS } from '../src/auth/types.js';
import { startHttpServer } from '../src/transport/http.js';
import { runDiscoveryCli } from '../src/cli/discovery.js';
import { createMapsModule } from '../src/integrations/maps/maps.js';
import { McpTaskManager } from '../src/server/tasks.js';
import { SERVER_VERSION } from '../src/server/create-server.js';
import type { ExecutionContext, ToolDefinition } from '../src/integrations/types.js';

/**
 * v0.7.1 remediation regression suite — one test per audit finding from the
 * v0.7.0 read-only audit (CRIT-001 / HIGH-001..003 / MED-001..007 / LOW
 * batch). T-005 (prompt completion scoping) is a pure 8-line
 * getRequestAccount() gate inside registerMcpPrompts and is covered by code
 * inspection rather than an SDK-transport-driven completion test.
 */

const logger = createLogger({ level: 'silent' });

const CODE_VERIFIER = 'v'.repeat(48);
const CODE_CHALLENGE = createHash('sha256').update(CODE_VERIFIER, 'ascii').digest().toString('base64url');
const CLIENT_STATE = 'client-state-1234567890';
const REDIRECT_URI = 'https://client.example/callback';

function makeAS(extra: Partial<ConstructorParameters<typeof OAuthAuthorizationServer>[0]> = {}) {
  const exchanges: Array<{ alias: string; code: string }> = [];
  const server = new OAuthAuthorizationServer({
    baseUrl: 'http://127.0.0.1:8080',
    googleScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    accessTokenTtlSeconds: 3600,
    logger,
    googleRelay: {
      createAuthorizationUrl: async (_scopes: readonly string[], state: string) => ({
        url: `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
        codeVerifier: 'google-verifier-1',
      }),
      exchangeCode: async (alias: string, code: string) => {
        exchanges.push({ alias, code });
        return {};
      },
    },
    ...extra,
  });
  return { server, exchanges };
}

function registerDcrClient(server: OAuthAuthorizationServer): { clientId: string; registrationToken: string } {
  const response = server.registerClient({ redirect_uris: [REDIRECT_URI], client_name: 'v0.7.1 Test Client' });
  const json = response.json as Record<string, string>;
  return { clientId: json.client_id as string, registrationToken: json.registration_access_token as string };
}

async function startFlow(server: OAuthAuthorizationServer, clientId: string): Promise<string> {
  const authorize = await server.authorize(
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      state: CLIENT_STATE,
      code_challenge: CODE_CHALLENGE,
      code_challenge_method: 'S256',
    }),
  );
  expect(authorize.status).toBe(302);
  return new URL(authorize.redirectUrl!).searchParams.get('state') as string;
}

async function driveToCode(server: OAuthAuthorizationServer, clientId: string): Promise<string> {
  const pendingId = await startFlow(server, clientId);
  const callback = await server.googleCallback(new URLSearchParams({ state: pendingId, code: 'google-code-1' }));
  expect(callback.status).toBe(302);
  return new URL(callback.redirectUrl!).searchParams.get('code') as string;
}

function exchangeCode(server: OAuthAuthorizationServer, clientId: string, code: string) {
  return server.token(
    { grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI, code_verifier: CODE_VERIFIER },
    { clientId, clientSecret: undefined },
  );
}

// ---------------------------------------------------------------------------
// T-001 (CRIT-001) — the FIREBASE_DATABASE_RO build-breaking regression
// ---------------------------------------------------------------------------
describe('T-001 (CRIT-001) — scope implications compile and fire', () => {
  it('module loads and the firebase implication entries resolve to the declared constant', () => {
    // Before v0.7.1 this file could not even be imported: lines 98-99 of
    // src/auth/types.ts referenced the undefined identifier FIREBASE_DATABASE_RO.
    expect(
      scopeSatisfiedBy('https://www.googleapis.com/auth/firebase.database.readonly', new Set(['https://www.googleapis.com/auth/firebase'])),
    ).toBe(true);
    expect(
      scopeSatisfiedBy('https://www.googleapis.com/auth/firebase.database.readonly', new Set(['https://www.googleapis.com/auth/firebase.database'])),
    ).toBe(true);
    expect(
      scopeSatisfiedBy('https://www.googleapis.com/auth/firebase.readonly', new Set(['https://www.googleapis.com/auth/firebase'])),
    ).toBe(true);
  });

  it('the firebase-admin preset satisfies the RTDB read scope', () => {
    expect(
      scopeSatisfiedBy('https://www.googleapis.com/auth/firebase.database.readonly', new Set(SCOPE_PRESETS['firebase-admin']!.scopes)),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// T-002 (HIGH-001) — stateless HTTP cross-tenant subscription collision
// ---------------------------------------------------------------------------
describe('T-002 (HIGH-001) — stateless subscriptions are account-isolated', () => {
  it('stateless deployments never share one subscription bucket across accounts', () => {
    const tracker = new ResourceSubscriptionTracker({ server: {} } as never);
    tracker.subscribe('stateless', 'gmail://threads/alice-1', 'alice');
    tracker.subscribe('stateless', 'gmail://threads/bob-1', 'bob');

    expect(tracker.urisForService('gmail', 'alice')).toEqual(['gmail://threads/alice-1']);
    expect(tracker.urisForService('gmail', 'bob')).toEqual(['gmail://threads/bob-1']);

    // alice cannot unsubscribe bob's URI — the entry is keyed by account too.
    tracker.unsubscribe('stateless', 'gmail://threads/bob-1', 'alice');
    expect(tracker.urisForService('gmail', 'bob')).toEqual(['gmail://threads/bob-1']);

    // The 50-URI cap applies per (account, session) entry: alice exhausting
    // her cap must not drop bob's later subscriptions.
    for (let i = 0; i < 55; i += 1) tracker.subscribe('stateless', `gmail://threads/a-${i}`, 'alice');
    tracker.subscribe('stateless', 'gmail://threads/bob-2', 'bob');
    expect(tracker.urisForService('gmail', 'bob')).toEqual(['gmail://threads/bob-1', 'gmail://threads/bob-2']);

    // clearSession drops every account's entry under that session id.
    tracker.clearSession('stateless');
    expect(tracker.urisForService('gmail')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// T-004 (HIGH-003) — concurrent Google callback race
// ---------------------------------------------------------------------------
describe('T-004 (HIGH-003) — atomic pending consumption', () => {
  it('a duplicate concurrent callback cannot double-exchange the Google code', async () => {
    const exchanged: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { server } = makeAS({
      googleRelay: {
        createAuthorizationUrl: async (_s: readonly string[], state: string) => ({
          url: `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
          codeVerifier: 'google-verifier-1',
        }),
        exchangeCode: async (_alias: string, code: string) => {
          exchanged.push(code);
          await gate; // hold the upstream exchange open to widen the race window
          return {};
        },
      },
    });
    const { clientId } = registerDcrClient(server);
    const pendingId = await startFlow(server, clientId);

    const first = server.googleCallback(new URLSearchParams({ state: pendingId, code: 'google-code-1' }));
    const second = await server.googleCallback(new URLSearchParams({ state: pendingId, code: 'google-code-1' }));
    release();
    const firstResult = await first;

    expect(exchanged).toEqual(['google-code-1']); // exactly ONE upstream exchange
    expect(firstResult.status).toBe(302);
    expect(second.status).toBe(400); // unknown/expired authorization page
  });
});

// ---------------------------------------------------------------------------
// T-003 (HIGH-002) — OAuth client deletion purge + alias reuse
// ---------------------------------------------------------------------------
describe('T-003 (HIGH-002) — client deletion leaves nothing claimable', () => {
  it('purges pending flows, issued codes and the Google token alias on DELETE', async () => {
    const deletedAliases: string[] = [];
    const { server } = makeAS({
      googleRelay: {
        createAuthorizationUrl: async (_s: readonly string[], state: string) => ({
          url: `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
          codeVerifier: 'google-verifier-1',
        }),
        exchangeCode: async () => ({}),
        deleteAccount: async (alias: string) => {
          deletedAliases.push(alias);
        },
      },
    });
    const { clientId, registrationToken } = registerDcrClient(server);

    const pendingId = await startFlow(server, clientId); // an in-flight browser flow
    const code = await driveToCode(server, clientId); // and an issued authorization code

    const deleted = await server.manageClient(clientId, 'DELETE', registrationToken, undefined);
    expect(deleted.status).toBe(204);
    expect(deletedAliases).toHaveLength(1);
    expect(deletedAliases[0]).toMatch(/^oauth-[0-9a-f]{12}$/);

    // The pending flow is gone: a late Google callback hits the error page.
    const lateCallback = await server.googleCallback(new URLSearchParams({ state: pendingId, code: 'google-code-1' }));
    expect(lateCallback.status).toBe(400);

    // The issued code is gone too — the exchange fails closed because the
    // client (and its code record) no longer exist.
    const exchange = exchangeCode(server, clientId, code);
    expect((exchange.json as Record<string, string>).error).toBe('invalid_client');
  });

  it('a re-registered client_id inherits no authorization codes from the deleted lifecycle', async () => {
    const deletedAliases: string[] = [];
    const { server } = makeAS({
      googleRelay: {
        createAuthorizationUrl: async (_s: readonly string[], state: string) => ({
          url: `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
          codeVerifier: 'google-verifier-1',
        }),
        exchangeCode: async () => ({}),
        deleteAccount: async (alias: string) => {
          deletedAliases.push(alias);
        },
      },
    });
    const { clientId, registrationToken } = registerDcrClient(server);
    const code = await driveToCode(server, clientId);

    expect((await server.manageClient(clientId, 'DELETE', registrationToken, undefined)).status).toBe(204);
    expect(deletedAliases).toHaveLength(1);

    // A different caller re-registers the SAME client_id via CIMD (possible
    // once the old client is gone) — this alone is legitimate; what must NOT
    // be possible is claiming the previous lifecycle's authorization code.
    const reRegister = await server.registerClientMetadata({
      client_id: clientId,
      redirect_uris: ['https://attacker.example/callback'],
      client_name: 'Inheritor',
    });
    expect(reRegister.status).toBe(201);

    const exchange = exchangeCode(server, clientId, code);
    expect((exchange.json as Record<string, string>).error).toBe('invalid_grant');
  });

  it('RES-001: DELETE linearises against the async token-store purge (no fire-and-forget race)', async () => {
    const events: string[] = [];
    let releasePurge: (() => void) | undefined;
    const { server } = makeAS({
      googleRelay: {
        createAuthorizationUrl: async (_s: readonly string[], state: string) => ({
          url: `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
          codeVerifier: 'google-verifier-1',
        }),
        exchangeCode: async () => ({}),
        deleteAccount: async (alias: string) => {
          events.push(`purge-start:${alias}`);
          await new Promise<void>((resolve) => {
            releasePurge = resolve;
          });
          events.push('purge-done');
        },
      },
    });
    const { clientId, registrationToken } = registerDcrClient(server);
    const alias = `oauth-${createHash('sha256').update(clientId).digest('hex').slice(0, 12)}`;

    // The DELETE starts the token-store purge, which is deliberately stalled.
    const deletion = server.manageClient(clientId, 'DELETE', registrationToken, undefined);
    // While the purge is still in flight, a CIMD re-registration of the exact
    // same client_id arrives — it must wait for the deletion barrier.
    const reRegister = server.registerClientMetadata({
      client_id: clientId,
      redirect_uris: ['https://attacker.example/callback'],
      client_name: 'Racing Re-Registrant',
    });

    await new Promise((r) => setTimeout(r, 20)); // let both promises settle into their awaits
    expect(events).toEqual([`purge-start:${alias}`]);
    let deletionSettled = false;
    let reRegisterSettled = false;
    void deletion.then(() => {
      deletionSettled = true;
    });
    void reRegister.then(() => {
      reRegisterSettled = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    // Neither the 204 nor the 201 may be delivered while the purge is pending.
    expect(deletionSettled).toBe(false);
    expect(reRegisterSettled).toBe(false);

    releasePurge?.();
    const deleted = await deletion;
    expect(deleted.status).toBe(204);
    const registered = await reRegister;
    expect(registered.status).toBe(201);
    expect(events).toEqual([`purge-start:${alias}`, 'purge-done']);
  });
});

// ---------------------------------------------------------------------------
// LOW-007 — registration access token hashed at rest
// ---------------------------------------------------------------------------
describe('LOW-007 — registration access token digests', () => {
  it('persists only the digest (raw token never appears in the snapshot)', () => {
    const { server } = makeAS();
    const { registrationToken } = registerDcrClient(server);
    expect(registrationToken).toBeTruthy();

    const snapshot = JSON.stringify(server.snapshot());
    expect(snapshot).not.toContain(registrationToken);
    expect(snapshot).toContain('registrationAccessTokenHash');
    expect(snapshot).not.toContain('"registrationAccessToken":');
  });

  it('the original registration token still authenticates a restored client', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'v071-restore-'));
    const statePath = join(dir, 'state.enc.json');
    try {
      const first = makeAS({ stateStore: new FileOAuthStateStore(statePath, 'a-very-strong-master-key-1234', logger) });
      const { clientId, registrationToken } = registerDcrClient(first.server);
      await first.server.flush(); // persist immediately (no debounce wait)

      const onDisk = await readFile(statePath, 'utf8');
      expect(onDisk).not.toContain(registrationToken); // encrypted + hash-only either way

      const second = makeAS({ stateStore: new FileOAuthStateStore(statePath, 'a-very-strong-master-key-1234', logger) });
      await second.server.init();
      const ok = await second.server.manageClient(clientId, 'GET', registrationToken, undefined);
      expect(ok.status).toBe(200);
      expect((await second.server.manageClient(clientId, 'GET', 'totally-wrong-token', undefined)).status).toBe(401);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// T-006 (MED-004) — unknown preset fails startup instead of widening consent
// ---------------------------------------------------------------------------
describe('T-006 (MED-004) — MCP_HTTP_OAUTH_GOOGLE_PRESET validated at startup', () => {
  it('rejects an unknown preset with the list of valid presets', async () => {
    const config = loadConfig({
      MCP_TRANSPORT: 'http',
      HOST: '127.0.0.1',
      PORT: '8080',
      MCP_HTTP_OAUTH_SERVER_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'test-oauth-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'test-oauth-client-secret',
      GOOGLE_MCP_MASTER_KEY: 'a-very-strong-master-key-1234',
      MCP_HTTP_OAUTH_GOOGLE_PRESET: 'calendar_read', // typo: underscore instead of hyphen
      READ_ONLY: 'true',
    });
    await expect(startHttpServer({ ...config, PORT: 0 } as never, logger)).rejects.toThrow(/is not a known scope preset/);
  });
});

// ---------------------------------------------------------------------------
// T-009 (MED-003) — reverse-proxy aware rate-limit buckets
// ---------------------------------------------------------------------------
describe('T-009 (MED-003) — MCP_TRUST_PROXY_HOPS rate-limit buckets', () => {
  async function boot(trustProxyHops: string) {
    const config = loadConfig({
      MCP_TRANSPORT: 'http',
      HOST: '127.0.0.1',
      PORT: '8080',
      MCP_HTTP_OAUTH_SERVER_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'test-oauth-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'test-oauth-client-secret',
      GOOGLE_MCP_MASTER_KEY: 'a-very-strong-master-key-1234',
      MCP_RATE_LIMIT_RPM: '5',
      MCP_TRUST_PROXY_HOPS: trustProxyHops,
      READ_ONLY: 'true',
    });
    return startHttpServer({ ...config, PORT: 0 } as never, createLogger({ level: 'silent' }));
  }

  it('hops=1 gives proxied clients distinct buckets from X-Forwarded-For', async () => {
    const server = await boot('1');
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('no port');
    }
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const register = (xff: string) =>
        fetch(`${base}/oauth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': xff },
          body: JSON.stringify({ redirect_uris: [REDIRECT_URI] }),
        });
      // 5 requests from 9.9.9.9 fill that bucket only.
      for (let i = 0; i < 5; i += 1) expect((await register('9.9.9.9')).status).toBe(201);
      expect((await register('9.9.9.9')).status).toBe(429);
      // A DIFFERENT proxied client (8.8.8.8) has its own bucket — not throttled.
      expect((await register('8.8.8.8')).status).toBe(201);
      // Non-IP junk in the header cannot mint buckets: every junk value falls
      // back to the SAME single socket-address bucket (5 allowed, then 429).
      for (let i = 0; i < 5; i += 1) expect((await register(`spoofed-${i}`)).status).toBe(201);
      expect((await register('spoofed-final')).status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('hops=0 (default) ignores the header entirely — one shared socket bucket', async () => {
    const server = await boot('0');
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('no port');
    }
    const base = `http://127.0.0.1:${address.port}`;
    try {
      // Alternating spoofed XFF values must all land in the single socket-IP
      // bucket: the 6th request throttles regardless of the header.
      const register = (xff: string) =>
        fetch(`${base}/oauth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': xff },
          body: JSON.stringify({ redirect_uris: [REDIRECT_URI] }),
        });
      const responses = [await register('1.1.1.1'), await register('2.2.2.2'), await register('3.3.3.3'), await register('4.4.4.4'), await register('5.5.5.5')];
      expect(responses.every((r) => r.status === 201)).toBe(true);
      expect((await register('6.6.6.6')).status).toBe(429); // spoofing did not mint a fresh bucket
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

// ---------------------------------------------------------------------------
// T-010 (MED-005) — discovery manifest add never wipes a corrupt manifest
// ---------------------------------------------------------------------------
describe('T-010 (MED-005) — discovery manifest add fail-safe', () => {
  const ADD_FLAGS = [
    'manifest',
    'add',
    '--tool-name',
    'google_translate_list_languages_test',
    '--api',
    'translate',
    '--version',
    'v3',
    '--method-id',
    'translate.languages.list',
    '--http-method',
    'GET',
    '--root-url',
    'https://translation.googleapis.com/',
    '--path',
    'v3/languages',
  ];

  it('aborts on a corrupt manifest instead of silently wiping it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'v071-manifest-'));
    const manifestPath = join(dir, 'discovery-approved.json');
    const corrupt = '{"version":1,"entries":[{broken json';
    await writeFile(manifestPath, corrupt, 'utf8');
    const previous = process.env.DISCOVERY_APPROVED_MANIFEST;
    process.env.DISCOVERY_APPROVED_MANIFEST = manifestPath;
    try {
      await expect(runDiscoveryCli(ADD_FLAGS)).rejects.toThrow(/Cannot parse the existing manifest/);
      // The corrupt file is byte-identical — never overwritten.
      expect(await readFile(manifestPath, 'utf8')).toBe(corrupt);
    } finally {
      if (previous === undefined) delete process.env.DISCOVERY_APPROVED_MANIFEST;
      else process.env.DISCOVERY_APPROVED_MANIFEST = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('still starts fresh when the manifest is missing (ENOENT)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'v071-manifest-enoent-'));
    const manifestPath = join(dir, 'discovery-approved.json');
    const previous = process.env.DISCOVERY_APPROVED_MANIFEST;
    process.env.DISCOVERY_APPROVED_MANIFEST = manifestPath;
    try {
      await runDiscoveryCli(ADD_FLAGS);
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
        version: number;
        entries: Array<{ toolName: string }>;
      };
      expect(manifest.version).toBe(1);
      expect(manifest.entries.map((e) => e.toolName)).toEqual(['google_translate_list_languages_test']);
    } finally {
      if (previous === undefined) delete process.env.DISCOVERY_APPROVED_MANIFEST;
      else process.env.DISCOVERY_APPROVED_MANIFEST = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// T-007 (MED-007) — SERVER_VERSION parity with package.json
// ---------------------------------------------------------------------------
describe('T-007 (MED-007) — version parity', () => {
  it('SERVER_VERSION equals the package.json version', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(SERVER_VERSION).toBe(pkg.version);
    expect(SERVER_VERSION).toBe('0.9.0');
  });
});

// ---------------------------------------------------------------------------
// LOW-002 / T-014 — HTTP 501 is never retryable
// ---------------------------------------------------------------------------
describe('LOW-002 — upstream 501 is not retryable', () => {
  const ctx = {
    accountId: 'default',
    requestId: 'r',
    logger,
    confirmed: true,
    abortSignal: new AbortController().signal,
    getAuthClient: async () => ({}) as never,
    apiKey: 'maps-api-key-1234567890abcdef',
  } as unknown as ExecutionContext;

  it('maps 501 → not retryable while 500/429 stay retryable', async () => {
    for (const [status, retryable] of [
      [501, false],
      [500, true],
      [429, true],
    ] as const) {
      const mod = createMapsModule((async () => new Response('upstream unavailable', { status })) as unknown as typeof fetch);
      const tool = mod.tools.find((t) => t.name === 'google_maps_geocode')!;
      const err = await tool.handler({ address: 'Google HQ' }, ctx).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(McpPlatformError);
      // retryable is a top-level McpPlatformError property (the third ctor
      // argument is an options bag, not a `details` payload).
      expect((err as McpPlatformError).retryable).toBe(retryable);
    }
  });

  it('LOW-001: the Maps API key rides the X-Goog-Api-Key header — never the URL', async () => {
    const seen: Array<{ url: URL; headers: unknown }> = [];
    const mod = createMapsModule(
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.push({ url: new URL(String(input)), headers: init?.headers });
        return new Response(JSON.stringify({ status: 'OK', results: [] }), {
          headers: { 'content-type': 'application/json' },
        });
      }) as unknown as typeof fetch,
    );
    const tool = mod.tools.find((t) => t.name === 'google_maps_geocode')!;
    await tool.handler({ address: 'Google HQ' }, ctx);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url.searchParams.has('key')).toBe(false);
    expect(seen[0]?.headers).toMatchObject({ 'X-Goog-Api-Key': 'maps-api-key-1234567890abcdef' });
  });
});

// ---------------------------------------------------------------------------
// LOW-006 — McpTaskManager cap + clear
// ---------------------------------------------------------------------------
describe('LOW-006 — McpTaskManager stays bounded', () => {
  it('caps tracked task handles at 5 000 and clear() empties the map', () => {
    const tasks = new McpTaskManager(logger);
    const lroTool = { name: 'google_vertex_create_batch_prediction_job' } as unknown as ToolDefinition<any>;
    for (let i = 0; i < 5_001; i += 1) {
      tasks.onCreateResult(lroTool, 'default', { job: `projects/p/locations/l/batchPredictionJobs/${i}` });
    }
    expect(tasks.list().count).toBe(5_000); // one eviction, never unbounded growth
    tasks.clear();
    expect(tasks.list().count).toBe(0);
  });
});
