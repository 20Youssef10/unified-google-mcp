import { describe, expect, it, vi } from 'vitest';
import { createHash, createSign, generateKeyPairSync, scryptSync, createCipheriv, randomBytes, type KeyObject } from 'node:crypto';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { createLogger } from '../src/logging/logger.js';
import { McpPlatformError } from '../src/engine/errors.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { AuditSink, CircuitBreaker, IdempotencyStore, MetricsCollector, exportMetricsOtlp } from '../src/engine/reliability.js';
import { createSharedPlatform } from '../src/server/create-server.js';
import { loadConfig } from '../src/config/env.js';
import { McpTaskManager, registerMcpTasksExtension } from '../src/server/tasks.js';
import { ToolPolicyFile } from '../src/security/tool-policy-file.js';
import { OAuthAuthorizationServer } from '../src/auth/authorization-server.js';
import { InMemoryOAuthStateStore, FileOAuthStateStore } from '../src/auth/oauth-state-store.js';
import { fetchCimdDocument, isCimdUrl, isPrivateOrReservedAddress, MAX_CIMD_CACHE } from '../src/auth/as-cimd.js';
import { aliasForClient, legacyAliasForClient } from '../src/auth/as-common.js';
import { verifySoftwareStatement } from '../src/auth/as-common.js';
import { EncryptedFileTokenStore } from '../src/auth/encrypted-token-store.js';
import type { StoredTokenBundle } from '../src/auth/types.js';
import { encryptJsonToEnvelope, decryptEnvelopeToJson, type EncryptedEnvelope } from '../src/auth/crypto-envelope.js';
import { withAdvisoryFileLock } from '../src/auth/file-lock.js';
import { MAX_UPSTREAM_BODY_BYTES, readJsonCapped, readTextCapped, readTextCappedStrict, resourcePath } from '../src/integrations/rest-helpers.js';
import { createDiscoveryMetaModule, buildSafeDiscoveryUrl } from '../src/discovery/discovery-engine.js';
import { createGooglePlatformsModule } from '../src/integrations/platforms/google-platforms.js';
import { buildRawMime } from '../src/integrations/workspace/mail-mime.js';
import { consumeSseChunks, MAX_SSE_BUFFER_CHARS } from '../src/integrations/ai/sse.js';
import type { ExecutionContext, GoogleAuthClient, IntegrationModule, ToolDefinition } from '../src/integrations/types.js';

const logger = createLogger({ level: 'silent' });
const CODE_VERIFIER = 'v'.repeat(48);
const CODE_CHALLENGE = createHash('sha256').update(CODE_VERIFIER, 'ascii').digest('base64url');
const CLIENT_STATE = 'client-state-1234567890';

function makeAS(extra: Record<string, unknown> = {}) {
  return new OAuthAuthorizationServer({
    baseUrl: 'http://127.0.0.1:8080',
    mcpResourceUrl: 'http://127.0.0.1:8080/mcp',
    googleScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    accessTokenTtlSeconds: 3600,
    logger,
    googleRelay: {
      createAuthorizationUrl: async (_scopes: readonly string[], state: string) => ({
        url: `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
        codeVerifier: 'google-verifier-1',
      }),
      exchangeCode: async () => ({}),
    },
    ...extra,
  });
}

function registerDcr(server: OAuthAuthorizationServer): { clientId: string; registrationToken: string } {
  const response = server.registerClient({ redirect_uris: ['https://client.example/callback'], client_name: 'Test Client' });
  const json = response.json as Record<string, string>;
  return { clientId: json.client_id!, registrationToken: json.registration_access_token ?? '' };
}

async function driveToCode(server: OAuthAuthorizationServer, clientId: string, redirectUri = 'https://client.example/callback'): Promise<string> {
  const authorize = await server.authorize(
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      state: CLIENT_STATE,
      code_challenge: CODE_CHALLENGE,
      code_challenge_method: 'S256',
      resource: 'http://127.0.0.1:8080/mcp',
    }),
  );
  expect(authorize.status).toBe(302);
  const googleState = new URL(authorize.redirectUrl!).searchParams.get('state')!;
  const callback = await server.googleCallback(new URLSearchParams({ state: googleState, code: 'google-code-1' }));
  expect(callback.status).toBe(302);
  return new URL(callback.redirectUrl!).searchParams.get('code')!;
}

function exchangeCode(server: OAuthAuthorizationServer, clientId: string, code: string, redirectUri = 'https://client.example/callback') {
  return server.token(
    { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: CODE_VERIFIER, resource: 'http://127.0.0.1:8080/mcp' },
    { clientId, clientSecret: undefined },
  );
}

function signJws(header: Record<string, unknown>, payload: unknown, privateKey: KeyObject, alg: 'RS256' | 'ES256'): string {
  const head = Buffer.from(JSON.stringify({ alg, ...header })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = createSign(alg === 'RS256' ? 'RSA-SHA256' : 'SHA256');
  signer.update(`${head}.${body}`);
  const sig = alg === 'RS256'
    ? signer.sign(privateKey, 'base64url')
    : signer.sign({ key: privateKey, dsaEncoding: 'ieee-p1363' }, 'base64url');
  return `${head}.${body}.${sig}`;
}

function jsonResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function cimdDoc(clientId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    client_id: clientId,
    client_name: 'CIMD Test Client',
    redirect_uris: ['https://client.example/callback'],
    ...extra,
  };
}

function makeEngine(options: {
  handler?: ToolDefinition['handler'];
  breaker?: CircuitBreaker;
  auditSink?: AuditSink;
  policyFile?: ToolPolicyFile;
} = {}): ExecutionEngine {
  const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: false } });
  const tool: ToolDefinition = {
    name: 'google_test_echo',
    service: 'test_service',
    title: 'Test Echo',
    description: 'Test tool.',
    inputSchema: z.object({}),
    requiredScopes: [],
    riskLevel: 'read',
    tier: 'core',
    handler: options.handler ?? (async () => ({ ok: true })),
  };
  const mod: IntegrationModule = {
    id: 'test',
    category: 'meta',
    displayName: 'Test',
    mode: 'direct_rest',
    requiredScopes: [],
    tools: [tool],
  };
  registry.registerModule(mod);
  return new ExecutionEngine({
    registry,
    logger,
    getAuthClient: async () => ({ getAccessToken: async () => ({ token: 't' }) }) as unknown as GoogleAuthClient,
    ...(options.breaker ? { circuitBreaker: options.breaker } : {}),
    ...(options.auditSink ? { auditSink: options.auditSink } : {}),
    ...(options.policyFile ? { policyFile: options.policyFile } : {}),
  });
}

describe('v1.0.4 audit — CIMD SSRF / size cap / cache (HIGH-1)', () => {
  it('classifies private, loopback, link-local, CGNAT, multicast, reserved and mapped IPv6 addresses', () => {
    for (const addr of [
      '127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
      '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '::1', '::', 'fc00::1', 'fe80::1',
      '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'ff02::1', '2001:db8::1',
    ]) {
      expect(isPrivateOrReservedAddress(addr), addr).toBe(true);
    }
    for (const addr of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111']) {
      expect(isPrivateOrReservedAddress(addr), addr).toBe(false);
    }
  });

  it('rejects loopback/localhost/private CIMD URLs before any fetch', () => {
    expect(isCimdUrl('https://127.0.0.1:8443/meta')).toBe(false);
    expect(isCimdUrl('https://[::1]/meta')).toBe(false);
    expect(isCimdUrl('https://localhost/meta')).toBe(false);
    expect(isCimdUrl('https://2130706433/meta')).toBe(false); // normalised to 127.0.0.1
    expect(isCimdUrl('https://client.example/client.json')).toBe(true);
  });

  it('rejects DNS answers containing any private address before calling fetch', async () => {
    const cimdFetch = vi.fn();
    const url = 'https://cimd.example/client.json';
    const res = await fetchCimdDocument(url, {
      cimdFetch: cimdFetch as unknown as typeof fetch,
      clock: () => 1000,
      cache: new Map(),
      lookupAll: async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.7', family: 4 }],
    });
    expect('error' in res && res.error).toMatch(/private|loopback|link-local|reserved/i);
    expect(cimdFetch).not.toHaveBeenCalled();
  });

  it('rejects chunked bodies over 64 kB without relying on content-length', async () => {
    const url = 'https://cimd.example/oversized.json';
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"client_id":"x"'));
        controller.enqueue(new Uint8Array(70_000).fill(0x61));
        controller.close();
      },
    });
    const res = await fetchCimdDocument(url, {
      cimdFetch: (async () => new Response(body, { status: 200 })) as unknown as typeof fetch,
      clock: () => 1000,
      cache: new Map(),
    });
    expect('error' in res && res.error).toMatch(/64 kB/);
  });

  it('caps the CIMD cache and does not retain max-age=0 documents', async () => {
    const cache = new Map<string, { doc: Record<string, unknown>; expiresAt: number }>();
    const fetchFor = (url: string, headers: Record<string, string> = {}) =>
      (async () => jsonResponse(cimdDoc(url), { 'cache-control': 'max-age=60', ...headers })) as unknown as typeof fetch;
    for (let i = 0; i < 5; i += 1) {
      const url = `https://cimd${i}.example/client.json`;
      const result = await fetchCimdDocument(url, { cimdFetch: fetchFor(url), clock: () => 1000, cache, maxCacheEntries: 2 });
      expect('doc' in result).toBe(true);
    }
    expect(cache.size).toBe(2);
    expect(cache.has('https://cimd0.example/client.json')).toBe(false);

    const zeroUrl = 'https://zero.example/client.json';
    const zero = await fetchCimdDocument(zeroUrl, {
      cimdFetch: fetchFor(zeroUrl, { 'cache-control': 'max-age=0' }),
      clock: () => 1000,
      cache,
      maxCacheEntries: 2,
    });
    expect('doc' in zero).toBe(true);
    expect(cache.has(zeroUrl)).toBe(false);
    expect(MAX_CIMD_CACHE).toBe(1000);
  });

  it('sweeps expired CIMD cache entries on the OAuth server', () => {
    const server = makeAS();
    const internal = server as unknown as {
      cimdCache: Map<string, { doc: Record<string, unknown>; expiresAt: number }>;
      sweep: () => void;
    };
    internal.cimdCache.set('https://expired.example/client.json', { doc: {}, expiresAt: 0 });
    internal.sweep();
    expect(internal.cimdCache.size).toBe(0);
  });
});

describe('v1.0.4 audit — software statements, URL CIMD onboarding, JWS checks (HIGH-2, BUG-1, MEDIUM-3)', () => {
  it('applies verified software_statement claims at authorize time instead of outer redirect_uris', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const trustedJwks = { keys: [publicKey.export({ format: 'jwk' })] };
    const clientUrl = 'https://client.example/client.json';
    const jws = signJws({}, { client_id: clientUrl, redirect_uris: ['https://signed.example/cb'], client_name: 'Signed' }, privateKey, 'RS256');
    const cimdFetch = (async () => jsonResponse(cimdDoc(clientUrl, {
      redirect_uris: ['https://evil.example/cb'],
      client_name: 'Evil Outer',
      software_statement: jws,
    }))) as unknown as typeof fetch;
    const server = makeAS({ cimdFetch, softwareStatementJwks: trustedJwks });
    const base = {
      client_id: clientUrl,
      response_type: 'code',
      state: CLIENT_STATE,
      code_challenge: CODE_CHALLENGE,
      code_challenge_method: 'S256',
      resource: 'http://127.0.0.1:8080/mcp',
    };
    const evil = await server.authorize(new URLSearchParams({ ...base, redirect_uri: 'https://evil.example/cb' }));
    expect(evil.status).toBe(400);
    const signed = await server.authorize(new URLSearchParams({ ...base, redirect_uri: 'https://signed.example/cb' }));
    expect(signed.status).toBe(302);
  });

  it('rejects an unverified software_statement at authorize time even when signed statements are optional', async () => {
    const clientUrl = 'https://client.example/client.json';
    const jws = signJws({}, { redirect_uris: ['https://signed.example/cb'] }, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey, 'RS256');
    const cimdFetch = (async () => jsonResponse(cimdDoc(clientUrl, { software_statement: jws }))) as unknown as typeof fetch;
    const server = makeAS({ cimdFetch, requireSignedStatements: false });
    const res = await server.authorize(
      new URLSearchParams({
        client_id: clientUrl,
        redirect_uri: 'https://client.example/callback',
        response_type: 'code',
        state: CLIENT_STATE,
        code_challenge: CODE_CHALLENGE,
        code_challenge_method: 'S256',
        resource: 'http://127.0.0.1:8080/mcp',
      }),
    );
    expect(res.status).toBe(400);
  });

  it('registers a URL-shaped CIMD client_id via POST /oauth/client-metadata (BUG-1)', async () => {
    const clientUrl = 'https://client.example/client.json';
    const cimdFetch = (async () => jsonResponse(cimdDoc(clientUrl))) as unknown as typeof fetch;
    const server = makeAS({ cimdFetch });
    const res = await server.registerClientMetadata({ client_id: clientUrl });
    expect(res.status).toBe(201);
    const json = res.json as Record<string, unknown>;
    expect(json.client_id).toBe(clientUrl);
    expect(String(json.client_metadata_uri)).toContain(encodeURIComponent(clientUrl));
  });

  it('enforces ES256 P-256 crv and kid matching (MEDIUM-3)', () => {
    const p256 = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    const jwk256 = { ...(p256.publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'key-256' };
    const jwk384 = { ...(p384.publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'key-384' };
    const payload = { redirect_uris: ['https://client.example/cb'] };
    const good = signJws({ kid: 'key-256' }, payload, p256.privateKey, 'ES256');
    expect(verifySoftwareStatement(good, { keys: [jwk384, jwk256] }).ok).toBe(true);
    expect(verifySoftwareStatement(good, { keys: [jwk256], }, () => Date.now()).ok).toBe(true);

    const wrongKid = signJws({ kid: 'key-other' }, payload, p256.privateKey, 'ES256');
    expect(verifySoftwareStatement(wrongKid, { keys: [jwk256] }).ok).toBe(false);

    const p384Signed = signJws({ kid: 'key-384' }, payload, p384.privateKey, 'ES256');
    expect(verifySoftwareStatement(p384Signed, { keys: [jwk384] }).ok).toBe(false);

    const nullPayload = signJws({}, null, p256.privateKey, 'ES256');
    const nullCheck = verifySoftwareStatement(nullPayload, { keys: [jwk256] });
    expect(nullCheck.ok).toBe(false);
  });
});

describe('v1.0.4 audit — circuit breaker, policy reload, shutdown, SSE, idempotency, OTLP', () => {
  it('circuit-open rejections do not extend the outage window (BUG-2)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    try {
      let calls = 0;
      let fail = true;
      const engine = makeEngine({
        breaker: new CircuitBreaker({ failureThreshold: 2, cooldownMs: 10_000 }),
        handler: async () => {
          calls += 1;
          if (fail) throw new McpPlatformError('UPSTREAM_ERROR', 'upstream down', { retryable: false });
          return { ok: true };
        },
      });
      await expect(engine.execute({ toolName: 'google_test_echo', rawArgs: {} })).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
      await expect(engine.execute({ toolName: 'google_test_echo', rawArgs: {} })).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
      const callsAtOpen = calls;
      // While open, rejections must not count as new failures.
      await expect(engine.execute({ toolName: 'google_test_echo', rawArgs: {} })).rejects.toThrow(/Circuit breaker open/);
      vi.setSystemTime(Date.now() + 6_000);
      for (let i = 0; i < 5; i += 1) {
        await expect(engine.execute({ toolName: 'google_test_echo', rawArgs: {} })).rejects.toThrow(/Circuit breaker open/);
      }
      expect(calls).toBe(callsAtOpen);
      // Past the ORIGINAL cooldown (but before an erroneously extended one), half-open succeeds.
      vi.setSystemTime(Date.now() + 4_001);
      fail = false;
      const result = await engine.execute({ toolName: 'google_test_echo', rawArgs: {} });
      expect(result.ok).toBe(true);
      expect(calls).toBe(callsAtOpen + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ToolPolicyFile hot-reloads after atomic rename (BUG-3)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'policy-reload-'));
    const policyPath = join(dir, 'policy.json');
    writeFileSync(policyPath, JSON.stringify({ tools: {} }), 'utf8');
    const pf = new ToolPolicyFile(policyPath);
    try {
      const tmp = join(dir, 'policy.json.tmp');
      writeFileSync(tmp, JSON.stringify({ tools: { google_test_echo: { effect: 'deny' } } }), 'utf8');
      renameSync(tmp, policyPath);
      let applied = false;
      for (let i = 0; i < 60; i += 1) {
        if (pf.current().google_test_echo?.effect === 'deny') {
          applied = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(applied).toBe(true);
    } finally {
      pf.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('SharedPlatform.close flushes audit records and is idempotent (BUG-4)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'shared-close-'));
    const auditPath = join(dir, 'audit.jsonl');
    const policyPath = join(dir, 'policy.json');
    writeFileSync(policyPath, JSON.stringify({ tools: {} }), 'utf8');
    try {
      const shared = createSharedPlatform({
        config: loadConfig({
          READ_ONLY: 'true',
          MCP_PROXY_ENABLED: 'false',
          MCP_AUDIT_SINK_PATH: auditPath,
          MCP_POLICY_FILE: policyPath,
        }),
        logger,
      });
      const internal = shared.engine as unknown as { auditSink?: AuditSink };
      internal.auditSink?.write({ event: 'test_audit', status: 'ok' });
      await shared.close();
      await shared.close();
      expect(await readFile(auditPath, 'utf8')).toContain('test_audit');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('SSE parser flushes trailing frames, releases reader locks, and caps buffering (BUG-6)', async () => {
    const encoder = new TextEncoder();
    const text = 'data: {"candidates":[{"content":{"parts":[{"text":"مرحبا"}]}}]}';
    const bytes = encoder.encode(text);
    const split = 40; // splits inside the multibyte Arabic text
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.subarray(0, split));
        c.enqueue(bytes.subarray(split));
        c.close();
      },
    });
    const chunks = await consumeSseChunks(body, () => undefined);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.candidates?.[0]?.content?.parts?.[0]?.text).toBe('مرحبا');
    expect(body.locked).toBe(false);

    const errorBody = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode('data: {"candidates":[]}\n\n'));
        c.close();
      },
    });
    await expect(consumeSseChunks(errorBody, () => { throw new Error('callback boom'); })).rejects.toThrow('callback boom');
    expect(errorBody.locked).toBe(false);

    const huge = 'x'.repeat(MAX_SSE_BUFFER_CHARS + 10);
    const hugeBody = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode(huge));
        c.close();
      },
    });
    await expect(consumeSseChunks(hugeBody, () => undefined)).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(hugeBody.locked).toBe(false);
  });

  it('IdempotencyStore purges expired entries before active ones and preserves overwrites (BUG-9)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    try {
      const store = new IdempotencyStore(100, 2);
      store.set('a', 1);
      store.set('b', 2);
      vi.setSystemTime(1_000_150);
      store.set('c', 3);
      expect(store.get('c')).toBe(3);
      expect(store.get('a')).toBeUndefined();

      const store2 = new IdempotencyStore(1000, 2);
      store2.set('a', 1);
      store2.set('b', 2);
      store2.set('a', 9);
      expect(store2.get('a')).toBe(9);
      expect(store2.get('b')).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('OTLP export includes duration metrics and startTimeUnixNano without precision loss (BUG-8)', async () => {
    const collector = new MetricsCollector();
    collector.observe('google_test_echo', 'ok', 12.5);
    collector.observe('google_test_echo', 'error', 7.5);
    let body: Record<string, unknown> | undefined;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      expect(await exportMetricsOtlp('https://otlp.example/v1/metrics', collector)).toBe(true);
      expect(fetchMock).toHaveBeenCalledOnce();
      const payload = body as {
        resourceMetrics: Array<{ scopeMetrics: Array<{ metrics: Array<{ name: string; unit?: string; sum?: { dataPoints: Array<Record<string, unknown>> } }> }> }>;
      };
      const metrics = payload.resourceMetrics[0]!.scopeMetrics[0]!.metrics;
      const calls = metrics.find((m) => m.name === 'mcp_tool_calls_total')!;
      const durations = metrics.find((m) => m.name === 'mcp_tool_duration_ms_sum')!;
      expect(calls.sum?.dataPoints).toHaveLength(2);
      expect(durations.unit).toBe('ms');
      const first = calls.sum!.dataPoints[0]!;
      expect(String(first.startTimeUnixNano)).toMatch(/^\d+$/);
      expect(BigInt(String(first.startTimeUnixNano))).toBeGreaterThan(1_000_000_000_000_000_000n);
      expect(durations.sum?.dataPoints.map((p) => p.asDouble)).toEqual([7.5, 12.5]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('AuditSink bounds buffered records and counts drops (ops gap 3)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audit-cap-'));
    const auditPath = join(dir, 'audit.jsonl');
    try {
      const sink = new AuditSink(auditPath, 2);
      sink.write({ n: 1 });
      sink.write({ n: 2 });
      sink.write({ n: 3 });
      expect(sink.droppedCount).toBe(1);
      await sink.flush();
      const lines = (await readFile(auditPath, 'utf8')).trim().split('\n');
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain('"n":2');
      expect(lines[1]).toContain('"n":3');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('v1.0.4 audit — API key headers, logger redaction, body caps, resource paths, MIME, discovery URL', () => {
  const authClient = { getRequestHeaders: async () => new Headers({ Authorization: 'Bearer oauth-token' }) } as unknown as GoogleAuthClient;
  function ctx(): ExecutionContext {
    return {
      accountId: 'default',
      requestId: 'req-1',
      logger,
      confirmed: false,
      abortSignal: new AbortController().signal,
      getAuthClient: async () => authClient,
      apiKey: 'test-api-key',
    };
  }

  it('uses X-Goog-Api-Key for Aerial View/Map Tiles/Isochrones and OAuth for Route Optimization (MEDIUM-1)', async () => {
    const calls: Array<{ url: URL; init: RequestInit }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ url, init: init ?? {} });
      return jsonResponse({ ok: true });
    });
    const mod = createGooglePlatformsModule(fetchMock as unknown as typeof fetch);
    const tool = (name: string) => mod.tools.find((t) => t.name === name)!;

    await tool('google_maps_aerial_lookup_video_metadata').handler({ address: 'London' }, ctx());
    await tool('google_maps_aerial_render_video').handler({ address: 'London' }, ctx());
    await tool('google_maps_tiles_create_session').handler({ mapType: 'roadmap', language: 'en-US', region: 'US' }, ctx());
    await tool('google_maps_isochrones_generate').handler({ location: { latitude: 1, longitude: 2 }, travelMode: 'DRIVE', travelTime: '900s' }, ctx());

    for (const call of calls) {
      expect(call.url.searchParams.get('key')).toBeNull();
      expect(new Headers(call.init.headers).get('x-goog-api-key')).toBe('test-api-key');
    }

    calls.length = 0;
    const optimize = tool('google_maps_optimize_tours');
    expect(optimize.requiredScopes).toContain('https://www.googleapis.com/auth/cloud-platform');
    await optimize.handler({ project: 'test-project', model: {} }, ctx());
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.searchParams.get('key')).toBeNull();
    expect(new Headers(calls[0]!.init.headers).get('authorization')).toBe('Bearer oauth-token');
  });

  it('redacts x-goog-api-key and registration tokens at top level and nested paths (MEDIUM-2)', () => {
    const lines: string[] = [];
    const testLogger = createLogger({ level: 'info', destination: { write: (msg: string) => { lines.push(msg); } } as never });
    testLogger.info(
      {
        'x-goog-api-key': 'secret-top',
        headers: { 'x-goog-api-key': 'secret-h', 'x-api-key': 'secret-a' },
        req: { headers: { 'x-goog-api-key': 'secret-req' } },
        nested: { 'x-goog-api-key': 'secret-nested', registration_access_token: 'secret-reg', registrationAccessToken: 'secret-reg2' },
      },
      'redaction test',
    );
    const out = lines.join('');
    for (const secret of ['secret-top', 'secret-h', 'secret-a', 'secret-req', 'secret-nested', 'secret-reg', 'secret-reg2']) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[REDACTED]');
  });

  it('caps bodies by bytes and rejects oversized JSON/text responses (LOW-4, INFO-2)', async () => {
    expect(() => resourcePath('projects/p1/locations/us', 'name')).not.toThrow();
    for (const bad of ['../etc', '/leading', '//evil.example/x', 'a\\b', 'a?b', 'a#b']) {
      expect(() => resourcePath(bad, 'name'), bad).toThrow();
    }
    const multibyte = 'مرحبا'.repeat(100); // 1000+ UTF-8 bytes
    const text = await readTextCapped(new Response(multibyte), 20);
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(20);

    const big = new Response(new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(100).fill(0x61));
        c.close();
      },
    }));
    await expect(readTextCappedStrict(big, 50, 'Test body')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    const oversizedJson = new Response(JSON.stringify({ data: 'x'.repeat(200) }), { status: 200 });
    await expect(readJsonCapped(oversizedJson, 50, 'Test JSON')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(MAX_UPSTREAM_BODY_BYTES).toBe(10 * 1024 * 1024);

    const meta = createDiscoveryMetaModule({
      fetchFn: (async () => new Response('not json', { status: 200 })) as unknown as typeof fetch,
    });
    const discover = meta.tools.find((t) => t.name === 'google_meta_discover_apis')!;
    await expect(discover.handler({ preferredOnly: true, limit: 1 }, ctx())).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });

  it('preserves Discovery rootUrl path prefixes and rejects unsafe params (BUG-12)', () => {
    const entry = {
      toolName: 'google_test_tool',
      apiName: 'test',
      version: 'v1',
      methodId: 'test.get',
      httpMethod: 'GET' as const,
      rootUrl: 'https://test.googleapis.com/api',
      pathTemplate: 'v1/items/{name}',
      requiredScopes: [],
      riskLevel: 'read' as const,
    };
    expect(buildSafeDiscoveryUrl(entry, { name: 'item1' })).toBe('https://test.googleapis.com/api/v1/items/item1');
    expect(() => buildSafeDiscoveryUrl(entry, { name: '../escape' })).toThrow();
  });

  it('encodes non-ASCII subjects with RFC 2047 without splitting UTF-8 code points (BUG-13)', () => {
    const subject = 'مرحبا بالعالم — ' + '😀'.repeat(30);
    const mime = buildRawMime({ to: 'user@example.com', subject, body: 'body' });
    const headerBlock = mime.split('\r\n\r\n')[0]!;
    expect(headerBlock).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect([...headerBlock].every((ch) => ch === '\r' || ch === '\n' || (ch >= ' ' && ch <= '~'))).toBe(true);
    const subjectLine = headerBlock.split('\r\n').find((l) => l.startsWith('Subject: '))!.slice('Subject: '.length);
    const words = subjectLine.split(' ');
    for (const w of words) expect(w.length).toBeLessThanOrEqual(75);
    const decoded = words.map((w) => {
      const m = /^=\?UTF-8\?B\?(.*)\?=$/.exec(w);
      expect(m).not.toBeNull();
      return Buffer.from(m![1]!, 'base64').toString('utf8');
    }).join('');
    expect(decoded).toBe(subject);
    expect(buildRawMime({ to: 'user@example.com', subject: 'Plain ASCII', body: 'body' })).toContain('Subject: Plain ASCII');
  });
});

describe('v1.0.4 audit — file locks, envelope v2, corrupt store, rotated persistence, tasks/cancel', () => {
  it('serialises concurrent read-modify-write transactions and recovers stale locks (LOW-2)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'advisory-lock-'));
    const target = join(dir, 'state.json');
    try {
      await writeFile(target, '0', 'utf8');
      let concurrent = 0;
      let maxConcurrent = 0;
      const bump = async () => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        const current = Number(await readFile(target, 'utf8'));
        await new Promise((r) => setTimeout(r, 15));
        await writeFile(target, String(current + 1), 'utf8');
        concurrent -= 1;
      };
      await Promise.all([
        withAdvisoryFileLock(target, bump),
        withAdvisoryFileLock(target, bump),
      ]);
      expect(Number(await readFile(target, 'utf8'))).toBe(2);
      expect(maxConcurrent).toBe(1);

      // Stale lock from a dead PID is recovered quickly.
      await writeFile(`${target}.lock`, JSON.stringify({ token: 'dead', pid: 2_147_000_000, createdAt: Date.now() - 10_000 }), 'utf8');
      const result = await withAdvisoryFileLock(target, async () => 'recovered', { timeoutMs: 1_000, staleMs: 60_000 });
      expect(result).toBe('recovered');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('writes v2 envelopes (N=32768), decrypts legacy v1, zeroes/validates KDF params, and rejects corrupt payloads (LOW-3, BUG-10)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'envelope-v2-'));
    const storePath = join(dir, 'tokens.enc.json');
    const masterKey = 'a-very-strong-master-key-0123456789';
    const aad = Buffer.from('google-ecosystem-mcp-token-store-v1', 'utf8');
    try {
      const store = new EncryptedFileTokenStore(storePath, masterKey);
      const bundle = (accountId: string, accessToken: string): StoredTokenBundle => ({
        accountId,
        accessToken,
        refreshToken: 'r',
        scopes: [],
        updatedAt: new Date().toISOString(),
      });
      await store.set('default', bundle('default', 'a'));
      const envelope = JSON.parse(await readFile(storePath, 'utf8')) as EncryptedEnvelope;
      expect(envelope.v).toBe(2);
      expect(envelope.n).toBe(32768);
      expect(await store.get('default')).toMatchObject({ accessToken: 'a' });

      // Legacy v1 envelope (N=16384) remains decryptable.
      const salt = randomBytes(16);
      const iv = randomBytes(12);
      const legacyKey = scryptSync(masterKey, salt, 32, { N: 16384, r: 8, p: 1 });
      const cipher = createCipheriv('aes-256-gcm', legacyKey, iv);
      cipher.setAAD(aad);
      const legacyPlain = Buffer.from(JSON.stringify({ legacy: { accessToken: 'old', refreshToken: 'oldr', expiresAt: Date.now() + 60_000 } }), 'utf8');
      const legacyCiphertext = Buffer.concat([cipher.update(legacyPlain), cipher.final()]);
      const legacyEnvelope: EncryptedEnvelope = {
        v: 1,
        salt: salt.toString('base64'),
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: legacyCiphertext.toString('base64'),
      };
      await writeFile(storePath, JSON.stringify(legacyEnvelope), 'utf8');
      expect(await store.get('legacy')).toMatchObject({ accessToken: 'old' });

      // Malicious/invalid KDF parameter is rejected before scrypt runs.
      const badN: EncryptedEnvelope = { ...legacyEnvelope, v: 2, n: 1_000_000 };
      await expect(decryptEnvelopeToJson(masterKey, aad, badN)).rejects.toThrow(/invalid scrypt parameter/i);

      // Corrupt inner payload (null) fails closed with a clear error, not TypeError.
      const nullEnvelope = await encryptJsonToEnvelope(masterKey, aad, null);
      await writeFile(storePath, JSON.stringify(nullEnvelope), 'utf8');
      await expect(store.get('default')).rejects.toThrow(/Corrupt encrypted token store/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('serialises cross-instance token-store read-modify-write updates (LOW-2)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'token-store-lock-'));
    const storePath = join(dir, 'tokens.enc.json');
    const masterKey = 'a-very-strong-master-key-0123456789';
    const bundle = (accountId: string): StoredTokenBundle => ({
      accountId,
      accessToken: `token-${accountId}`,
      scopes: [],
      updatedAt: new Date().toISOString(),
    });
    try {
      const first = new EncryptedFileTokenStore(storePath, masterKey);
      const second = new EncryptedFileTokenStore(storePath, masterKey);
      await Promise.all([first.set('one', bundle('one')), second.set('two', bundle('two'))]);
      expect(await first.listAccounts()).toEqual(['one', 'two']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('uses 128-bit client aliases and retains legacy alias derivation for cleanup (LOW-1)', () => {
    const clientId = 'cimd-client-01';
    const alias = aliasForClient(clientId);
    const legacy = legacyAliasForClient(clientId);
    expect(alias).toMatch(/^oauth-[0-9a-f]{32}$/);
    expect(legacy).toMatch(/^oauth-[0-9a-f]{12}$/);
    expect(alias.startsWith(legacy)).toBe(true);
    expect(alias).not.toBe(legacy);
  });

  it('persists rotated refresh-token replay markers across restart (BUG-5)', async () => {
    const stateStore = new InMemoryOAuthStateStore();
    const first = makeAS({ stateStore });
    const { clientId } = registerDcr(first);
    const creds = { clientId, clientSecret: undefined };
    const code = await driveToCode(first, clientId);
    const tokenRes = exchangeCode(first, clientId, code);
    expect(tokenRes.status).toBe(200);
    const refreshToken = (tokenRes.json as Record<string, string>).refresh_token!;
    const rotated = first.token(
      { grant_type: 'refresh_token', refresh_token: refreshToken, resource: 'http://127.0.0.1:8080/mcp' },
      creds,
    );
    expect(rotated.status).toBe(200);
    const newAccess = (rotated.json as Record<string, string>).access_token!;
    await first.flush();

    const restarted = makeAS({ stateStore });
    await restarted.init();
    const replay = restarted.token(
      { grant_type: 'refresh_token', refresh_token: refreshToken, resource: 'http://127.0.0.1:8080/mcp' },
      creds,
    );
    expect((replay.json as Record<string, string>).error).toBe('invalid_grant');
    expect(restarted.authenticate(newAccess)).toBeUndefined();
  });

  it('FileOAuthStateStore round-trips with v2 envelope and cross-process lockfile cleanup', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'oauth-state-v2-'));
    const statePath = join(dir, 'state.enc.json');
    try {
      const store = new FileOAuthStateStore(statePath, 'a-very-strong-master-key-0123456789', logger);
      await store.save({
        v: 1,
        savedAt: 1,
        clients: [],
        codes: [],
        accessTokens: [],
        refreshTokens: [],
        rotated: [['a'.repeat(64), { clientId: 'c', accountAlias: 'oauth-' + 'b'.repeat(32), until: 9999999999999 }]],
      });
      const loaded = await store.load();
      expect(loaded?.rotated).toHaveLength(1);
      expect(existsSync(`${statePath}.lock`)).toBe(false);
      const envelope = JSON.parse(await readFile(statePath, 'utf8')) as EncryptedEnvelope;
      expect(envelope.v).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('tasks/cancel fails fast with POLICY_DENIED when READ_ONLY is enabled (ops gap 4)', async () => {
    const handlers = new Map<string, (req: Record<string, unknown>, ctx: unknown) => Promise<unknown>>();
    const fakeServer = {
      server: {
        setRequestHandler: (method: string, _schema: unknown, handler: (req: Record<string, unknown>, ctx: unknown) => Promise<unknown>) => {
          handlers.set(method, handler);
        },
      },
    } as unknown as import('@modelcontextprotocol/server').McpServer;
    const tasks = new McpTaskManager(logger);
    registerMcpTasksExtension(fakeServer, tasks, () => makeEngine(), { isReadOnly: () => true });
    const cancel = handlers.get('tasks/cancel');
    expect(cancel).toBeTypeOf('function');
    await expect(cancel!({ taskId: 'task-1' }, {})).rejects.toMatchObject({
      code: 'POLICY_DENIED',
      message: expect.stringContaining('READ_ONLY=true'),
    });
  });
});
