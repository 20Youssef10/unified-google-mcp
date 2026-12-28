import { describe, expect, it, vi } from 'vitest';
import { loadConfig, type AppConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { startHttpServer } from '../src/transport/http.js';
import { parseCliArgs } from '../src/cli/auth.js';
import { buildApprovedDiscoveryTool } from '../src/discovery/rest-adapter.js';
import { createMapsModule } from '../src/integrations/maps/maps.js';
import { OfficialGoogleMcpConnector } from '../src/integrations/mcp-proxy/remote-mcp-client.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { createPlatform } from '../src/server/create-server.js';

describe('Auth CLI Argument Parsing', () => {
  it('parses login flags and resolves scope presets', () => {
    const parsed = parseCliArgs(['login', '--account', 'work', '--preset', 'drive-file']);
    expect(parsed.command).toBe('login');
    expect(parsed.account).toBe('work');
    expect(parsed.scopes).toEqual(['https://www.googleapis.com/auth/drive.file']);
  });
});

describe('Discovery Approved REST Adapter & Official MCP Connector', () => {
  it('executes an approved GET Discovery tool via mocked fetch', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'vol-1', title: 'Test Book' }),
    }) as unknown as typeof fetch;

    const tool = buildApprovedDiscoveryTool(
      {
        toolName: 'google_books_volumes_get',
        apiName: 'books',
        version: 'v1',
        methodId: 'books.volumes.get',
        httpMethod: 'GET',
        rootUrl: 'https://www.googleapis.com/',
        pathTemplate: 'books/v1/volumes/{volumeId}',
        requiredScopes: [],
        riskLevel: 'read',
      },
      mockFetch,
    );

    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerDynamicTool(tool);
    const engine = new ExecutionEngine({
      registry,
      logger: createLogger({ level: 'silent' }),
      getAuthClient: async () => ({}) as never,
      apiKey: 'fake-key',
    });

    const res = await engine.execute({
      toolName: 'google_books_volumes_get',
      rawArgs: { pathParams: { volumeId: 'vol-1' } },
    });
    expect(res.data).toEqual({ id: 'vol-1', title: 'Test Book' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('rejects non-googleapis.com endpoints in OfficialGoogleMcpConnector', () => {
    expect(
      () =>
        new OfficialGoogleMcpConnector({
          name: 'evil',
          endpointUrl: 'https://attacker.example/mcp',
          getHeaders: async () => ({}),
        }),
    ).toThrow(/googleapis\.com/);

    expect(
      () =>
        new OfficialGoogleMcpConnector({
          name: 'bigquery',
          endpointUrl: 'https://bigquery.googleapis.com/mcp',
          getHeaders: async () => ({}),
        }),
    ).not.toThrow();
  });
});

describe('Maps Module & Extended Registration', () => {
  it('registers extended Workspace, Cloud, Maps, and Workflow tools and mocks Maps Geocode', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'OK', results: [{ formatted_address: 'El Tor, Egypt' }] }),
    }) as unknown as typeof fetch;

    // H-03: google_bigquery_query is billable and now classified write.
    const config = loadConfig({ READ_ONLY: 'false', GOOGLE_API_KEY: 'test-key' });
    const { registry } = createPlatform({ config, logger: createLogger({ level: 'silent' }), fetchFn: mockFetch });
    const names = registry.listTools().map((t) => t.name);

    expect(names).toContain('google_slides_get_presentation');
    expect(names).toContain('google_tasks_list_tasks');
    expect(names).toContain('google_chat_list_spaces');
    expect(names).toContain('google_people_search_contacts');
    expect(names).toContain('google_cloud_storage_list_objects');
    expect(names).toContain('google_bigquery_query');
    expect(names).toContain('google_cloud_logging_list_entries');
    expect(names).toContain('google_maps_geocode');
    expect(names).toContain('google_developer_knowledge_search');
    expect(names).toContain('google_workspace_prepare_meeting_brief');

    const mapsReg = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    mapsReg.registerModule(createMapsModule(mockFetch));
    const mapsEngine = new ExecutionEngine({
      registry: mapsReg,
      logger: createLogger({ level: 'silent' }),
      getAuthClient: async () => ({}) as never,
      apiKey: 'test-key',
    });
    const res = await mapsEngine.execute({
      toolName: 'google_maps_geocode',
      rawArgs: { address: 'El Tor, Egypt' },
    });
    expect((res.data as { status: string }).status).toBe('OK');
  });
});

describe('Zero-Framework Streamable HTTP Server Smoke Test', () => {
  it('enforces /healthz, 401 Bearer, 403 Origin, 404, 413, and serves /mcp JSON-RPC', async () => {
    const config = loadConfig({
      MCP_TRANSPORT: 'http',
      HOST: '127.0.0.1',
      PORT: '8080',
      MCP_HTTP_BEARER_TOKEN: 'top-secret-token-long-enough-32chars',
      MCP_MAX_BODY_BYTES: '1024',
      READ_ONLY: 'true',
    });
    // Bind ephemeral port for parallel safety
    const server = await startHttpServer({ ...config, PORT: 0 } as unknown as AppConfig, createLogger({ level: 'silent' }));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to get bound HTTP port');
    }
    const base = `http://127.0.0.1:${address.port}`;

    try {
      const healthRes = await fetch(`${base}/healthz`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as { status: string };
      // L-01: /healthz is a liveness-only probe — no runtime fingerprinting.
      expect(health.status).toBe('ok');
      expect(health).not.toHaveProperty('nodeVersion');

      expect((await fetch(`${base}/unknown`)).status).toBe(404);
      expect(
        (
          await fetch(`${base}/mcp`, {
            method: 'POST',
            headers: {
              authorization: 'Bearer top-secret-token-long-enough-32chars',
              'content-type': 'application/json',
            },
            body: 'x'.repeat(2048),
          })
        ).status,
      ).toBe(413);
      expect((await fetch(`${base}/mcp`, { method: 'POST' })).status).toBe(401);
      expect(
        (
          await fetch(`${base}/mcp`, {
            method: 'POST',
            headers: {
              authorization: 'Bearer top-secret-token-long-enough-32chars',
              origin: 'https://evil.example',
            },
          })
        ).status,
      ).toBe(403);

      const mcpRes = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer top-secret-token-long-enough-32chars',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 42,
          method: 'tools/call',
          params: { name: 'google_meta_health', arguments: {} },
        }),
      });
      expect(mcpRes.status).toBe(200);
      const bodyText = await mcpRes.text();
      expect(bodyText).toContain(process.version);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('v0.6.1 — OAuth-server-only HTTP startup', () => {
  it('boots with MCP_HTTP_OAUTH_SERVER_ENABLED and no bearer token, serving AS metadata', async () => {
    const config = loadConfig({
      MCP_TRANSPORT: 'http',
      HOST: '127.0.0.1',
      PORT: '8080',
      MCP_HTTP_OAUTH_SERVER_ENABLED: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'test-oauth-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'test-oauth-client-secret',
      GOOGLE_MCP_MASTER_KEY: 'a-very-strong-master-key-1234',
      READ_ONLY: 'true',
    });
    const server = await startHttpServer({ ...config, PORT: 0 } as unknown as AppConfig, createLogger({ level: 'silent' }));
    const address = server.address();
    if (!address || typeof address === 'string') {
      server.close();
      throw new Error('Failed to get bound HTTP port');
    }
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const metadataRes = await fetch(`${base}/.well-known/oauth-authorization-server`);
      expect(metadataRes.status).toBe(200);
      const metadata = (await metadataRes.json()) as Record<string, unknown>;
      expect(String(metadata.authorization_endpoint)).toContain('/oauth/authorize');
      expect(String(metadata.token_endpoint)).toContain('/oauth/token');
      expect(String(metadata.registration_endpoint)).toContain('/oauth/register');
      // RFC 8414 no longer ships a fabricated service_documentation URL.
      expect(metadata.service_documentation).toBeUndefined();

      // /mcp still requires a bearer token (issued by the AS flow).
      expect((await fetch(`${base}/mcp`, { method: 'POST' })).status).toBe(401);
      const challenge = (await fetch(`${base}/mcp`, { method: 'POST' })).headers.get('www-authenticate');
      expect(challenge).toContain('resource_metadata=');
      expect(challenge).not.toContain('resource_metadata_url');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
