import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { EncryptedFileTokenStore } from '../src/auth/encrypted-token-store.js';
import type { OAuthStateSnapshot } from '../src/auth/oauth-state-store.js';
import {
  FirestoreOAuthStateStore,
  RedisOAuthStateStore,
  UpstashOAuthStateStore,
} from '../src/auth/distributed-oauth-state-store.js';
import {
  REGIONAL_GOOGLE_MCP_ENDPOINTS,
  resolveRegionalMcpEndpoint,
} from '../src/integrations/mcp-proxy/official-endpoints.js';
import { createProxyModule } from '../src/integrations/mcp-proxy/proxy-module.js';
import { createGooglePlatformsModule } from '../src/integrations/platforms/google-platforms.js';
import { createSharedPlatform, buildMcpServer } from '../src/server/create-server.js';
import { DistributedRateLimiter, UpstashRateLimitStore } from '../src/security/distributed-rate-limiter.js';
import { CLIENT_DEFINITIONS, getClientDefinition, renderClientConfig, resolveClientConfigPath } from '../src/cli/client-configs.js';
import { listClients, runDoctor, runSetup } from '../src/cli/setup.js';
import { SERVER_VERSION } from '../src/version.js';

const logger = createLogger({ level: 'silent' });

function sampleSnapshot(): OAuthStateSnapshot {
  return {
    v: 1,
    savedAt: 1_700_000_000_000,
    clients: [{ clientId: 'c1', redirectUris: ['https://client.example/cb'], grantTypes: ['authorization_code'] }],
    codes: [],
    accessTokens: [['a'.repeat(64), { accountAlias: 'oauth-' + 'b'.repeat(32), clientId: 'c1', scopes: [], expiresAt: 9_999_999_999_999 }]],
    refreshTokens: [],
    rotated: [['c'.repeat(64), { clientId: 'c1', accountAlias: 'oauth-' + 'b'.repeat(32), until: 9_999_999_999_999 }]],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('deferred roadmap — regional Google MCP endpoint resolver', () => {
  it('resolves allowlisted regional services and validates locations', () => {
    expect(resolveRegionalMcpEndpoint('cloudSql', 'us-central1')).toBe('https://sqladmin.us-central1.rep.googleapis.com/mcp');
    expect(resolveRegionalMcpEndpoint('alloydb', 'europe-west1')).toBe('https://alloydb.europe-west1.rep.googleapis.com/mcp');
    expect(resolveRegionalMcpEndpoint('dataflow', 'us-central1')).toBe('https://dataflow.us-central1.rep.googleapis.com/mcp');
    expect(resolveRegionalMcpEndpoint('cxAgentStudio', 'us')).toBe('https://ces.us.rep.googleapis.com/mcp');
    expect(resolveRegionalMcpEndpoint('cxAgentStudio', 'eu')).toBe('https://ces.eu.rep.googleapis.com/mcp');
    expect(resolveRegionalMcpEndpoint('auditmanager', 'europe-west1')).toBe('https://auditmanager.europe-west1.rep.googleapis.com/mcp');
    expect(resolveRegionalMcpEndpoint('securesourcemanager', 'europe-west4')).toBe('https://securesourcemanager.europe-west4.rep.googleapis.com/mcp');
    expect(resolveRegionalMcpEndpoint('vertexGenerate', 'us-central1')).toBe('https://us-central1-aiplatform.googleapis.com/mcp/generate');
    expect(resolveRegionalMcpEndpoint('vertexGenerate', 'us')).toBe('https://aiplatform.us.rep.googleapis.com/mcp/generate');
  });

  it('rejects unknown services, disallowed locations, and Model Armor (not an MCP server)', () => {
    expect(REGIONAL_GOOGLE_MCP_ENDPOINTS.modelarmor).toBeUndefined();
    expect(() => resolveRegionalMcpEndpoint('modelarmor', 'us-central1')).toThrow(/Unknown regional/);
    expect(() => resolveRegionalMcpEndpoint('cxAgentStudio', 'us-central1')).toThrow(/not supported/);
    expect(() => resolveRegionalMcpEndpoint('auditmanager', 'us-east1')).toThrow(/not supported/);
    expect(() => resolveRegionalMcpEndpoint('securesourcemanager', 'europe-west1')).toThrow(/not supported/);
    expect(() => resolveRegionalMcpEndpoint('cloudSql', '../evil')).toThrow(/not supported/);
    expect(() => resolveRegionalMcpEndpoint('cloudSql', 'US-CENTRAL1')).toThrow(/not supported/);
  });

  it('exposes regional templates through google_proxy_list_servers and validates proxy inputs', async () => {
    const mod = createProxyModule();
    const list = mod.tools.find((t) => t.name === 'google_proxy_list_servers')!;
    const data = (await list.handler({}, {} as never)) as { servers: Array<{ key: string }>; regionalServers: Array<{ key: string }> };
    expect(data.servers.length).toBeGreaterThanOrEqual(95);
    expect(data.regionalServers.map((s) => s.key)).toEqual(expect.arrayContaining(['cloudSql', 'alloydb', 'cxAgentStudio', 'dataflow', 'vertexGenerate']));
    const listTools = mod.tools.find((t) => t.name === 'google_proxy_list_tools')!;
    const callTool = mod.tools.find((t) => t.name === 'google_proxy_call_tool')!;
    expect(listTools.inputSchema.safeParse({ server: 'cloudSql', region: 'us-central1' }).success).toBe(true);
    expect(callTool.inputSchema.safeParse({ server: 'dataflow', region: 'us-central1', tool: 't', arguments: {} }).success).toBe(true);
    await expect(listTools.handler({ server: 'dataflow' }, { abortSignal: new AbortController().signal } as never)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
      message: expect.stringContaining('regional-only'),
    });
    await expect(listTools.handler({ server: 'bigquery', region: 'us-central1' }, { abortSignal: new AbortController().signal } as never)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
      message: expect.stringContaining('does not support regional'),
    });
  });
});

describe('deferred roadmap — split platform modules & module manifest', () => {
  it('keeps all 26 curated non-Discovery platform tools after the family split', () => {
    const mod = createGooglePlatformsModule();
    expect(mod.id).toBe('platforms:google');
    expect(mod.tools).toHaveLength(26);
    const services = new Set(mod.tools.map((t) => t.service));
    for (const service of ['photos_picker', 'photos_library', 'maps_route_optimization', 'maps_aerial_view', 'maps_tiles', 'maps_static', 'maps_isochrones', 'model_armor', 'cloud_quotas', 'google_ads', 'admanager']) {
      expect(services.has(service), service).toBe(true);
    }
  });

  it('registers the full default module catalogue through module-manifest', () => {
    const shared = createSharedPlatform({ config: loadConfig({ READ_ONLY: 'false', MCP_PROXY_ENABLED: 'false' }), logger });
    expect(shared.registry.listModules().length).toBeGreaterThanOrEqual(80);
    expect(shared.registry.listModules().some((m) => m.id === 'platforms:google')).toBe(true);
    expect(shared.registry.listModules().some((m) => m.id === 'developer:proxy')).toBe(false);
  });
});

describe('deferred roadmap — distributed OAuth state & rate limiting', () => {
  it('RedisOAuthStateStore encrypts snapshots and fails closed on corrupt data', async () => {
    const store = new Map<string, string>();
    const client = {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => {
        store.set(key, value);
        return 'OK';
      },
    };
    const redis = new RedisOAuthStateStore({ client, masterKey: 'a-very-strong-master-key-0123456789', key: 'test:oauth' });
    const snapshot = sampleSnapshot();
    await redis.save(snapshot);
    const raw = store.get('test:oauth')!;
    expect(raw).not.toContain('c1');
    expect(await redis.load()).toEqual(snapshot);
    store.set('test:oauth', '{not-json');
    await expect(redis.load()).rejects.toThrow(/Corrupt OAuth AS state snapshot/);
    const wrongKey = new RedisOAuthStateStore({ client, masterKey: 'another-strong-master-key-0123456789', key: 'test:oauth' });
    await expect(wrongKey.load()).rejects.toThrow();
  });

  it('UpstashOAuthStateStore speaks the Upstash REST protocol', async () => {
    let saved: string | undefined;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const cmd = JSON.parse(String(init?.body)) as string[];
      if (cmd[0] === 'SET') {
        saved = cmd[2];
        return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
      }
      if (cmd[0] === 'GET') return new Response(JSON.stringify({ result: saved ?? null }), { status: 200 });
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 400 });
    });
    const redis = new UpstashOAuthStateStore({
      restUrl: 'https://example.upstash.io',
      token: 'upstash-token',
      masterKey: 'a-very-strong-master-key-0123456789',
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    const snapshot = sampleSnapshot();
    await redis.save(snapshot);
    expect(saved).toBeTruthy();
    expect(await redis.load()).toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get('authorization')).toBe('Bearer upstash-token');
  });

  it('FirestoreOAuthStateStore reads/writes an encrypted snapshot document over REST', async () => {
    let stored: string | undefined;
    const calls: Array<{ url: string; method: string }> = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), method: String(init?.method ?? 'GET') });
      if (String(init?.method ?? 'GET') === 'GET') {
        if (!stored) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify({ fields: { payload: { stringValue: stored } } }), { status: 200 });
      }
      const body = JSON.parse(String(init?.body)) as { fields?: { payload?: { stringValue?: string } } };
      stored = body.fields?.payload?.stringValue;
      return new Response(JSON.stringify({ name: 'doc' }), { status: 200 });
    });
    const firestore = new FirestoreOAuthStateStore({
      projectId: 'my-test-project',
      collection: 'unified-google-mcp',
      documentId: 'oauth-state',
      masterKey: 'a-very-strong-master-key-0123456789',
      getAccessToken: async () => 'adc-token',
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    expect(await firestore.load()).toBeUndefined();
    const snapshot = sampleSnapshot();
    await firestore.save(snapshot);
    expect(stored).toBeTruthy();
    expect(await firestore.load()).toEqual(snapshot);
    expect(calls[0]?.url).toBe('https://firestore.googleapis.com/v1/projects/my-test-project/databases/(default)/documents/unified-google-mcp/oauth-state');
    expect(calls[1]?.url).toContain('updateMask.fieldPaths=payload');
    expect(calls[1]?.method).toBe('PATCH');
  });

  it('DistributedRateLimiter and UpstashRateLimitStore share sliding-window decisions', async () => {
    const decisions = [{ allowed: true, retryAfterSeconds: 0 }, { allowed: false, retryAfterSeconds: 12 }];
    let idx = 0;
    const limiter = new DistributedRateLimiter({
      requestsPerMinute: 2,
      store: { consume: async () => decisions[idx++] ?? decisions[1]! },
    });
    expect(await limiter.consume('alice')).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(await limiter.consume('alice')).toEqual({ allowed: false, retryAfterSeconds: 12 });
    const disabled = new DistributedRateLimiter({ requestsPerMinute: 0, store: { consume: async () => { throw new Error('should not call'); } } });
    expect(await disabled.consume('alice')).toEqual({ allowed: true, retryAfterSeconds: 0 });

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: [1, 0] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: [0, 7] }), { status: 200 }));
    const store = new UpstashRateLimitStore({ restUrl: 'https://example.upstash.io', token: 'token', fetchFn: fetchMock as unknown as typeof fetch });
    expect(await store.consume('alice', 60_000, 10)).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(await store.consume('alice', 60_000, 10)).toEqual({ allowed: false, retryAfterSeconds: 7 });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as string[];
    expect(body[0]).toBe('EVAL');
    expect(body[1]).toContain('ZREMRANGEBYSCORE');
  });
});

describe('onboarding CLI — clients, setup, doctor, MCP agent guide', () => {
  const envBase = {
    GOOGLE_MCP_MASTER_KEY: 'a-very-strong-master-key-0123456789',
    GOOGLE_OAUTH_CLIENT_ID: 'client-id.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret-value',
    GOOGLE_API_KEY: 'api-key-value',
    READ_ONLY: 'true',
  };

  it('lists a broad client matrix and resolves platform paths', () => {
    const clients = listClients('/home/tester', 'linux');
    const ids = clients.map((c: Record<string, unknown>) => c.id);
    for (const id of ['claude-desktop', 'claude-code', 'cursor', 'vscode', 'windsurf', 'cline', 'codex', 'gemini-cli', 'opencode', 'zed', 'continue', 'junie', 'kiro', 'roo', 'kilocode', 'goose', 'crush', 'jetbrains', 'generic']) {
      expect(ids, id).toContain(id);
    }
    const desktop = getClientDefinition('claude-desktop')!;
    expect(resolveClientConfigPath(desktop, 'user', { home: '/home/tester', platform: 'darwin' })).toBe('/home/tester/Library/Application Support/Claude/claude_desktop_config.json');
    expect(resolveClientConfigPath(desktop, 'user', { home: '/home/tester', platform: 'linux' })).toBe('/home/tester/.config/Claude/claude_desktop_config.json');
    expect(resolveClientConfigPath(getClientDefinition('codex')!, 'project', { cwd: '/repo' })).toBe('/repo/.codex/config.toml');
    expect(CLIENT_DEFINITIONS.length).toBeGreaterThanOrEqual(20);
  });

  it('generates stdio and HTTP configs for representative client formats', () => {
    const opts = {
      transport: 'stdio' as const,
      serverName: 'google-ecosystem',
      command: 'npx',
      args: ['-y', `unified-google-mcp@${SERVER_VERSION}`],
      env: { GOOGLE_MCP_MASTER_KEY: 'k', READ_ONLY: 'true' },
      url: 'http://127.0.0.1:8080/mcp',
      token: 'bearer-token',
    };
    const cursor = JSON.parse(renderClientConfig(getClientDefinition('cursor')!, opts)) as { mcpServers: Record<string, { command: string }> };
    expect(cursor.mcpServers['google-ecosystem']?.command).toBe('npx');
    const vscodeHttp = JSON.parse(renderClientConfig(getClientDefinition('vscode')!, { ...opts, transport: 'http' })) as { servers: Record<string, { type: string; url: string; headers: Record<string, string> }> };
    expect(vscodeHttp.servers['google-ecosystem']).toMatchObject({ type: 'http', url: 'http://127.0.0.1:8080/mcp', headers: { Authorization: 'Bearer bearer-token' } });
    const opencode = JSON.parse(renderClientConfig(getClientDefinition('opencode')!, opts)) as { mcp: { servers: Record<string, { type: string; command: string[] }> } };
    expect(opencode.mcp.servers['google-ecosystem']).toMatchObject({ type: 'local', command: ['npx', '-y', `unified-google-mcp@${SERVER_VERSION}`] });
    const codex = renderClientConfig(getClientDefinition('codex')!, opts);
    expect(codex).toContain('[mcp_servers.google-ecosystem]');
    expect(codex).toContain('[mcp_servers.google-ecosystem.env]');
    const codexHttp = renderClientConfig(getClientDefinition('codex')!, { ...opts, transport: 'http' });
    expect(codexHttp).toContain('url = "http://127.0.0.1:8080/mcp"');
    expect(codexHttp).toContain('Authorization = "Bearer bearer-token"');
    const goose = renderClientConfig(getClientDefinition('goose')!, { ...opts, transport: 'http' });
    expect(goose).toContain('type: streamable_http');
    expect(goose).toContain('uri: "http://127.0.0.1:8080/mcp"');
    const gemini = JSON.parse(renderClientConfig(getClientDefinition('gemini-cli')!, { ...opts, transport: 'http' })) as { mcpServers: Record<string, { httpUrl: string }> };
    expect(gemini.mcpServers['google-ecosystem']?.httpUrl).toBe('http://127.0.0.1:8080/mcp');
    expect(() => renderClientConfig(getClientDefinition('claude-desktop')!, { ...opts, transport: 'http' })).toThrow(/Custom Connectors/);
  });

  it('setup --write merges JSON, TOML and YAML configs with 0600 permissions and respects --force', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'setup-cli-'));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      const cursorPath = join(dir, '.cursor', 'mcp.json');
      const result = runSetup(
        ['--client', 'cursor', '--write', '--config', cursorPath, '--no-secrets', '--local'],
        { env: envBase, cwd: dir, home: dir, platform: 'linux' },
      );
      expect(result.written).toBe(true);
      const written = JSON.parse(readFileSync(cursorPath, 'utf8')) as { mcpServers: Record<string, { command?: string; env?: Record<string, string> }> };
      expect(written.mcpServers['google-ecosystem']?.command).toBe(process.execPath);
      expect(written.mcpServers['google-ecosystem']?.env?.GOOGLE_MCP_MASTER_KEY).toBe('<GOOGLE_MCP_MASTER_KEY>');
      expect(statSync(cursorPath).mode & 0o777).toBe(0o600);
      expect(() => runSetup(['--client', 'cursor', '--write', '--config', cursorPath], { env: envBase, cwd: dir, home: dir })).toThrow(/already exists/);
      expect(() => runSetup(['--client', 'cursor', '--write', '--force', '--config', cursorPath], { env: envBase, cwd: dir, home: dir })).not.toThrow();
      expect(existsSync(`${cursorPath}.bak`)).toBe(true);

      // Preserve sibling entries when merging an existing config.
      const mergePath = join(dir, 'merge.json');
      await writeFile(mergePath, JSON.stringify({ mcpServers: { other: { command: 'keep-me' } } }), 'utf8');
      runSetup(['--client', 'cursor', '--write', '--config', mergePath], { env: envBase, cwd: dir, home: dir });
      const merged = JSON.parse(readFileSync(mergePath, 'utf8')) as { mcpServers: Record<string, unknown> };
      expect(merged.mcpServers.other).toEqual({ command: 'keep-me' });
      expect(merged.mcpServers['google-ecosystem']).toBeTruthy();

      const codexPath = join(dir, '.codex', 'config.toml');
      runSetup(['--client', 'codex', '--write', '--scope', 'project', '--config', codexPath, '--transport', 'http'], { env: envBase, cwd: dir, home: dir });
      expect(readFileSync(codexPath, 'utf8')).toContain('[mcp_servers.google-ecosystem]');
      expect(readFileSync(codexPath, 'utf8')).toContain('http_headers');

      const continuePath = join(dir, '.continue', 'mcpServers', 'unified-google-mcp.yaml');
      runSetup(['--client', 'continue', '--write', '--scope', 'project', '--config', continuePath], { env: envBase, cwd: dir, home: dir });
      expect(readFileSync(continuePath, 'utf8')).toContain('type: stdio');

      const opencodePath = join(dir, 'opencode.json');
      runSetup(['--client', 'opencode', '--write', '--config', opencodePath], { env: envBase, cwd: dir, home: dir });
      const opencode = JSON.parse(readFileSync(opencodePath, 'utf8')) as { mcp: { servers: Record<string, unknown> } };
      expect(opencode.mcp.servers['google-ecosystem']).toBeTruthy();
    } finally {
      stdout.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('doctor passes with readable credentials/store and fails on corrupt store or invalid preset', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'doctor-cli-'));
    const storePath = join(dir, 'tokens.enc.json');
    try {
      const store = new EncryptedFileTokenStore(storePath, envBase.GOOGLE_MCP_MASTER_KEY);
      await store.set('default', {
        accountId: 'default',
        accessToken: 'access-token-value',
        refreshToken: 'refresh-token-value',
        scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
        updatedAt: new Date().toISOString(),
      });
      const env = { ...envBase, GOOGLE_MCP_TOKEN_STORE_PATH: storePath };
      const report = await runDoctor({ env, home: dir, platform: 'linux' });
      expect(report.ok).toBe(true);
      expect(report.checks.find((c) => c.id === 'token_store')).toMatchObject({ status: 'pass', detail: expect.stringContaining('1 account') });
      expect(report.checks.find((c) => c.id === 'master_key')?.detail).not.toContain(envBase.GOOGLE_MCP_MASTER_KEY);

      const badPreset = await runDoctor({ env: { ...env, MCP_HTTP_OAUTH_GOOGLE_PRESET: 'nope' }, home: dir });
      expect(badPreset.ok).toBe(false);
      expect(badPreset.checks.find((c) => c.id === 'oauth_preset')?.status).toBe('fail');

      const corrupt = await runDoctor({ env: { ...env, GOOGLE_MCP_MASTER_KEY: 'another-strong-master-key-0123456789' }, home: dir });
      expect(corrupt.ok).toBe(false);
      expect(corrupt.checks.find((c) => c.id === 'token_store')?.status).toBe('fail');

      const badUpstash = await runDoctor({ env: { ...env, MCP_RATE_LIMIT_BACKEND: 'upstash' }, home: dir });
      expect(badUpstash.ok).toBe(false);
      expect(badUpstash.checks.find((c) => c.id === 'rate_limit')?.status).toBe('fail');

      const badStateBackend = await runDoctor({ env: { ...env, MCP_HTTP_OAUTH_STATE_BACKEND: 'file' }, home: dir });
      expect(badStateBackend.ok).toBe(false);
      expect(badStateBackend.checks.find((c) => c.id === 'oauth_state')?.status).toBe('fail');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('exposes the coding-agent guide resource and versioned meta health over MCP', async () => {
    const shared = createSharedPlatform({ config: loadConfig({ READ_ONLY: 'true', MCP_PROXY_ENABLED: 'false' }), logger });
    const server = buildMcpServer(shared);
    const { InMemoryTransport } = await import('@modelcontextprotocol/server');
    const { Client } = await import('@modelcontextprotocol/client');
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'guide-test', version: '1.0.0' }, {});
    await client.connect(clientTransport);
    try {
      const resource = await client.readResource({ uri: 'google://guide/coding-agents' });
      const text = (resource.contents[0] as { text?: string }).text ?? '';
      expect(text).toContain('google_meta_health');
      expect(text).toContain('unified-google-mcp setup');
      const health = await client.callTool({ name: 'google_meta_health', arguments: {} });
      const payload = JSON.parse((health.content as Array<{ text: string }>)[0]!.text) as { data: { version: string } };
      expect(payload.data.version).toBe(SERVER_VERSION);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
