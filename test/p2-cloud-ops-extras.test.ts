import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { cloudOpsExtrasModule } from '../src/integrations/cloud/cloud-ops-extras.js';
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
  const engine = new ExecutionEngine({ registry, logger: createLogger({ level: 'silent' }), getAuthClient: async () => authClient as never });
  return await engine.execute({ toolName, rawArgs });
}

function src(rel: string): string {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

describe('P2 #13 — Cloud ops extras (live-Discovery-verified shapes)', () => {
  it('registers all 24 Cloud ops extra tools', () => {
    expect(cloudOpsExtrasModule.tools).toHaveLength(24);
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_cloud_monitoring_create_notification_channel', 'google_cloud_logging_write_entries',
      'google_cloud_scheduler_create_job', 'google_cloud_scheduler_pause_job', 'google_cloud_tasks_create_queue',
      'google_cloud_tasks_run_task', 'google_cloud_build_create_trigger', 'google_artifactregistry_list_versions',
      'google_bigquery_insert_load_job', 'google_bigquery_list_table_rows', 'google_cloud_storage_compose_objects',
    ]) expect(names, name).toContain(name);
  });

  it('writes log entries at the Logging v2 entries:write path', async () => {
    const fetchMock = mockFetch({});
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(cloudOpsExtrasModule, 'google_cloud_logging_write_entries', {
      logName: 'projects/p1/logs/app', resource: { type: 'global' }, entries: [{ textPayload: 'hello', severity: 'INFO' }],
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://logging.googleapis.com/v2/entries:write');
    expect(JSON.parse(String(init.body)).entries[0].textPayload).toBe('hello');
  });

  it('submits a BigQuery load job with the load configuration', async () => {
    const fetchMock = mockFetch({ jobReference: { jobId: 'j1' } });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(cloudOpsExtrasModule, 'google_bigquery_insert_load_job', {
      projectId: 'p1', datasetId: 'd1', tableId: 't1', sourceUri: 'gs://bucket/data.csv',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://bigquery.googleapis.com/bigquery/v2/projects/p1/jobs');
    const body = JSON.parse(String(init.body));
    expect(body.configuration.load.sourceUris).toEqual(['gs://bucket/data.csv']);
    expect(body.configuration.load.destinationTable).toEqual({ projectId: 'p1', datasetId: 'd1', tableId: 't1' });
  });

  it('composes GCS objects at the verified compose path', async () => {
    const fetchMock = mockFetch({});
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(cloudOpsExtrasModule, 'google_cloud_storage_compose_objects', {
      destinationBucket: 'b1', destinationObject: 'out.txt', sourceObjects: [{ name: 'a.txt' }, { name: 'b.txt' }],
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://storage.googleapis.com/storage/v1/b/b1/o/out.txt/compose');
    expect(JSON.parse(String(init.body)).sourceObjects).toHaveLength(2);
  });

  it('uses the Scheduler :pause and Tasks :run suffixes', async () => {
    const fetchMock = mockFetch({});
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(cloudOpsExtrasModule, 'google_cloud_scheduler_pause_job', {
      name: 'projects/p1/locations/us-central1/jobs/j1',
    });
    let [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://cloudscheduler.googleapis.com/v1/projects/p1/locations/us-central1/jobs/j1:pause');
    (fetchMock as ReturnType<typeof vi.fn>).mockClear();
    await runTool(cloudOpsExtrasModule, 'google_cloud_tasks_run_task', { name: 'projects/p1/locations/us-central1/queues/q1/tasks/t1', _confirm: true });
    [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain(':run');
  });

  it('classifies deletions destructive and load jobs billable', () => {
    const tools = Object.fromEntries(cloudOpsExtrasModule.tools.map((t) => [t.name, t]));
    expect(tools['google_bigquery_insert_load_job']?.billable).toBe(true);
    for (const name of ['google_cloud_monitoring_delete_notification_channel', 'google_cloud_scheduler_delete_job', 'google_cloud_tasks_delete_queue', 'google_cloud_build_delete_trigger']) {
      expect(tools[name]?.riskLevel, name).toBe('destructive');
    }
    expect(src('src/integrations/cloud/cloud-ops-extras.ts')).not.toContain('as any');
  });
});
