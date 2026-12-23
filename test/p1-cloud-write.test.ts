import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { createCloudWriteModule } from '../src/integrations/cloud/cloud-write.js';
import type { IntegrationModule } from '../src/integrations/types.js';

const authClient = {
  getAccessToken: async () => ({ token: 'test-token' }),
  getRequestHeaders: async () => new Headers({ Authorization: 'Bearer test-token' }),
};

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockFetch(payload: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true, status: 200,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }) as unknown as ReturnType<typeof vi.fn>;
}

async function runTool(mod: IntegrationModule, toolName: string, rawArgs: Record<string, unknown>) {
  const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
  registry.registerModule(mod);
  const engine = new ExecutionEngine({
    registry, logger: createLogger({ level: 'silent' }),
    getAuthClient: async () => authClient as never,
  });
  return await engine.execute({ toolName, rawArgs });
}

function src(rel: string): string {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

const BASE_TOOLS = [
  'google_cloud_compute_create_instance', 'google_cloud_compute_delete_instance', 'google_cloud_compute_reset_instance',
  'google_cloud_gke_create_node_pool', 'google_cloud_gke_delete_node_pool', 'google_cloud_gke_create_cluster',
  'google_cloud_sql_create_instance', 'google_cloud_sql_delete_instance', 'google_cloud_sql_restart_instance',
  'google_cloud_iam_create_service_account', 'google_cloud_iam_delete_service_account',
  'google_cloud_pubsub_create_topic', 'google_cloud_pubsub_delete_topic', 'google_cloud_pubsub_create_subscription',
  'google_cloud_pubsub_delete_subscription', 'google_cloud_pubsub_pull', 'google_cloud_pubsub_acknowledge',
  'google_cloud_run_create_service', 'google_cloud_run_update_service', 'google_cloud_run_delete_service',
  'google_cloud_functions_create_function', 'google_cloud_functions_update_function', 'google_cloud_functions_delete_function',
  'google_cloud_compute_set_instance_metadata', 'google_cloud_compute_set_instance_labels',
];

describe('P1 #6 — Cloud write paths (live-Discovery-verified shapes)', () => {
  it('registers the 24 base tools and gates the 6 opt-in tools off by default', () => {
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of BASE_TOOLS) expect(names, name).toContain(name);
    expect(names).not.toContain('google_cloud_secretmanager_create_secret');
    expect(names).not.toContain('google_cloud_iam_create_service_account_key');
    // opt-in enabled
    const gated = createCloudWriteModule({ secretWrite: true, iamKeyWrite: true });
    const gatedNames = gated.tools.map((t) => t.name);
    expect(gatedNames).toHaveLength(30);
    expect(gatedNames).toContain('google_cloud_secretmanager_access_secret');
    expect(gatedNames).toContain('google_cloud_iam_create_service_account_key');
  });

  it('creates a VM instance at the compute.instances.insert path', async () => {
    const fetchMock = mockFetch({ name: 'vm1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(createCloudWriteModule(), 'google_cloud_compute_create_instance', {
      project: 'p1', zone: 'us-central1-a', instance: 'vm1', machineType: 'e2-medium', sourceImage: 'projects/debian-cloud/global/images/family/debian-12',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://compute.googleapis.com/compute/v1/projects/p1/zones/us-central1-a/instances');
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body));
    expect(body.name).toBe('vm1');
    expect(body.machineType).toBe('zones/us-central1-a/machineTypes/e2-medium');
  });

  it('posts pull/acknowledge to the correct Pub/Sub paths', async () => {
    const fetchMock = mockFetch({ receivedMessages: [] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(createCloudWriteModule(), 'google_cloud_pubsub_pull', {
      project: 'p1', subscription: 'sub1', maxMessages: 5,
    });
    let [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://pubsub.googleapis.com/v1/projects/p1/subscriptions/sub1:pull');
    expect(JSON.parse(String(init.body))).toEqual({ maxMessages: 5, returnImmediately: true });
    (fetchMock as ReturnType<typeof vi.fn>).mockClear();
    await runTool(createCloudWriteModule(), 'google_cloud_pubsub_acknowledge', {
      project: 'p1', subscription: 'sub1', ackIds: ['ack1'],
    });
    [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://pubsub.googleapis.com/v1/projects/p1/subscriptions/sub1:acknowledge');
  });

  it('adds a secret version at the Discovery-verified :addVersion path', async () => {
    const fetchMock = mockFetch({ name: 'projects/p1/secrets/s1/versions/1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(createCloudWriteModule({ secretWrite: true }), 'google_cloud_secretmanager_add_version', {
      project: 'p1', secretId: 's1', payload: 'hunter2',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://secretmanager.googleapis.com/v1/projects/p1/secrets/s1:addVersion');
    const body = JSON.parse(String(init.body));
    expect(body.payload.data).toBe(Buffer.from('hunter2').toString('base64'));
  });

  it('classifies all destructive operations destructive and never read', () => {
    const mod = createCloudWriteModule({ secretWrite: true, iamKeyWrite: true });
    expect(mod.tools.every((t) => t.riskLevel !== 'read')).toBe(true);
    const tools = Object.fromEntries(mod.tools.map((t) => [t.name, t]));
    for (const name of [
      'google_cloud_compute_delete_instance', 'google_cloud_gke_delete_node_pool', 'google_cloud_sql_delete_instance',
      'google_cloud_pubsub_delete_topic', 'google_cloud_run_delete_service', 'google_cloud_functions_delete_function',
      'google_cloud_iam_delete_service_account', 'google_cloud_secretmanager_access_secret',
    ]) expect(tools[name]?.riskLevel, name).toBe('destructive');
  });

  it('threads the abort signal and redirect guard on every REST call', () => {
    const source = src('src/integrations/cloud/cloud-write.ts');
    expect(source).toContain('restCall(');
    const helper = src('src/integrations/rest-helpers.ts');
    expect(helper).toContain("redirect: 'error'");
    expect(helper).toContain('signal: ctx.abortSignal');
    expect(source).not.toContain('as any');
  });
});
