import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { EncryptedFileTokenStore } from '../src/auth/encrypted-token-store.js';
import { normaliseError, McpPlatformError } from '../src/engine/errors.js';
import {
  enforceToolPolicy,
  isOriginAllowed,
  verifyBearerTokenConstantTime,
} from '../src/security/policy.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { buildSafeDiscoveryUrl, createDiscoveryMetaModule } from '../src/discovery/discovery-engine.js';
import { createPlatform } from '../src/server/create-server.js';
import { runWithAccountScope } from '../src/server/request-context.js';

describe('M1 — Config & Logger', () => {
  it('loads safe defaults', () => {
    const cfg = loadConfig({});
    expect(cfg.MCP_TRANSPORT).toBe('stdio');
    expect(cfg.READ_ONLY).toBe(true);
    expect(cfg.REQUIRE_CONFIRMATION).toBe(true);
    expect(cfg.HOST).toBe('127.0.0.1');
    expect(cfg.PORT).toBe(8080);
  });

  it('redacts sensitive fields in Pino logs', () => {
    const chunks: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk.toString());
        cb();
      },
    });
    const logger = createLogger({ level: 'info', destination: sink });
    logger.info({ access_token: 'super-secret', refresh_token: 'ref-secret', ok: true }, 'auth event');
    const line = chunks.join('');
    expect(line).not.toContain('super-secret');
    expect(line).not.toContain('ref-secret');
    expect(line).toContain('[REDACTED]');
  });
});

describe('M3 — EncryptedFileTokenStore (AES-256-GCM)', () => {
  it('encrypts, persists with 0600 perms, isolates accounts, and rejects wrong keys', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'g-mcp-tokens-'));
    const storePath = join(dir, 'tokens.enc.json');
    try {
      const store = new EncryptedFileTokenStore(storePath, 'a-very-strong-master-key-1234');
      await store.set('work', {
        accountId: 'work',
        accessToken: 'tok-work',
        refreshToken: 'ref-work',
        scopes: ['https://www.googleapis.com/auth/drive.file'],
        updatedAt: new Date().toISOString(),
      });
      await store.set('personal', {
        accountId: 'personal',
        accessToken: 'tok-personal',
        scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
        updatedAt: new Date().toISOString(),
      });

      const raw = await readFile(storePath, 'utf8');
      expect(raw).not.toContain('tok-work');
      expect(raw).not.toContain('ref-work');

      const info = await stat(storePath);
      expect(info.mode & 0o777).toBe(0o600);

      expect(await store.listAccounts()).toEqual(['personal', 'work']);
      expect((await store.get('work'))?.accessToken).toBe('tok-work');

      const wrongKeyStore = new EncryptedFileTokenStore(storePath, 'wrong-master-key-999999999999');
      await expect(wrongKeyStore.get('work')).rejects.toThrow();

      await store.delete('personal');
      expect(await store.listAccounts()).toEqual(['work']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('M2 — Security Policy & Error Normalisation', () => {
  it('enforces readOnly and confirmation gates', () => {
    const sendTool = {
      name: 'google_gmail_send_message',
      service: 'gmail',
      title: 'Send',
      description: 'Send mail',
      inputSchema: z.object({}),
      requiredScopes: [],
      riskLevel: 'external_send' as const,
      tier: 'core' as const,
      handler: async () => ({}),
    };

    expect(() =>
      enforceToolPolicy(sendTool, {}, { readOnly: true, requireConfirmation: true }, true),
    ).toThrow(/read-only/i);

    expect(() =>
      enforceToolPolicy(sendTool, {}, { readOnly: false, requireConfirmation: true }, false),
    ).toThrow(/confirmation/i);

    expect(() =>
      enforceToolPolicy(sendTool, {}, { readOnly: false, requireConfirmation: true }, true),
    ).not.toThrow();
  });

  it('verifies bearer tokens and origins securely', () => {
    expect(verifyBearerTokenConstantTime('Bearer secret123', 'secret123')).toBe(true);
    expect(verifyBearerTokenConstantTime('Bearer wrong', 'secret123')).toBe(false);
    expect(verifyBearerTokenConstantTime(undefined, 'secret123')).toBe(false);
    expect(verifyBearerTokenConstantTime(undefined, undefined)).toBe(false);
    expect(verifyBearerTokenConstantTime('bearer secret123', 'secret123')).toBe(true);

    expect(isOriginAllowed(undefined, [])).toBe(true);
    expect(isOriginAllowed('http://127.0.0.1:3000', [])).toBe(false);
    expect(isOriginAllowed('http://127.0.0.1:3000', ['http://127.0.0.1:3000'])).toBe(true);
    expect(isOriginAllowed('https://evil.example', [])).toBe(false);
    expect(isOriginAllowed('https://trusted.example', ['https://trusted.example'])).toBe(true);
  });

  it('normalises Google API errors accurately', () => {
    expect(normaliseError({ response: { status: 401 } }).code).toBe('AUTH_REQUIRED');
    expect(normaliseError({ response: { status: 403 } }).code).toBe('SCOPE_DENIED');
    expect(normaliseError({ response: { status: 404 } }).code).toBe('NOT_FOUND');
    const rateErr = normaliseError({ response: { status: 429 } });
    expect(rateErr.code).toBe('RATE_LIMITED');
    expect(rateErr.retryable).toBe(true);
    expect(normaliseError({ name: 'AbortError' }).code).toBe('TIMEOUT');
    // 501 means the endpoint is not implemented there — never retryable.
    const notImplemented = normaliseError({ response: { status: 501 } });
    expect(notImplemented.code).toBe('UPSTREAM_ERROR');
    expect(notImplemented.retryable).toBe(false);
    expect(normaliseError({ response: { status: 503 } }).retryable).toBe(true);
  });

  it('redacts sensitive fields at any nesting depth in confirmation previews', () => {
    const destructiveTool = {
      name: 'google_test_destroy',
      service: 'test',
      title: 'Destroy',
      description: 'Destroys things',
      inputSchema: z.object({}),
      requiredScopes: [],
      riskLevel: 'destructive' as const,
      tier: 'core' as const,
      handler: async () => ({}),
    };
    try {
      enforceToolPolicy(
        destructiveTool,
        { name: 'op', body: { accessToken: 'tok-1', nested: { apiKey: 'key-2' } }, config: { password: 'pw' } },
        { readOnly: false, requireConfirmation: true },
        false,
      );
      expect.unreachable('the confirmation gate must throw');
    } catch (err) {
      expect(err).toBeInstanceOf(McpPlatformError);
      const details = (err as McpPlatformError).details as { previewArgs: Record<string, unknown> };
      expect(details.previewArgs).toMatchObject({
        name: 'op',
        body: { accessToken: '[REDACTED]', nested: { apiKey: '[REDACTED]' } },
        config: { password: '[REDACTED]' },
      });
      expect(JSON.stringify(details.previewArgs)).not.toContain('tok-1');
      expect(JSON.stringify(details.previewArgs)).not.toContain('key-2');
    }
  });

  it('retries transient 429 errors inside ExecutionEngine', async () => {
    const logger = createLogger({ level: 'silent' });
    const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
    const handler = vi
      .fn()
      .mockRejectedValueOnce({ response: { status: 429, data: { error: { message: 'busy' } } } })
      .mockResolvedValueOnce({ ok: 'recovered' });

    registry.registerModule({
      id: 'test:retry',
      category: 'meta',
      displayName: 'Test Retry',
      mode: 'direct_rest',
      requiredScopes: [],
      tools: [
        {
          name: 'google_test_flaky',
          service: 'test',
          title: 'Flaky',
          description: 'Retries on 429',
          inputSchema: z.object({ value: z.string() }),
          requiredScopes: [],
          riskLevel: 'read',
          tier: 'core',
          handler,
        },
      ],
    });

    const engine = new ExecutionEngine({
      registry,
      logger,
      getAuthClient: async () => ({}) as never,
      baseRetryDelayMs: 1,
      maxRetries: 2,
    });

    const res = await engine.execute({ toolName: 'google_test_flaky', rawArgs: { value: 'hi' } });
    expect(res.data).toEqual({ ok: 'recovered' });
    expect(handler).toHaveBeenCalledTimes(2);

    await expect(engine.execute({ toolName: 'google_test_flaky', rawArgs: { value: 123 } })).rejects.toThrow(
      McpPlatformError,
    );
  });
});

describe('M5 — Dynamic API Discovery Safety', () => {
  it('blocks path traversal and origin mismatch in Discovery URL builder', () => {
    const entry = {
      toolName: 'google_books_volumes_get',
      apiName: 'books',
      version: 'v1',
      methodId: 'books.volumes.get',
      httpMethod: 'GET' as const,
      rootUrl: 'https://www.googleapis.com/',
      pathTemplate: 'books/v1/volumes/{volumeId}',
      requiredScopes: [],
      riskLevel: 'read' as const,
    };

    expect(buildSafeDiscoveryUrl(entry, { volumeId: 'abc123' })).toBe(
      'https://www.googleapis.com/books/v1/volumes/abc123',
    );
    expect(() => buildSafeDiscoveryUrl(entry, { volumeId: '../admin' })).toThrow(/Unsafe/i);
    expect(() => buildSafeDiscoveryUrl(entry, {})).toThrow(/Missing required/i);
  });

  it('filters deprecated APIs in google_meta_discover_apis', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          { id: 'drive:v3', name: 'drive', version: 'v3', title: 'Drive API', preferred: true },
          {
            id: 'old:v1',
            name: 'old',
            version: 'v1',
            title: 'Old API',
            preferred: false,
            labels: ['deprecated'],
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const mod = createDiscoveryMetaModule({ fetchFn: mockFetch });
    const logger = createLogger({ level: 'silent' });
    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerModule(mod);
    const engine = new ExecutionEngine({ registry, logger, getAuthClient: async () => ({}) as never });

    const res = await engine.execute({ toolName: 'google_meta_discover_apis', rawArgs: {} });
    const data = res.data as { count: number; apis: Array<{ name: string; approvedForExecution: boolean }> };
    expect(data.count).toBe(1);
    expect(data.apis[0]?.name).toBe('drive');
    expect(data.apis[0]?.approvedForExecution).toBe(false);
  });
});

describe('MCP SDK v2 Integration & Workflow', () => {
  it('hides write/destructive/external_send tools in READ_ONLY mode and responds via createMcpHandler', async () => {
    const config = loadConfig({ READ_ONLY: 'true' });
    const logger = createLogger({ level: 'silent' });
    const { registry, engine } = createPlatform({ config, logger });

    const toolNames = registry.listTools().map((t) => t.name);
    expect(toolNames).toContain('google_meta_health');
    expect(toolNames).toContain('google_gmail_search_messages');
    expect(toolNames).toContain('google_drive_search_files');
    expect(toolNames).toContain('google_youtube_search');
    expect(toolNames).not.toContain('google_gmail_send_message');
    expect(toolNames).not.toContain('google_drive_delete_file');
    expect(toolNames).not.toContain('google_docs_create_document');

    // Verify workflow handles missing credentials as structured partial/full step failure without throwing
    const workflowRes = await engine.execute({
      toolName: 'google_workspace_prepare_project_report',
      rawArgs: { projectQuery: 'Apollo' },
    });
    const wfData = workflowRes.data as {
      partialFailure: boolean;
      summary: { totalSteps: number; failed: number };
      steps: Array<{ step: string; ok: boolean; error?: { code: string } }>;
    };
    expect(wfData.summary.totalSteps).toBe(3);
    expect(wfData.partialFailure).toBe(true);
    expect(wfData.steps.every((s) => !s.ok && s.error?.code === 'AUTH_REQUIRED')).toBe(true);

    // Drive MCP SDK v2 createMcpHandler directly (zero socket)
    const handler = createMcpHandler(() => createPlatform({ config, logger }).server);
    const req = new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'google_meta_health', arguments: {} },
      }),
    });
    const response = await handler.fetch(req);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain(process.version);
  });
});

describe('v0.6.1 — Request-scoped account binding (cross-account impersonation guard)', () => {
  it('rejects _account overrides of the authenticated request binding and accepts matches', async () => {
    const logger = createLogger({ level: 'silent' });
    const config = loadConfig({ READ_ONLY: 'true', ENABLED_MODULES: '' });
    const { server } = createPlatform({ config, logger });
    const { InMemoryTransport } = await import('@modelcontextprotocol/server');
    const { Client } = await import('@modelcontextprotocol/client');
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'binding-test-client', version: '1.0.0' }, {});
    await client.connect(clientTransport);
    try {
      // A request authenticated as "alice" cannot act as "bob" by passing
      // _account — the request binding always wins.
      const denied = await runWithAccountScope(
        { accountAlias: 'alice', authSubject: 'alias:alice' },
        () => client.callTool({ name: 'google_meta_health', arguments: { _account: 'bob' } }),
      );
      expect(denied.isError).toBe(true);
      const deniedPayload = JSON.parse((denied.content as Array<{ text: string }>)[0].text);
      expect(deniedPayload.code).toBe('POLICY_DENIED');

      // A matching _account is accepted.
      const ok = await runWithAccountScope(
        { accountAlias: 'alice', authSubject: 'alias:alice' },
        () => client.callTool({ name: 'google_meta_health', arguments: { _account: 'alice' } }),
      );
      expect(ok.isError).toBeFalsy();
    } finally {
      await client.close();
      await server.close();
    }
  });
});
