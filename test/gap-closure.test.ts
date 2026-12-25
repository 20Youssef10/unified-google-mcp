import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ApprovedManifestSchema, buildSafeDiscoveryUrl, READ_ONLY_NON_GET_METHODS } from '../src/discovery/discovery-engine.js';
import { buildApprovedDiscoveryTool } from '../src/discovery/rest-adapter.js';
import { OFFICIAL_GOOGLE_MCP_ENDPOINTS, PROXYABLE_CLOUD_ENDPOINTS } from '../src/integrations/mcp-proxy/official-endpoints.js';
import { createProxyModule } from '../src/integrations/mcp-proxy/proxy-module.js';
import { createGooglePlatformsModule } from '../src/integrations/platforms/google-platforms.js';
import { isWriteScope, SCOPE_PRESETS, scopeSatisfiedBy } from '../src/auth/types.js';
import { createLogger } from '../src/logging/logger.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';

const root = process.cwd();
/**
 * Committed snapshot of the 2026-12-24 gap audit (docs/review/ is gitignored,
 * so CI reads the fixture extracted from that document).
 */
const auditFixture = JSON.parse(
  readFileSync(join(root, 'test/fixtures/gap-audit.json'), 'utf8'),
) as { officialEndpoints: string[]; discoveryApis: string[] };
const manifest = ApprovedManifestSchema.parse(
  JSON.parse(readFileSync(join(root, 'config/discovery-approved.json'), 'utf8')),
);

/** APIs whose Discovery document was unavailable upstream (404/502) at generation time. */
const UPSTREAM_UNAVAILABLE = new Set([
  'mybusinessqanda', 'contentwarehouse', 'datalabeling', 'rapidmigrationassessment', 'poly',
]);

function auditMissingApis(): string[] {
  return auditFixture.discoveryApis;
}

function auditMissingEndpoints(): string[] {
  return auditFixture.officialEndpoints;
}

describe('gap closure — official remote MCP endpoints', () => {
  it('registers every official endpoint named in the gap audit plus the 5 Vertex toolsets', () => {
    const values: ReadonlySet<string> = new Set<string>(Object.values(OFFICIAL_GOOGLE_MCP_ENDPOINTS));
    const expected = auditMissingEndpoints();
    expect(expected.length).toBeGreaterThanOrEqual(24);
    for (const url of expected) {
      expect(values.has(url), `Missing official endpoint ${url}`).toBe(true);
    }
    for (const toolset of ['notebook', 'endpoints', 'models', 'tuning', 'retrieval']) {
      expect(values.has(`https://aiplatform.googleapis.com/mcp/${toolset}`)).toBe(true);
    }
    // All endpoints must satisfy the connector's fixed-host assertion.
    for (const url of values) {
      const parsed = new URL(url);
      expect(parsed.protocol).toBe('https:');
      expect(parsed.hostname.endsWith('.googleapis.com')).toBe(true);
    }
  });

  it('exposes the expanded catalogue through google_proxy_* tools', () => {
    const mod = createProxyModule();
    const listTools = mod.tools.find((t) => t.name === 'google_proxy_list_tools')!;
    const callTool = mod.tools.find((t) => t.name === 'google_proxy_call_tool')!;
    for (const url of auditMissingEndpoints()) {
      const key = Object.entries(OFFICIAL_GOOGLE_MCP_ENDPOINTS).find(([, v]) => v === url)?.[0];
      expect(key, `No key for ${url}`).toBeTruthy();
      expect(listTools.inputSchema.safeParse({ server: key }).success).toBe(true);
      expect(callTool.inputSchema.safeParse({ server: key, tool: 't', arguments: {} }).success).toBe(true);
    }
    expect(PROXYABLE_CLOUD_ENDPOINTS.length).toBeGreaterThanOrEqual(80);
    expect(callTool.riskLevel).toBe('external_send');
  });
});

describe('gap closure — approval-gated Discovery manifest', () => {
  it('covers every audit-listed Discovery API with a live Discovery document', () => {
    const missing = auditMissingApis();
    expect(missing.length).toBe(218);
    const covered = new Set(manifest.entries.map((e) => e.apiName));
    for (const api of missing) {
      if (UPSTREAM_UNAVAILABLE.has(api)) continue;
      expect(covered.has(api), `Discovery API ${api} has no approved entry`).toBe(true);
    }
    expect(manifest.entries.length).toBeGreaterThanOrEqual(500);
    expect(new Set(manifest.entries.map((e) => e.toolName)).size).toBe(manifest.entries.length);
  });

  it('satisfies the T-1 scope and risk invariants for every entry', () => {
    const ro = new Set(SCOPE_PRESETS['everything-ro']!.scopes);
    for (const e of manifest.entries) {
      expect(new URL(e.rootUrl).hostname.endsWith('.googleapis.com')).toBe(true);
      expect(e.pathTemplate.includes('..')).toBe(false);
      if (e.riskLevel === 'read') {
        expect(
          e.httpMethod === 'GET' || READ_ONLY_NON_GET_METHODS.has(e.methodId),
          `${e.toolName} is read but uses ${e.httpMethod} ${e.methodId}`,
        ).toBe(true);
        expect(e.requiredScopes.some((s) => isWriteScope(s)), `${e.toolName} requires a write scope`).toBe(false);
        for (const scope of e.requiredScopes) {
          expect(
            scopeSatisfiedBy(scope, ro, { allowDriveReadForFile: true }),
            `${e.toolName} scope ${scope} is not covered by everything-ro`,
          ).toBe(true);
        }
      } else if (e.riskLevel === 'write') {
        expect(e.requiredScopes.length, `${e.toolName} is write without a scope`).toBeGreaterThan(0);
      }
    }
  });

  it('encodes {+param} resource paths safely and blocks traversal / injectable characters', () => {
    const entry = {
      toolName: 'google_discovery_drivelabels_labels_get',
      apiName: 'drivelabels',
      version: 'v2',
      methodId: 'drivelabels.labels.get',
      httpMethod: 'GET' as const,
      rootUrl: 'https://drivelabels.googleapis.com/',
      pathTemplate: 'v2/{+name}',
      requiredScopes: [],
      riskLevel: 'read' as const,
    };
    expect(buildSafeDiscoveryUrl(entry, { name: 'labels/abc-123' })).toBe(
      'https://drivelabels.googleapis.com/v2/labels/abc-123',
    );
    expect(buildSafeDiscoveryUrl(entry, { name: 'labels/a b' })).toBe(
      'https://drivelabels.googleapis.com/v2/labels/a%20b',
    );
    for (const bad of ['../admin', 'a/../b', 'a?key=x', 'a#frag', 'a\\b']) {
      expect(() => buildSafeDiscoveryUrl(entry, { name: bad }), bad).toThrow(/Unsafe/i);
    }
    expect(() => buildSafeDiscoveryUrl(entry, {})).toThrow(/Missing required/i);
  });

  it('executes an approved {+parent} Discovery entry with mocked fetch', async () => {
    const entry = manifest.entries.find((e) => e.pathTemplate.includes('{+'))!;
    expect(entry).toBeTruthy();
    const paramName = /\{(?:\+)?([a-zA-Z0-9_]+)\}/.exec(entry.pathTemplate)![1]!;
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
      headers: { get: () => 'application/json' },
    });
    const tool = buildApprovedDiscoveryTool(entry, fetchFn as unknown as typeof fetch);
    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerDynamicTool(tool);
    await new ExecutionEngine({
      registry,
      logger: createLogger({ level: 'silent' }),
      getAuthClient: async () => ({ getRequestHeaders: async () => ({ authorization: 'Bearer test-token' }) }) as never,
    }).execute({ toolName: tool.name, rawArgs: { pathParams: { [paramName]: 'projects/p/locations/us' } } });
    expect(fetchFn).toHaveBeenCalledOnce();
    const [url, init] = fetchFn.mock.calls[0] as [URL, RequestInit];
    expect(url.hostname.endsWith('.googleapis.com')).toBe(true);
    expect(url.pathname).not.toContain('..');
    expect((init as { redirect?: string }).redirect).toBe('error');
  });
});

describe('gap closure — non-Discovery Google platforms', () => {
  const mod = createGooglePlatformsModule();

  it('exposes curated tools for Photos Picker, Maps Platform, Model Armor, Cloud Quotas and Google Ads', () => {
    const names = mod.tools.map((t) => t.name);
    for (const expected of [
      'google_photos_picker_create_session',
      'google_photos_picker_get_session',
      'google_photos_picker_delete_session',
      'google_photos_picker_list_media_items',
      'google_maps_optimize_tours',
      'google_maps_aerial_lookup_video_metadata',
      'google_maps_aerial_render_video',
      'google_maps_tiles_create_session',
      'google_maps_static_map',
      'google_maps_street_view_static',
      'google_maps_isochrones_generate',
      'google_model_armor_list_templates',
      'google_model_armor_sanitize_user_prompt',
      'google_model_armor_sanitize_model_response',
      'google_cloud_quotas_list_quota_infos',
      'google_cloud_quotas_list_quota_preferences',
      'google_ads_search',
    ]) {
      expect(names, `Missing ${expected}`).toContain(expected);
    }
    // Every read tool has a read-only scope covered by everything-ro and a readOnlyHint.
    const ro = new Set(SCOPE_PRESETS['everything-ro']!.scopes);
    for (const t of mod.tools) {
      expect(t.description.startsWith(`[${t.riskLevel}]`)).toBe(true);
      if (t.riskLevel === 'read') {
        expect(t.readOnlyHint).toBe(true);
        for (const s of t.requiredScopes) {
          expect(scopeSatisfiedBy(s, ro, { allowDriveReadForFile: true })).toBe(true);
          expect(isWriteScope(s)).toBe(false);
        }
      }
      if (t.billable) expect(t.riskLevel).not.toBe('read');
    }
    expect(mod.tools.find((t) => t.name === 'google_photos_picker_delete_session')?.riskLevel).toBe('destructive');
  });

  it('calls the fixed Photos Picker host with bearer auth and redirect guard', async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ sessionId: 'sess-1' }),
      text: async () => '{"sessionId":"sess-1"}',
      headers: { get: () => 'application/json' },
    });
    const tool = createGooglePlatformsModule(fetchFn as unknown as typeof fetch).tools.find(
      (t) => t.name === 'google_photos_picker_get_session',
    )!;
    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerDynamicTool(tool);
    const result = await new ExecutionEngine({
      registry,
      logger: createLogger({ level: 'silent' }),
      getAuthClient: async () => ({ getRequestHeaders: async () => ({ authorization: 'Bearer picker-token' }) }) as never,
    }).execute({ toolName: tool.name, rawArgs: { sessionId: 'sess-1' } });
    expect(result.data).toMatchObject({ sessionId: 'sess-1' });
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://photospicker.googleapis.com/v1/sessions/sess-1');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer picker-token');
    expect(init.redirect).toBe('error');
  });

  it('rejects invalid Google Ads customer IDs before making a network call', async () => {
    const fetchFn = vi.fn();
    const tool = createGooglePlatformsModule(fetchFn as unknown as typeof fetch).tools.find(
      (t) => t.name === 'google_ads_search',
    )!;
    const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
    registry.registerDynamicTool(tool);
    await expect(
      new ExecutionEngine({
        registry,
        logger: createLogger({ level: 'silent' }),
        getAuthClient: async () => ({ getRequestHeaders: async () => ({ authorization: 'Bearer ads-token' }) }) as never,
      }).execute({ toolName: tool.name, rawArgs: { customerId: '123-456-7890', query: 'SELECT campaign.id FROM campaign' } }),
    ).rejects.toThrow(/customerId must be/);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(tool.inputSchema.safeParse({ customerId: '1234567890', query: 'SELECT 1' }).success).toBe(true);
  });

  it('routes Model Armor calls to the regional endpoint and rejects global', async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ sanitizationResult: {} }),
      text: async () => '{"sanitizationResult":{}}',
      headers: { get: () => 'application/json' },
    });
    const tool = createGooglePlatformsModule(fetchFn as unknown as typeof fetch).tools.find(
      (t) => t.name === 'google_model_armor_sanitize_user_prompt',
    )!;
    const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
    registry.registerDynamicTool(tool);
    const engine = new ExecutionEngine({
      registry,
      logger: createLogger({ level: 'silent' }),
      getAuthClient: async () => ({ getRequestHeaders: async () => ({ authorization: 'Bearer ma-token' }) }) as never,
    });
    await engine.execute({
      toolName: tool.name,
      rawArgs: { project: 'my-project-123', location: 'us-central1', template: 'tpl1', prompt: 'hello' },
    });
    const [url] = fetchFn.mock.calls[0] as [URL | string];
    expect(String(url)).toBe(
      'https://modelarmor.us-central1.rep.googleapis.com/v1/projects/my-project-123/locations/us-central1/templates/tpl1:sanitizeUserPrompt',
    );
    await expect(
      engine.execute({
        toolName: tool.name,
        rawArgs: { project: 'my-project-123', location: 'global', template: 'tpl1', prompt: 'hello' },
      }),
    ).rejects.toThrow(/regional location/);
  });
});
