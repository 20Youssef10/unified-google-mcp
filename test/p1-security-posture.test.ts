import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { securityPostureModule } from '../src/integrations/cloud/security-posture.js';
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

describe('P1 #7 — Security posture APIs (live-Discovery-verified shapes)', () => {
  it('registers all 21 security posture tools on the platform', () => {
    expect(securityPostureModule.tools).toHaveLength(21);
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_securitycenter_list_sources', 'google_securitycenter_list_findings', 'google_securitycenter_set_finding_state',
      'google_policy_troubleshooter_check_access',
      'google_orgpolicy_list_policies', 'google_orgpolicy_get_effective_policy',
      'google_recommender_list_recommendations', 'google_cloudasset_search_all_resources', 'google_cloudasset_analyze_iam_policy',
      'google_servicehealth_list_events', 'google_servicehealth_get_location_status',
    ]) expect(names, name).toContain(name);
  });

  it('lists SCC findings at the correct path with filters', async () => {
    const fetchMock = mockFetch({ findings: [{ name: 'f1' }] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(securityPostureModule, 'google_securitycenter_list_findings', {
      parent: 'organizations/123/sources/456', filter: 'state="ACTIVE"',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://securitycenter.googleapis.com/v1/organizations/123/sources/456/findings');
    expect(url).toContain('filter=state%3D%22ACTIVE%22');
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-token');
  });

  it('posts the IAM troubleshoot access tuple', async () => {
    const fetchMock = mockFetch({ verdict: { allowed: true } });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(securityPostureModule, 'google_policy_troubleshooter_check_access', {
      permissions: ['resourcemanager.projects.get'],
      fullResourceName: '//cloudresourcemanager.googleapis.com/projects/p1',
      principalEmail: 'alice@example.com',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://policytroubleshooter.googleapis.com/v1/iam:troubleshoot');
    const body = JSON.parse(String(init.body));
    expect(body.accessTuple).toMatchObject({
      principal: 'alice@example.com',
      fullResourceName: '//cloudresourcemanager.googleapis.com/projects/p1',
    });
  });

  it('uses the :getEffectivePolicy and :searchAllResources suffixes', async () => {
    const fetchMock = mockFetch({});
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(securityPostureModule, 'google_orgpolicy_get_effective_policy', {
      name: 'projects/p1/policies/constraints/compute.disableSerialPortAccess',
    });
    let [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain(':getEffectivePolicy');
    (fetchMock as ReturnType<typeof vi.fn>).mockClear();
    await runTool(securityPostureModule, 'google_cloudasset_search_all_resources', {
      scope: 'organizations/123', query: 'type:compute.googleapis.com/Instance',
    });
    [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://cloudasset.googleapis.com/v1/organizations/123:searchAllResources');
  });

  it('classifies APIs without a read-only scope as write and keeps real read scopes as read', () => {
    const tools = Object.fromEntries(securityPostureModule.tools.map((t) => [t.name, t]));
    expect(tools['google_securitycenter_list_findings']?.riskLevel).toBe('write');
    expect(tools['google_policy_troubleshooter_check_access']?.riskLevel).toBe('write');
    expect(tools['google_cloudasset_search_all_resources']?.riskLevel).toBe('write');
    expect(tools['google_orgpolicy_list_policies']?.riskLevel).toBe('read');
    expect(tools['google_servicehealth_list_events']?.riskLevel).toBe('read');
    expect(tools['google_orgpolicy_list_policies']?.requiredScopes).toEqual(['https://www.googleapis.com/auth/organizationpolicy.readonly']);
  });

  it('uses the shared Headers-safe helper and path validator', () => {
    const source = src('src/integrations/cloud/security-posture.ts');
    expect(source).toContain("from '../rest-helpers.js'");
    expect(source).toContain('resourcePath(');
    expect(source).not.toContain('as any');
    const helper = src('src/integrations/rest-helpers.ts');
    expect(helper).toContain("redirect: 'error'");
    expect(helper).toContain('signal: ctx.abortSignal');
  });
});
