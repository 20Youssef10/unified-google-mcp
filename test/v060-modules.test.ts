import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createHash as nodeCreateHash, generateKeyPairSync, createSign } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { buildMcpServer, createPlatform, createSharedPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { McpPlatformError } from '../src/engine/errors.js';
import { OAuthAuthorizationServer } from '../src/auth/authorization-server.js';
import { FileOAuthStateStore } from '../src/auth/oauth-state-store.js';
import { ResponseCache, WORKSPACE_DATA_MAX_AGE_MS } from '../src/security/response-cache.js';
import { createMetaModule } from '../src/server/meta-module.js';
import { McpTaskManager } from '../src/server/tasks.js';
import { registerMcpResources } from '../src/server/resources.js';
import { McpServer } from '@modelcontextprotocol/server';
import type { AnyToolDefinition, IntegrationModule } from '../src/integrations/types.js';

/**
 * v0.6.0 test suite: scoped meta-parameter schemas, idempotentHint accuracy,
 * the calendar://calendars/{calendarId}/events/{eventId} resource template,
 * scoped response-cache invalidation + Workspace 30-day purge hooks, the
 * progressive tool-discovery facade (search / get_schema / invoke), deferred
 * tools mode, MCP Tasks for LROs, outputSchema declarations, dual-channel
 * stream notifications, OAuth AS state persistence and CIMD onboarding.
 */

const logger = createLogger({ level: 'silent' });
const authClient = {
  getAccessToken: async () => ({ token: 'test-token' }),
  getRequestHeaders: async () => new Headers({ Authorization: 'Bearer test-token' }),
};

function sseResponse(lines: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(lines.map((l) => `data: ${l}\n\n`).join('')));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const GEMINI_SSE = [
  JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hello ' }] } }] }),
  JSON.stringify({ candidates: [{ content: { parts: [{ text: 'world' }] } }] }),
  JSON.stringify({ candidates: [{ content: { parts: [{ text: '!' }] }, finishReason: 'STOP' }], usageMetadata: { totalTokenCount: 12 } }),
];

async function connectClient(server: McpServer) {
  const { InMemoryTransport } = await import('@modelcontextprotocol/server');
  const { Client } = await import('@modelcontextprotocol/client');
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'v060-test-client', version: '1.0.0' }, {});
  await client.connect(clientTransport);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

// ---------------------------------------------------------------------------
// P0-1 / P0-4 / P2-2 — scoped meta-parameters, idempotentHint, outputSchema
// ---------------------------------------------------------------------------

/** Fake LRO module that reuses the real Vertex batch-prediction tool names so the
 *  Tasks wiring (LRO_TOOLS) can be exercised without any Google API call. */
function makeFakeLroModule(getHandler: () => () => Promise<unknown>): IntegrationModule {
  return {
    id: 'test:fake-lro',
    category: 'cloud',
    displayName: 'Fake LRO (Vertex names)',
    mode: 'direct_rest',
    requiredScopes: [],
    tools: [
      {
        name: 'google_vertex_create_batch_prediction_job',
        service: 'cloud_vertex',
        title: 'Create (fake)',
        description: 'Submits a fake batch prediction job.',
        inputSchema: z.object({ project: z.string().min(1) }),
        requiredScopes: [],
        riskLevel: 'write',
        tier: 'core',
        handler: async () => ({ job: 'projects/p/locations/l/batchPredictionJobs/123', state: 'JOB_STATE_PENDING' }),
      },
      {
        name: 'google_vertex_get_batch_prediction_job',
        service: 'cloud_vertex',
        title: 'Get (fake)',
        description: 'Fetches the fake job state.',
        inputSchema: z.object({ name: z.string().min(1) }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        handler: getHandler(),
      },
      {
        name: 'google_vertex_cancel_batch_prediction_job',
        service: 'cloud_vertex',
        title: 'Cancel (fake)',
        description: 'Cancels the fake job.',
        inputSchema: z.object({ name: z.string().min(1) }),
        requiredScopes: [],
        riskLevel: 'write',
        tier: 'core',
        handler: async () => ({ cancelled: true }),
      },
    ],
  };
}

describe('v0.6.0 — P0 quick fixes', () => {
  it('scopes _confirm to mutating tools and _stream to streaming tools only', async () => {
    const config = loadConfig({ READ_ONLY: 'false', ENABLED_MODULES: 'test:fake-lro,ai:gemini-extras' });
    const shared = createSharedPlatform({ config, logger });
    shared.registry.registerModule(makeFakeLroModule(() => async () => ({ state: 'JOB_STATE_RUNNING' })));
    const server = buildMcpServer(shared);
    const { client, close } = await connectClient(server);

    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));

    const metaHealth = byName.get('google_meta_health')!;
    expect(Object.keys(metaHealth.inputSchema.properties ?? {})).toContain('_account');
    expect(Object.keys(metaHealth.inputSchema.properties ?? {})).not.toContain('_confirm');
    expect(Object.keys(metaHealth.inputSchema.properties ?? {})).not.toContain('_stream');

    const streamTool = byName.get('google_gemini_generate_stream')!;
    expect(Object.keys(streamTool.inputSchema.properties ?? {})).toContain('_stream');
    // H-03: billable tools are write-level, so the generic _confirm field is
    // exposed (policy does not require it for write — only destructive/send).
    expect(Object.keys(streamTool.inputSchema.properties ?? {})).toContain('_confirm');

    const createTool = byName.get('google_vertex_create_batch_prediction_job')!;
    expect(Object.keys(createTool.inputSchema.properties ?? {})).toContain('_confirm');
    expect(Object.keys(createTool.inputSchema.properties ?? {})).not.toContain('_stream');
    await close();
  });

  it('marks reads and genuinely idempotent writes as idempotentHint', async () => {
    const config = loadConfig({ READ_ONLY: 'false', ENABLED_MODULES: 'test:fake-lro,ai:gemini-extras' });
    const shared = createSharedPlatform({ config, logger });
    shared.registry.registerModule(makeFakeLroModule(() => async () => ({ state: 'JOB_STATE_RUNNING' })));
    const server = buildMcpServer(shared);
    const { client, close } = await connectClient(server);

    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));

    // C-13/P2-4: billable generative tools are non-mutating, so they are
    // annotated readOnlyHint/idempotentHint true even though READ_ONLY treats
    // them as write for billing reasons.
    expect(byName.get('google_gemini_generate_stream')!.annotations?.readOnlyHint).toBe(true);
    expect(byName.get('google_gemini_generate_stream')!.annotations?.idempotentHint).toBe(true);
    expect(byName.get('google_task_get')!.annotations?.idempotentHint).toBe(true);
    expect(byName.get('google_vertex_create_batch_prediction_job')!.annotations?.idempotentHint).toBe(false);
    expect(byName.get('google_vertex_cancel_batch_prediction_job')!.annotations?.idempotentHint).toBe(true);
    await close();
  });

  it('declares an outputSchema contract on every registered tool', async () => {
    const config = loadConfig({ READ_ONLY: 'true' });
    const { server } = createPlatform({ config, logger });
    const { client, close } = await connectClient(server);
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(200);
    const withSchema = tools.filter((t) => (t as { outputSchema?: { type?: string } }).outputSchema);
    expect(withSchema.length).toBe(tools.length);
    expect((tools.find((t) => t.name === 'google_meta_health') as { outputSchema?: { type?: string } }).outputSchema?.type).toBe('object');
    await close();
  });

  it('fixes the calendar resource template so non-primary calendars are addressable', async () => {
    const seen: Array<{ calendarId?: string; eventId?: string }> = [];
    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerModule({
      id: 'test:calendar',
      category: 'meta',
      displayName: 'Calendar (fake)',
      mode: 'direct_rest',
      requiredScopes: [],
      tools: [
        {
          name: 'google_calendar_get_event',
          service: 'calendar',
          title: 'Get Event',
          description: 'Fetches an event.',
          inputSchema: z.object({ calendarId: z.string().optional(), eventId: z.string().optional() }),
          requiredScopes: [],
          riskLevel: 'read',
          tier: 'core',
          handler: async (input: { calendarId?: string; eventId?: string }) => {
            seen.push({ calendarId: input.calendarId, eventId: input.eventId });
            return { ok: true };
          },
        },
      ],
    });
    const engine = new ExecutionEngine({ registry, logger, getAuthClient: async () => authClient as never });
    const server = new McpServer({ name: 'calendar-test', version: '1.0.0' }, { capabilities: { resources: { subscribe: true, listChanged: true } } });
    registerMcpResources(server, {
      engine,
      oauthManager: { listAccounts: async () => [] } as unknown as never,
      registry,
      resolveAccount: () => 'default',
    });

    const { client, close } = await connectClient(server);
    await client.readResource({ uri: 'calendar://calendars/team.cal@example.com/events/evt42' });
    await client.readResource({ uri: 'calendar://events/primary-evt-7' });

    expect(seen[0]).toMatchObject({ calendarId: 'team.cal@example.com', eventId: 'evt42' });
    expect(seen[1]).toMatchObject({ calendarId: 'primary', eventId: 'primary-evt-7' });
    await close();
  });
});

// ---------------------------------------------------------------------------
// P0-3 / P1-4 — scoped invalidation + 30-day Workspace purge
// ---------------------------------------------------------------------------

describe('v0.6.0 — ResponseCache scoping & Workspace 2027 hooks', () => {
  it('invalidates only the (account, service) scope, not every cached read', () => {
    const cache = new ResponseCache({ ttlMs: 60_000, maxEntries: 128 });
    cache.set('google_gmail_list', 'alice', {}, { id: 'a-gmail' }, 'gmail');
    cache.set('google_gmail_list', 'bob', {}, { id: 'b-gmail' }, 'gmail');
    cache.set('google_drive_list', 'alice', {}, { id: 'a-drive' }, 'drive');

    cache.invalidateService('alice', 'gmail');

    expect(cache.get('google_gmail_list', 'alice', {})).toBeUndefined();
    expect(cache.get('google_gmail_list', 'bob', {})).toEqual({ id: 'b-gmail' });
    expect(cache.get('google_drive_list', 'alice', {})).toEqual({ id: 'a-drive' });
  });

  it('purges per account and per Workspace services, and clamps entries to 30 days', () => {
    const cache = new ResponseCache({ ttlMs: 45 * 24 * 60 * 60 * 1000, maxEntries: 128 });
    expect(cache.effectiveTtlMs).toBe(WORKSPACE_DATA_MAX_AGE_MS);

    cache.set('google_gmail_list', 'alice', {}, { id: 'a-gmail' }, 'gmail');
    cache.set('google_bigquery_list', 'alice', {}, { id: 'a-bq' }, 'bigquery');
    cache.set('bigquery_other', 'bob', {}, { id: 'b-x' }, 'bigquery');

    expect(cache.purgeWorkspace('alice')).toBe(1); // only the Gmail entry
    expect(cache.get('google_gmail_list', 'alice', {})).toBeUndefined();
    expect(cache.get('google_bigquery_list', 'alice', {})).toEqual({ id: 'a-bq' });

    expect(cache.purgeAccount('bob')).toBe(1);
    expect(cache.get('bigquery_other', 'bob', {})).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// P1-1 — progressive tool discovery (search / get_schema / invoke)
// ---------------------------------------------------------------------------

describe('v0.6.0 — deferred tool discovery facade', () => {
  const flakyTool: AnyToolDefinition = {
    name: 'google_test_flaky',
    service: 'test',
    title: 'Flaky',
    description: 'Retries on 429 and returns a value',
    inputSchema: z.object({ value: z.string() }),
    requiredScopes: [],
    riskLevel: 'read',
    tier: 'core',
    handler: async (input: { value: string }) => ({ echoed: input.value }),
  };
  const destructiveTool: AnyToolDefinition = {
    name: 'google_test_delete_everything',
    service: 'test',
    title: 'Boom',
    description: 'Deletes everything',
    inputSchema: z.object({}),
    requiredScopes: [],
    riskLevel: 'external_send',
    tier: 'core',
    handler: async () => ({ gone: true }),
  };

  function makeEngine() {
    const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
    let engineRef!: ExecutionEngine;
    engineRef = new ExecutionEngine({ registry, logger, getAuthClient: async () => authClient as never });
    registry.registerModule(createMetaModule(registry, { getEngine: () => engineRef }));
    registry.registerModule({
      id: 'test:tools',
      category: 'meta',
      displayName: 'Test tools',
      mode: 'direct_rest',
      requiredScopes: [],
      tools: [flakyTool, destructiveTool],
    });
    return engineRef;
  }

  it('searches the catalogue compactly by keyword', async () => {
    const engine = makeEngine();
    const result = await engine.execute({ toolName: 'google_meta_search_tools', rawArgs: { query: 'flaky 429' } });
    const data = result.data as { count: number; tools: Array<{ name: string; riskLevel: string }> };
    expect(data.count).toBe(1);
    expect(data.tools[0]).toMatchObject({ name: 'google_test_flaky', riskLevel: 'read' });
    expect(Object.keys(data.tools[0] as object)).not.toContain('inputSchema');
  });

  it('returns the exact JSON Schema of a tool on demand', async () => {
    const engine = makeEngine();
    const result = await engine.execute({ toolName: 'google_meta_get_tool_schema', rawArgs: { tool: 'google_test_flaky' } });
    const data = result.data as { name: string; inputSchema: { type: string; properties: Record<string, unknown> } };
    expect(data.name).toBe('google_test_flaky');
    expect(data.inputSchema.type).toBe('object');
    expect(Object.keys(data.inputSchema.properties)).toEqual(['value']);
  });

  it('invokes registered tools through the same policy gates', async () => {
    const engine = makeEngine();
    const invoked = await engine.execute({
      toolName: 'google_meta_invoke_tool',
      rawArgs: { tool: 'google_test_flaky', args: { value: 'hi' } },
    });
    // The facade returns the TARGET's full normalised envelope, so the target's
    // untrusted-content tagging and identity survive the indirection.
    expect(invoked.data).toMatchObject({
      ok: true,
      service: 'test',
      tool: 'google_test_flaky',
      data: { echoed: 'hi' },
      untrustedContent: true,
    });

    // The target's confirmation gate applies even though the facade is [read].
    await expect(
      engine.execute({ toolName: 'google_meta_invoke_tool', rawArgs: { tool: 'google_test_delete_everything', args: {} } }),
    ).rejects.toThrow(/confirmation/i);
    const confirmed = await engine.execute({
      toolName: 'google_meta_invoke_tool',
      rawArgs: { tool: 'google_test_delete_everything', args: {} },
      confirmed: true,
    });
    expect(confirmed.data).toMatchObject({ ok: true, tool: 'google_test_delete_everything', data: { gone: true } });

    // A nested _confirm inside the target arguments must NOT bypass the gate.
    await expect(
      engine.execute({
        toolName: 'google_meta_invoke_tool',
        rawArgs: { tool: 'google_test_delete_everything', args: { _confirm: true } },
      }),
    ).rejects.toThrow(/confirmation/i);

    await expect(
      engine.execute({ toolName: 'google_meta_invoke_tool', rawArgs: { tool: 'google_test_missing', args: {} } }),
    ).rejects.toThrow(/unknown or disabled/i);
  });

  it('exposes only the meta surface in MCP_DEFERRED_TOOLS mode', async () => {
    const config = loadConfig({ READ_ONLY: 'true', MCP_DEFERRED_TOOLS: 'true' });
    const { server } = createPlatform({ config, logger });
    const { client, close } = await connectClient(server);
    const { tools } = await client.listTools();

    expect(tools.length).toBeLessThan(20);
    expect(tools.every((t) => t.name.startsWith('google_meta_') || t.name.startsWith('google_task_'))).toBe(true);
    expect(tools.some((t) => t.name === 'google_meta_search_tools')).toBe(true);
    expect(tools.some((t) => t.name === 'google_meta_invoke_tool')).toBe(true);
    expect(tools.some((t) => t.name === 'google_gmail_search_messages')).toBe(false);

    // The full surface stays reachable through the invoke facade.
    const missing = await client.callTool({
      name: 'google_meta_invoke_tool',
      arguments: { tool: 'google_totally_missing', args: {} },
    });
    expect(missing.isError).toBe(true);
    const payload = JSON.parse((missing.content as Array<{ text: string }>)[0].text);
    expect(payload.code).toBe('NOT_FOUND');
    await close();
  });

  it('forwards confirmation at the facade level and reports the invoked target identity', async () => {
    const config = loadConfig({ READ_ONLY: 'false', ENABLED_MODULES: '' });
    const shared = createSharedPlatform({ config, logger });
    shared.registry.registerModule({
      id: 'test:tools',
      category: 'meta',
      displayName: 'Test tools',
      mode: 'direct_rest',
      requiredScopes: [],
      tools: [destructiveTool],
    });
    const server = buildMcpServer(shared);
    const { client, close } = await connectClient(server);

    // Nested _confirm must not confirm; the call errors with CONFIRMATION_REQUIRED.
    const smuggled = await client.callTool({
      name: 'google_meta_invoke_tool',
      arguments: { tool: 'google_test_delete_everything', args: { _confirm: true } },
    });
    const smuggledPayload = JSON.parse((smuggled.content as Array<{ text: string }>)[0].text);
    expect(smuggled.isError).toBe(true);
    expect(smuggledPayload.code).toBe('CONFIRMATION_REQUIRED');

    // Facade-level _confirm executes the target and reports the TARGET's identity.
    const confirmed = await client.callTool({
      name: 'google_meta_invoke_tool',
      arguments: { tool: 'google_test_delete_everything', args: {}, _confirm: true },
    });
    const confirmedPayload = JSON.parse((confirmed.content as Array<{ text: string }>)[0].text);
    expect(confirmed.isError).toBeFalsy();
    expect(confirmedPayload).toMatchObject({
      ok: true,
      service: 'test',
      tool: 'google_test_delete_everything',
      data: { gone: true },
    });
    await close();
  });

  it('applies the TARGET\'s cache and invalidation semantics through the facade', async () => {
    const config = loadConfig({ READ_ONLY: 'false', MCP_READ_CACHE_TTL_MS: '60000', ENABLED_MODULES: '' });
    const shared = createSharedPlatform({ config, logger });
    const counter = { reads: 0, writes: 0 };
    shared.registry.registerModule({
      id: 'test:cache',
      category: 'meta',
      displayName: 'Test tools',
      mode: 'direct_rest',
      requiredScopes: [],
      tools: [
        {
          name: 'google_test_list_widgets',
          service: 'test',
          title: 'List widgets',
          description: 'Reads widgets.',
          inputSchema: z.object({}),
          requiredScopes: [],
          riskLevel: 'read',
          tier: 'core',
          handler: async () => {
            counter.reads += 1;
            return { widgets: ['a'] };
          },
        },
        {
          name: 'google_test_write_widget',
          service: 'test',
          title: 'Write widget',
          description: 'Writes a widget.',
          inputSchema: z.object({}),
          requiredScopes: [],
          riskLevel: 'write',
          tier: 'core',
          handler: async () => {
            counter.writes += 1;
            return { written: true };
          },
        },
      ],
    });
    const server = buildMcpServer(shared);
    const { client, close } = await connectClient(server);

    const readViaFacade = async () => {
      const res = await client.callTool({
        name: 'google_meta_invoke_tool',
        arguments: { tool: 'google_test_list_widgets', args: {} },
      });
      return JSON.parse((res.content as Array<{ text: string }>)[0].text);
    };

    const first = await readViaFacade();
    expect(first.cache).toBeUndefined();
    expect(counter.reads).toBe(1);
    const second = await readViaFacade();
    // Cached under the TARGET tool's identity, not the facade's.
    expect(second.cache).toMatchObject({ hit: true });
    expect(second.tool).toBe('google_test_list_widgets');
    expect(counter.reads).toBe(1);

    // A mutating target invoked via the facade invalidates the cached reads of its service.
    const mutated = await client.callTool({
      name: 'google_meta_invoke_tool',
      arguments: { tool: 'google_test_write_widget', args: {} },
    });
    expect(mutated.isError).toBeFalsy();
    const third = await readViaFacade();
    expect(third.cache).toBeUndefined();
    expect(counter.reads).toBe(2);
    await close();
  });
});

// ---------------------------------------------------------------------------
// P2-1 — MCP Tasks for long-running Vertex operations
// ---------------------------------------------------------------------------

describe('v0.6.0 — MCP Tasks (LRO handles with polling + cancel)', () => {
  it('tracks an LRO from tool result to completion and cancellation', async () => {
    const getHandler = vi
      .fn()
      .mockResolvedValueOnce({ name: 'projects/p/locations/l/batchPredictionJobs/123', state: 'JOB_STATE_RUNNING' })
      .mockResolvedValue({ name: 'projects/p/locations/l/batchPredictionJobs/123', state: 'JOB_STATE_SUCCEEDED' });
    const config = loadConfig({ READ_ONLY: 'false', ENABLED_MODULES: 'test:fake-lro' });
    const shared = createSharedPlatform({ config, logger });
    shared.registry.registerModule(makeFakeLroModule(() => getHandler));
    const server = buildMcpServer(shared);
    const { client, close } = await connectClient(server);

    const created = await client.callTool({
      name: 'google_vertex_create_batch_prediction_job',
      arguments: { project: 'p' },
    });
    const createdPayload = JSON.parse((created.content as Array<{ text: string }>)[0].text);
    const handle = createdPayload.task as { taskId: string; status: string; pollTool: string; operation: string };
    expect(handle.status).toBe('running');
    expect(handle.operation).toBe('projects/p/locations/l/batchPredictionJobs/123');
    expect(handle.pollTool).toBe('google_vertex_get_batch_prediction_job');

    const firstPoll = await client.callTool({ name: 'google_task_get', arguments: { taskId: handle.taskId } });
    const firstPayload = JSON.parse((firstPoll.content as Array<{ text: string }>)[0].text);
    expect(firstPayload.data.status).toBe('running');
    expect(firstPayload.data.lastObservation).toMatchObject({ state: 'JOB_STATE_RUNNING' });

    const secondPoll = await client.callTool({ name: 'google_task_get', arguments: { taskId: handle.taskId } });
    const secondPayload = JSON.parse((secondPoll.content as Array<{ text: string }>)[0].text);
    expect(secondPayload.data.status).toBe('completed');
    expect(secondPayload.data.lastObservation).toMatchObject({ state: 'JOB_STATE_SUCCEEDED' });
    expect(getHandler).toHaveBeenCalledTimes(2);

    const listed = await client.callTool({ name: 'google_task_list', arguments: {} });
    const listPayload = JSON.parse((listed.content as Array<{ text: string }>)[0].text);
    expect(listPayload.data.count).toBe(1);
    expect(listPayload.data.tasks[0].status).toBe('completed');

    // A second LRO gets cancelled through the wired cancel tool.
    const created2 = await client.callTool({
      name: 'google_vertex_create_batch_prediction_job',
      arguments: { project: 'p' },
    });
    const handle2 = (JSON.parse((created2.content as Array<{ text: string }>)[0].text).task) as { taskId: string };
    const cancelled = await client.callTool({ name: 'google_task_cancel', arguments: { taskId: handle2.taskId } });
    const cancelPayload = JSON.parse((cancelled.content as Array<{ text: string }>)[0].text);
    expect(cancelPayload.data.cancelled).toBe(true);
    expect(cancelPayload.data.status).toBe('cancelled');
    await close();
  });

  it('leaves poll failures inside the task record instead of erroring the tool', async () => {
    const getHandler = vi.fn().mockRejectedValue(new McpPlatformError('AUTH_REQUIRED', 'no auth'));
    const tasks = new McpTaskManager(logger);
    const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
    registry.registerModule(makeFakeLroModule(() => getHandler));
    const engine = new ExecutionEngine({ registry, logger, getAuthClient: async () => authClient as never });
    const createTool = registry.getTool('google_vertex_create_batch_prediction_job')!;
    const handle = tasks.onCreateResult(createTool, 'default', {
      job: 'projects/p/locations/l/batchPredictionJobs/9',
      state: 'JOB_STATE_PENDING',
    });
    expect(handle?.status).toBe('running');
    const polled = await tasks.poll(handle!.taskId, engine);
    expect(polled?.status).toBe('running');
    expect(polled?.error).toContain('no auth');
  });

  it('ignores non-LRO tool results', () => {
    const tasks = new McpTaskManager(logger);
    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerModule(createMetaModule(registry));
    const healthTool = registry.getTool('google_meta_health')!;
    expect(tasks.onCreateResult(healthTool, 'default', { status: 'ok' })).toBeUndefined();
    expect(tasks.list().count).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// P2-3 — cache metadata on hits + dual-channel stream notifications
// ---------------------------------------------------------------------------

describe('v0.6.0 — cache metadata & non-deprecated stream channel', () => {
  it('annotates cache hits with ttlMs and scope', async () => {
    const config = loadConfig({ READ_ONLY: 'true', MCP_READ_CACHE_TTL_MS: '60000', ENABLED_MODULES: '' });
    const { server } = createPlatform({ config, logger });
    const { client, close } = await connectClient(server);

    const first = await client.callTool({ name: 'google_meta_health', arguments: {} });
    const firstPayload = JSON.parse((first.content as Array<{ text: string }>)[0].text);
    expect(firstPayload.cache).toBeUndefined();

    const second = await client.callTool({ name: 'google_meta_health', arguments: {} });
    const secondPayload = JSON.parse((second.content as Array<{ text: string }>)[0].text);
    expect(secondPayload.cache).toMatchObject({ hit: true, ttlMs: 60000, scope: 'default' });
    await close();
  });

  it('delivers stream chunks on the legacy notifications/message channel AND google/tool_chunk', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(GEMINI_SSE)));
    try {
      const config = loadConfig({ READ_ONLY: 'false', GOOGLE_GEMINI_API_KEY: 'test-key', ENABLED_MODULES: 'ai:gemini-extras' });
      const shared = createSharedPlatform({ config, logger });
      const server = buildMcpServer(shared);
      const { client, close } = await connectClient(server);

      const notifications: Array<{ method: string; params?: { data?: Record<string, unknown> } }> = [];
      const clientWithFallback = client as unknown as {
        fallbackNotificationHandler: (notification: { method: string; params?: { data?: Record<string, unknown> } }) => void;
      };
      clientWithFallback.fallbackNotificationHandler = (notification) => {
        notifications.push({ method: notification.method, params: notification.params });
      };

      const result = await client.callTool({
        name: 'google_gemini_generate_stream',
        arguments: { prompt: 'hi', _stream: true },
      });
      expect(result.isError).toBeFalsy();

      const legacy = notifications.filter((n) => n.method === 'notifications/message' && n.params?.data?.streamEvent === 'tool_chunk');
      const modern = notifications.filter((n) => n.method === 'google/tool_chunk');
      expect(legacy.length).toBeGreaterThanOrEqual(3);
      expect(modern.length).toBeGreaterThanOrEqual(3);
      expect(modern[0].params).toMatchObject({ tool: 'google_gemini_generate_stream', index: 1, delta: 'Hello ' });
      await close();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// ---------------------------------------------------------------------------
// P1-2 / P2-4 — OAuth AS state persistence, CIMD, revocation purge
// ---------------------------------------------------------------------------

const CODE_VERIFIER = 'v'.repeat(48);
const CODE_CHALLENGE = nodeCreateHash('sha256').update(CODE_VERIFIER, 'ascii').digest().toString('base64url');
const CLIENT_STATE = 'client-state-1234567890';

function makeAS(extra: Partial<ConstructorParameters<typeof OAuthAuthorizationServer>[0]> = {}) {
  const created: Array<{ url: string; state: string }> = [];
  const server = new OAuthAuthorizationServer({
    baseUrl: 'http://127.0.0.1:8080',
    googleScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    accessTokenTtlSeconds: 3600,
    logger,
    googleRelay: {
      createAuthorizationUrl: async (_scopes, state) => {
        const url = `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`;
        created.push({ url, state });
        return { url, codeVerifier: 'google-verifier-1' };
      },
      exchangeCode: async () => ({}),
    },
    ...extra,
  });
  return { server, created };
}

function registerDcrClient(server: OAuthAuthorizationServer): { clientId: string } {
  const response = server.registerClient({ redirect_uris: ['https://client.example/callback'], client_name: 'Example MCP Client' });
  const json = response.json as Record<string, string>;
  return { clientId: json.client_id! };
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
    }),
  );
  expect(authorize.status).toBe(302);
  const googleState = new URL(authorize.redirectUrl!).searchParams.get('state') as string;
  const callback = await server.googleCallback(new URLSearchParams({ state: googleState, code: 'google-code-1' }));
  expect(callback.status).toBe(302);
  return new URL(callback.redirectUrl!).searchParams.get('code') as string;
}

function exchangeCode(server: OAuthAuthorizationServer, clientId: string, code: string, redirectUri = 'https://client.example/callback') {
  return server.token(
    { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: CODE_VERIFIER },
    { clientId, clientSecret: undefined },
  );
}

describe('v0.6.0 — OAuth AS state persistence (FileOAuthStateStore)', () => {
  it('restores clients and issued tokens after a restart', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'oauth-as-state-'));
    const statePath = join(dir, 'state.enc.json');
    try {
      const first = makeAS({ stateStore: new FileOAuthStateStore(statePath, 'a-very-strong-master-key-1234', logger) });
      const { clientId } = registerDcrClient(first.server);
      const code = await driveToCode(first.server, clientId);
      const tokenResponse = exchangeCode(first.server, clientId, code);
      const accessToken = (tokenResponse.json as Record<string, string>).access_token;
      expect(accessToken).toBeTruthy();

      // Wait for the debounced encrypted write (poll rather than fixed sleep).
      for (let i = 0; i < 30 && !existsSync(statePath); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      const raw = await readFile(statePath, 'utf8');
      expect(raw).not.toContain(accessToken); // encrypted at rest

      const second = makeAS({ stateStore: new FileOAuthStateStore(statePath, 'a-very-strong-master-key-1234', logger) });
      await second.server.init();
      const resolved = second.server.authenticate(accessToken);
      // v0.7.0: aliases derive from the unique client_id (hash-prefixed), and
      // persisted token maps are keyed by SHA-256 digests of the raw tokens.
      expect(resolved).toMatchObject({ accountAlias: expect.stringMatching(/^oauth-[0-9a-f]{32}$/), clientId });

      // Authorizing again on the restored client works without re-registration.
      const code2 = await driveToCode(second.server, clientId);
      const token2 = exchangeCode(second.server, clientId, code2);
      expect((token2.json as Record<string, string>).access_token).toBeTruthy();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses to start with an undecryptable state file (wrong master key)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'oauth-as-state-2-'));
    const statePath = join(dir, 'state.enc.json');
    try {
      const first = makeAS({ stateStore: new FileOAuthStateStore(statePath, 'a-very-strong-master-key-1234', logger) });
      registerDcrClient(first.server);
      // Wait for the debounced encrypted save to land (scrypt v2 N=32768 is
      // slower than the old fixed 400 ms assumption).
      for (let i = 0; i < 50 && !existsSync(statePath); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(existsSync(statePath)).toBe(true);

      // Fail closed: a wrong master key must abort startup, never silently
      // continue with an empty state.
      const second = makeAS({ stateStore: new FileOAuthStateStore(statePath, 'wrong-master-key-99999999999', logger) });
      await expect(second.server.init()).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('v0.6.0 — CIMD client metadata documents (2026-07-28)', () => {
  it('advertises the client_metadata_endpoint in RFC 8414 metadata', () => {
    const { server } = makeAS();
    const metadata = server.metadata() as Record<string, unknown>;
    expect(metadata.client_metadata_endpoint).toBe('http://127.0.0.1:8080/oauth/client-metadata');
    expect(metadata.registration_endpoint).toBe('http://127.0.0.1:8080/oauth/register');
  });

  it('onboards public clients from an unsigned metadata document and completes the flow', async () => {
    const { server } = makeAS();
    const response = await server.registerClientMetadata({
      client_id: 'cimd-client-01',
      redirect_uris: ['https://client.example/callback'],
      client_name: 'Unsigned CIMD Client',
    });
    expect(response.status).toBe(201);
    const json = response.json as Record<string, unknown>;
    expect(json.onboarding).toBe('cimd');

    const doc = server.clientMetadataDocument('cimd-client-01');
    expect(doc.status).toBe(200);
    expect(doc.json).toMatchObject({ client_id: 'cimd-client-01', redirect_uris: ['https://client.example/callback'] });

    // The CIMD client can run the full authorization-code + PKCE flow.
    const code = await driveToCode(server, 'cimd-client-01');
    const tokenResponse = exchangeCode(server, 'cimd-client-01', code);
    const accessToken = (tokenResponse.json as Record<string, string>).access_token;
    expect(server.authenticate(accessToken)).toMatchObject({ clientId: 'cimd-client-01' });
  });

  it('rejects invalid documents and cross-protocol hijacks of DCR client ids', async () => {
    const { server } = makeAS();
    expect((await server.registerClientMetadata({ client_id: 'short', redirect_uris: ['https://client.example/cb'] })).status).toBe(400);
    const badRedirect = await server.registerClientMetadata({ client_id: 'cimd-client-02', redirect_uris: ['http://evil.example/cb'] });
    expect(badRedirect.json).toMatchObject({ error: 'invalid_redirect_uri' });
    const badAuthMethod = await server.registerClientMetadata({ client_id: 'cimd-client-03', redirect_uris: ['https://client.example/cb'], token_endpoint_auth_method: 'client_secret_post' });
    expect(badAuthMethod.status).toBe(400);

    const { clientId } = registerDcrClient(server);
    const crossProtocol = await server.registerClientMetadata({ client_id: clientId, redirect_uris: ['https://evil.example/cb'] });
    expect(crossProtocol.status).toBe(400);
  });

  it('rejects signed software statements when no trusted publisher JWKS is configured', async () => {
    const { server } = makeAS();
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
    const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ redirect_uris: ['https://signed.example/cb'] })).toString('base64url');
    const signer = createSign('RSA-SHA256');
    signer.update(`${header}.${payload}`);
    const signature = signer.sign(privateKey).toString('base64url');
    const jws = `${header}.${payload}.${signature}`;

    // A self-supplied jwks — even a genuinely matching one — must never make the
    // statement verifiable when the server has no out-of-band trust anchor.
    const response = await server.registerClientMetadata({
      client_id: 'cimd-selfsigned-01',
      software_statement: jws,
      jwks: { keys: [jwk] },
    });
    expect(response.json).toMatchObject({ error: 'invalid_software_statement' });
  });

  it('verifies RS256 software statements against the TRUSTED publisher JWKS and folds their claims in', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const trustedJwks = { keys: [publicKey.export({ format: 'jwk' })] };
    const { server } = makeAS({ softwareStatementJwks: trustedJwks });
    const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ redirect_uris: ['https://signed.example/cb'], client_name: 'Signed Client' }),
    ).toString('base64url');
    const signer = createSign('RSA-SHA256');
    signer.update(`${header}.${payload}`);
    const signature = signer.sign(privateKey).toString('base64url');
    const jws = `${header}.${payload}.${signature}`;

    const ok = await server.registerClientMetadata({
      client_id: 'cimd-signed-01',
      software_statement: jws,
    });
    expect(ok.status).toBe(201);
    expect(ok.json).toMatchObject({
      onboarding: 'cimd',
      software_statement_verified: true,
      redirect_uris: ['https://signed.example/cb'],
      client_name: 'Signed Client',
    });

    // Self-supplied jwks cannot forge statements: an attacker signing with
    // their own key and supplying the matching jwks is still rejected.
    const { publicKey: attackerPub, privateKey: attackerPriv } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const attackerSigner = createSign('RSA-SHA256');
    attackerSigner.update(`${header}.${payload}`);
    const attackerJws = `${header}.${payload}.${attackerSigner.sign(attackerPriv).toString('base64url')}`;
    const attackerRegister = await server.registerClientMetadata({
      client_id: 'cimd-attacker-01',
      software_statement: attackerJws,
      jwks: { keys: [attackerPub.export({ format: 'jwk' })] },
    });
    expect(attackerRegister.json).toMatchObject({ error: 'invalid_software_statement' });

    // Tampered signature fails verification against the trusted keys.
    const tampered = `${header}.${payload}.${'A'.repeat(signature.length)}`;
    const tamperedRegister = await server.registerClientMetadata({ client_id: 'cimd-signed-02', software_statement: tampered });
    expect(tamperedRegister.json).toMatchObject({ error: 'invalid_software_statement' });

    // Statement-bound clients cannot be updated unsigned.
    const unsignedUpdate = await server.registerClientMetadata({ client_id: 'cimd-signed-01', redirect_uris: ['https://unsigned.example/cb'] });
    expect(unsignedUpdate.status).toBe(400);
  });

  it('verifies ES256 (P-256) software statements against the trusted JWKS', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const trustedJwks = { keys: [publicKey.export({ format: 'jwk' })] };
    const { server } = makeAS({ softwareStatementJwks: trustedJwks });
    const header = Buffer.from(JSON.stringify({ alg: 'ES256' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ redirect_uris: ['https://es.example/cb'] })).toString('base64url');
    const signer = createSign('SHA256');
    signer.update(`${header}.${payload}`);
    const signature = signer.sign({ key: privateKey, dsaEncoding: 'ieee-p1363' }, 'base64url');
    const jws = `${header}.${payload}.${signature}`;

    const ok = await server.registerClientMetadata({ client_id: 'cimd-es-01', software_statement: jws });
    expect(ok.status).toBe(201);
    expect(ok.json).toMatchObject({ software_statement_verified: true, redirect_uris: ['https://es.example/cb'] });
  });
});

describe('v0.6.0 — revocation purges cached account data', () => {
  it('fires onTokensRevoked with the account alias and invalidates the bearer', async () => {
    const purged: string[] = [];
    const { server } = makeAS({ onTokensRevoked: (alias) => purged.push(alias) });
    const { clientId } = registerDcrClient(server);
    const code = await driveToCode(server, clientId);
    const tokenResponse = exchangeCode(server, clientId, code);
    const accessToken = (tokenResponse.json as Record<string, string>).access_token;

    expect(server.authenticate(accessToken)).toMatchObject({ accountAlias: expect.stringMatching(/^oauth-[0-9a-f]{32}$/) });
    const revoked = server.revoke({ token: accessToken }, { clientId, clientSecret: undefined });
    expect(revoked.status).toBe(200);
    expect(purged).toEqual([expect.stringMatching(/^oauth-[0-9a-f]{32}$/)]);
    expect(server.authenticate(accessToken)).toBeUndefined();
  });

  it('purges cached account data when an authorization code is replayed (RFC 6749 4.1.2)', async () => {
    const purged: string[] = [];
    const { server } = makeAS({ onTokensRevoked: (alias) => purged.push(alias) });
    const { clientId } = registerDcrClient(server);
    const code = await driveToCode(server, clientId);
    const first = exchangeCode(server, clientId, code);
    expect(first.status).toBe(200);

    const replay = exchangeCode(server, clientId, code);
    expect((replay.json as Record<string, string>).error).toBe('invalid_grant');
    // v0.7.0: the code-replay revocation path now also purges cached data.
    expect(purged).toEqual([expect.stringMatching(/^oauth-[0-9a-f]{32}$/)]);
  });
});
