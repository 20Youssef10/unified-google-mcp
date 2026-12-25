import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { loadApprovedManifest, bundledManifestPath } from '../src/discovery/discovery-engine.js';
import { isWriteScope, SCOPE_PRESETS } from '../src/auth/types.js';
import { createGooglePlatformsModule } from '../src/integrations/platforms/google-platforms.js';
import { createLogger } from '../src/logging/logger.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { SERVER_VERSION } from '../src/version.js';

function makeFetchMock(body = '{}') {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => (typeof body === 'string' ? JSON.parse(body || '{}') : body),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    headers: { get: () => 'application/json' },
  });
}

async function runWith(
  tool: Parameters<ToolRegistry['registerDynamicTool']>[0],
  args: Record<string, unknown>,
  _fetchFn: typeof fetch,
  readOnly = false,
) {
  const registry = new ToolRegistry({ policy: { readOnly, requireConfirmation: true } });
  registry.registerDynamicTool(tool);
  const engine = new ExecutionEngine({
    registry,
    logger: createLogger({ level: 'silent' }),
    getAuthClient: async () => ({
      getRequestHeaders: async () => ({ authorization: 'Bearer test-access-token' }),
    }) as never,
  });
  return engine.execute({ toolName: tool.name, rawArgs: args });
}

describe('v1.0.0 npm packaging and CLI readiness', () => {
  it('publishes package metadata, dual bins and excludes private review docs', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string;
      name: string;
      bin: Record<string, string>;
      files: string[];
      publishConfig: { access: string };
    };
    expect(pkg.name).toBe('unified-google-mcp');
    expect(pkg.version).toBe(SERVER_VERSION);
    expect(pkg.version).toMatch(/^1\./);
    expect(pkg.bin['unified-google-mcp']).toBe('./dist/index.js');
    expect(pkg.bin['google-ecosystem-mcp']).toBe('./dist/index.js');
    expect(pkg.files).toContain('config');
    expect(pkg.files).toContain('!docs/review');
    expect(pkg.publishConfig.access).toBe('public');
    const indexSrc = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
    expect(indexSrc.startsWith('#!/usr/bin/env node')).toBe(true);
    expect(indexSrc).toContain("'--version'");
    expect(indexSrc).toContain("'--help'");
  });

  it('falls back to the bundled manifest when default relative path is absent', async () => {
    const bundled = await loadApprovedManifest(bundledManifestPath());
    expect(bundled.entries.length).toBeGreaterThan(1000);
    const missingCustom = await loadApprovedManifest('/nonexistent/custom-manifest.json');
    expect(missingCustom.entries).toEqual([]);
  });
});

describe('v1.0.0 OAuth scope presets', () => {
  it('exposes discovery-read, admanager and photos-library presets with valid scope semantics', () => {
    for (const id of ['discovery-read', 'admanager', 'photos-library']) {
      expect(SCOPE_PRESETS[id], `Missing preset ${id}`).toBeTruthy();
      expect(SCOPE_PRESETS[id]!.scopes.length).toBeGreaterThan(0);
    }
    for (const s of SCOPE_PRESETS['discovery-read']!.scopes) {
      expect(isWriteScope(s), `${s} must be read-only`).toBe(false);
    }
    expect(isWriteScope('https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata')).toBe(false);
    expect(isWriteScope('https://www.googleapis.com/auth/photoslibrary.appendonly')).toBe(true);
  });
});

describe('v1.0.0 Photos Library and Ad Manager curated tools', () => {
  it('uploads raw bytes to Photos /v1/uploads with octet-stream and raw protocol headers', async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => 'upload-token-abc',
      headers: { get: () => 'text/plain' },
    });
    const tool = createGooglePlatformsModule(fetchFn as unknown as typeof fetch).tools.find(
      (t) => t.name === 'google_photos_library_upload_bytes',
    )!;
    const base64 = Buffer.from('fake-jpeg-bytes').toString('base64');
    const res = await runWith(tool, { base64Data: base64, contentType: 'image/jpeg', fileName: 'a.jpg' }, fetchFn, false);
    expect(res.data).toMatchObject({ uploadToken: 'upload-token-abc' });
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://photoslibrary.googleapis.com/v1/uploads');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['x-goog-upload-protocol']).toBe('raw');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/octet-stream');
    expect(Buffer.isBuffer(init.body)).toBe(true);
    // Upload is write-only and blocked in READ_ONLY.
    await expect(runWith(tool, { base64Data: base64, contentType: 'image/jpeg' }, fetchFn, true)).rejects.toThrow();
  });

  it('creates media items and rejects batches above 50 items', async () => {
    const fetchFn = makeFetchMock('{"newMediaItemResults":[]}');
    const tool = createGooglePlatformsModule(fetchFn as unknown as typeof fetch).tools.find(
      (t) => t.name === 'google_photos_library_create_media_items',
    )!;
    await runWith(tool, { items: [{ uploadToken: 'tok1', fileName: 'a.png' }] }, fetchFn, false);
    const [url] = fetchFn.mock.calls[0] as [string];
    expect(url).toBe('https://photoslibrary.googleapis.com/v1/mediaItems:batchCreate');
    const tooMany = Array.from({ length: 51 }, (_, i) => ({ uploadToken: `tok${i}` }));
    await expect(runWith(tool, { items: tooMany }, fetchFn, false)).rejects.toThrow();
  });

  it('lists app-created albums with the post-2025 read scope and calls fixed host', async () => {
    const fetchFn = makeFetchMock('{"albums":[]}');
    const tool = createGooglePlatformsModule(fetchFn as unknown as typeof fetch).tools.find(
      (t) => t.name === 'google_photos_library_list_albums',
    )!;
    expect(tool.riskLevel).toBe('read');
    expect(tool.requiredScopes).toEqual(['https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata']);
    await runWith(tool, {}, fetchFn, true);
    const [url] = fetchFn.mock.calls[0] as [string];
    expect(String(url)).toBe('https://photoslibrary.googleapis.com/v1/albums?pageSize=50');
  });

  it('exposes Ad Manager REST v1 reads using admanager.readonly scope', async () => {
    const fetchFn = makeFetchMock('{"networks":[]}');
    const mod = createGooglePlatformsModule(fetchFn as unknown as typeof fetch);
    const networks = mod.tools.find((t) => t.name === 'google_admanager_list_networks')!;
    const orders = mod.tools.find((t) => t.name === 'google_admanager_list_orders')!;
    const runReport = mod.tools.find((t) => t.name === 'google_admanager_run_report')!;
    for (const t of [networks, orders, runReport]) {
      expect(t.riskLevel).toBe('read');
      expect(t.requiredScopes).toEqual(['https://www.googleapis.com/auth/admanager.readonly']);
      expect(t.readOnlyHint).toBe(true);
    }
    await runWith(networks, {}, fetchFn, true);
    expect(String(fetchFn.mock.calls[0]?.[0])).toBe('https://admanager.googleapis.com/v1/networks');
    await runWith(orders, { parent: 'networks/12345678' }, fetchFn, true);
    expect(String(fetchFn.mock.calls[1]?.[0])).toContain('/v1/networks/12345678/orders');
    await runWith(runReport, { name: 'networks/12345678/reports/987654' }, fetchFn, true);
    expect(String(fetchFn.mock.calls[2]?.[0])).toBe('https://admanager.googleapis.com/v1/networks/12345678/reports/987654:run');
    // Invalid parent is rejected before network access.
    await expect(runWith(orders, { parent: 'https://evil.example.com' }, fetchFn, true)).rejects.toThrow();
  });
});
