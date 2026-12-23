import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { analyticsBreadthModule } from '../src/integrations/services/analytics-breadth.js';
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

describe('P1 #10 — Analytics & marketing breadth (live-Discovery-verified shapes)', () => {
  it('registers all 16 analytics breadth tools', () => {
    expect(analyticsBreadthModule.tools).toHaveLength(16);
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_youtube_analytics_query', 'google_analytics_create_property', 'google_analytics_update_property',
      'google_analytics_list_data_streams', 'google_searchconsole_add_site', 'google_searchconsole_submit_sitemap',
      'google_searchconsole_inspect_url', 'google_postmaster_list_domains', 'google_postmaster_query_domain_stats',
    ]) expect(names, name).toContain(name);
  });

  it('queries YouTube Analytics reports with metric/dimension params', async () => {
    const fetchMock = mockFetch({ rows: [['views', 100]] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(analyticsBreadthModule, 'google_youtube_analytics_query', {
      ids: 'channel://UC123', metrics: 'views,estimatedMinutesWatched', startDate: '2026-01-01', endDate: '2026-01-31',
    });
    const [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://youtubeanalytics.googleapis.com/v2/reports');
    expect(url).toContain('metrics=views%2CestimatedMinutesWatched');
  });

  it('submits a sitemap at the verified Search Console path', async () => {
    const fetchMock = mockFetch({});
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(analyticsBreadthModule, 'google_searchconsole_submit_sitemap', {
      siteUrl: 'https://example.com/', feedpath: 'https://example.com/sitemap.xml',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://searchconsole.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fexample.com%2F/sitemaps/https%3A%2F%2Fexample.com%2Fsitemap.xml');
    expect(init.method).toBe('PUT');
  });

  it('queries domain stats at the Postmaster :query path', async () => {
    const fetchMock = mockFetch({ rows: [] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(analyticsBreadthModule, 'google_postmaster_query_domain_stats', {
      domain: 'domains/example.com', startTime: '2026-01-01T00:00:00Z', endTime: '2026-01-31T00:00:00Z',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://gmailpostmastertools.googleapis.com/v2/domains/example.com/domainStats:query');
    expect(JSON.parse(String(init.body)).startTime).toBe('2026-01-01T00:00:00Z');
  });

  it('classifies destructive operations and never exposes read tools', () => {
    expect(analyticsBreadthModule.tools.every((t) => t.riskLevel !== 'read')).toBe(true);
    const tools = Object.fromEntries(analyticsBreadthModule.tools.map((t) => [t.name, t]));
    for (const name of ['google_searchconsole_delete_site', 'google_searchconsole_delete_sitemap']) {
      expect(tools[name]?.riskLevel, name).toBe('destructive');
    }
  });

  it('uses the shared helper and no as-any', () => {
    const source = src('src/integrations/services/analytics-breadth.ts');
    expect(source).toContain("from '../rest-helpers.js'");
    expect(source).not.toContain('as any');
  });
});
