import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { premiumSuiteModule } from '../src/integrations/workspace/premium-suite.js';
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

describe('P3 #17 — Licensing, Chrome Management, Apps Marketplace, Classroom rosters', () => {
  it('registers all 26 premium-suite tools', () => {
    expect(premiumSuiteModule.tools).toHaveLength(26);
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_licensing_list_assignments', 'google_licensing_assign_license', 'google_licensing_delete_assignment',
      'google_chrome_list_devices', 'google_chrome_list_browsers', 'google_chrome_count_devices_needing_attention',
      'google_appsmarket_get_customer_license', 'google_appsmarket_get_user_license',
      'google_classroom_list_students', 'google_classroom_create_invitation', 'google_classroom_list_guardians',
      'google_classroom_create_guardian_invitation', 'google_classroom_delete_guardian',
    ]) expect(names, name).toContain(name);
  });

  it('assigns a license at the verified licensing insert path', async () => {
    const fetchMock = mockFetch({ userId: 'u1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(premiumSuiteModule, 'google_licensing_assign_license', {
      productId: 'Google-Apps', skuId: '1010020027', userId: 'alice@example.com',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://licensing.googleapis.com/apps/licensing/v1/product/Google-Apps/sku/1010020027/user');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body)).userId).toBe('alice@example.com');
  });

  it('lists Chrome devices at the telemetry path with read scope', async () => {
    const fetchMock = mockFetch({ devices: [] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(premiumSuiteModule, 'google_chrome_list_devices', { filter: 'orgUnitId=1' });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://chromemanagement.googleapis.com/v1/customers/my_customer/telemetry/devices');
    expect(url).toContain('filter=orgUnitId%3D1');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-token');
  });

  it('uses the Classroom guardians and invitations paths', async () => {
    const fetchMock = mockFetch({ guardians: [] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(premiumSuiteModule, 'google_classroom_list_guardians', { studentId: 's1' });
    let [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://classroom.googleapis.com/v1/userProfiles/s1/guardians');
    (fetchMock as ReturnType<typeof vi.fn>).mockClear();
    await runTool(premiumSuiteModule, 'google_classroom_create_invitation', { courseId: 'c1', userId: 'u1' });
    [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://classroom.googleapis.com/v1/invitations');
  });

  it('classifies deletions destructive and read tools correctly', () => {
    const tools = Object.fromEntries(premiumSuiteModule.tools.map((t) => [t.name, t]));
    for (const name of [
      'google_licensing_delete_assignment', 'google_classroom_delete_invitation', 'google_classroom_delete_guardian',
    ]) expect(tools[name]?.riskLevel, name).toBe('destructive');
    expect(tools['google_chrome_list_devices']?.riskLevel).toBe('read');
    expect(tools['google_chrome_list_devices']?.requiredScopes).toEqual(['https://www.googleapis.com/auth/chrome.management.telemetry.readonly']);
    expect(tools['google_licensing_list_assignments']?.riskLevel).toBe('write');
    expect(src('src/integrations/workspace/premium-suite.ts')).not.toContain('as any');
  });
});
