import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { createFirebaseLifecycleModule } from '../src/integrations/firebase/firebase-lifecycle.js';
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

describe('P1 #8 — Firebase user lifecycle (live-Discovery-verified shapes)', () => {
  it('registers 19 base tools and gates the 4 Crashlytics alpha tools off by default', () => {
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_firebase_auth_lookup_account', 'google_firebase_auth_update_account', 'google_firebase_auth_delete_account',
      'google_firebase_auth_create_tenant', 'google_firebase_auth_delete_tenant',
      'google_firebase_appcheck_list_services', 'google_firebase_appcheck_create_debug_token',
      'google_firebase_apphosting_list_backends', 'google_firebase_apphosting_create_backend',
    ]) expect(names, name).toContain(name);
    expect(names).not.toContain('google_firebase_crashlytics_get_issue');
    const gated = createFirebaseLifecycleModule({ crashlyticsAlpha: true });
    expect(gated.tools).toHaveLength(23);
    expect(gated.tools.map((t) => t.name)).toContain('google_firebase_crashlytics_delete_crash_reports');
  });

  it('posts account lookup as localId/email arrays at the v1 Discovery path', async () => {
    const fetchMock = mockFetch({ users: [{ localId: 'u1' }] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(createFirebaseLifecycleModule(), 'google_firebase_auth_lookup_account', { email: 'alice@example.com' });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://identitytoolkit.googleapis.com/v1/accounts:lookup');
    const body = JSON.parse(String(init.body));
    expect(body.email).toEqual(['alice@example.com']);
  });

  it('creates a tenant at the v2 projects path with Firebase scope', async () => {
    const fetchMock = mockFetch({ name: 'tenants/t1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(createFirebaseLifecycleModule(), 'google_firebase_auth_create_tenant', {
      project: 'p1', tenantId: 't1', displayName: 'Tenant 1',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://identitytoolkit.googleapis.com/v2/projects/p1/tenants');
    const body = JSON.parse(String(init.body));
    expect(body.id).toBe('t1');
  });

  it('uses the App Hosting :create path with backendId query param', async () => {
    const fetchMock = mockFetch({ name: 'backends/b1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(createFirebaseLifecycleModule(), 'google_firebase_apphosting_create_backend', {
      parent: 'projects/p1/locations/us-central1', backendId: 'b1',
    });
    const [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://firebaseapphosting.googleapis.com/v1beta/projects/p1/locations/us-central1/backends');
    expect(url).toContain('backendId=b1');
  });

  it('classifies deletions destructive and never read', () => {
    const mod = createFirebaseLifecycleModule({ crashlyticsAlpha: true });
    expect(mod.tools.every((t) => t.riskLevel !== 'read')).toBe(true);
    const tools = Object.fromEntries(mod.tools.map((t) => [t.name, t]));
    for (const name of [
      'google_firebase_auth_delete_account', 'google_firebase_auth_delete_tenant',
      'google_firebase_appcheck_delete_debug_token', 'google_firebase_crashlytics_delete_crash_reports',
      'google_firebase_apphosting_delete_backend',
    ]) expect(tools[name]?.riskLevel, name).toBe('destructive');
  });

  it('uses the shared Headers-safe helper and path validator', () => {
    const source = src('src/integrations/firebase/firebase-lifecycle.ts');
    expect(source).toContain("from '../rest-helpers.js'");
    expect(source).toContain('resourcePath(');
    expect(source).not.toContain('as any');
  });
});
