import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { createMapsBreadthModule } from '../src/integrations/maps/maps-breadth.js';
import type { IntegrationModule } from '../src/integrations/types.js';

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
  const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
  registry.registerModule(mod);
  const engine = new ExecutionEngine({ registry, logger: createLogger({ level: 'silent' }), getAuthClient: async () => ({}) as never, apiKey: 'test-key' });
  return await engine.execute({ toolName, rawArgs });
}

function src(rel: string): string {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

describe('P2 #12 — Maps breadth (live-Discovery-verified shapes)', () => {
  it('registers all 8 Maps breadth tools', () => {
    expect(createMapsBreadthModule().tools).toHaveLength(8);
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_maps_autocomplete', 'google_maps_place_photo', 'google_maps_solar_building_insights',
      'google_maps_solar_data_layers', 'google_maps_solar_geotiff', 'google_maps_snap_to_roads',
      'google_maps_nearest_roads', 'google_maps_geolocate',
    ]) expect(names, name).toContain(name);
  });

  it('posts Places autocomplete with the field mask header', async () => {
    const fetchMock = mockFetch({ suggestions: [] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(createMapsBreadthModule(), 'google_maps_autocomplete', { input: 'Eiffel' });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://places.googleapis.com/v1/places:autocomplete');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe('test-key');
    expect(headers['X-Goog-FieldMask']).toContain('suggestions.placePrediction.placeId');
    expect(JSON.parse(String(init.body)).input).toBe('Eiffel');
  });

  it('uses Solar findClosest with dotted location query params', async () => {
    const fetchMock = mockFetch({ solarPotential: {} });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(createMapsBreadthModule(), 'google_maps_solar_building_insights', { latitude: 37.42, longitude: -122.08 });
    const [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://solar.googleapis.com/v1/buildingInsights:findClosest');
    expect(url).toContain('location.latitude=37.42');
    expect(url).toContain('location.longitude=-122.08');
  });

  it('keeps the API key in the header for Geolocation (LOW-001)', async () => {
    const fetchMock = mockFetch({ location: { lat: 1, lng: 2 } });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(createMapsBreadthModule(), 'google_maps_geolocate', {
      wifiAccessPoints: [{ macAddress: '00:11:22:33:44:55' }],
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://www.googleapis.com/geolocation/v1/geolocate');
    expect(url).not.toContain('key=');
    expect((init.headers as Record<string, string>)['X-Goog-Api-Key']).toBe('test-key');
  });

  it('exposes all 8 tools as read with no OAuth scopes', () => {
    const tools = createMapsBreadthModule().tools;
    expect(tools.every((t) => t.riskLevel === 'read' && t.requiredScopes.length === 0)).toBe(true);
    expect(src('src/integrations/maps/maps-breadth.ts')).not.toContain('as any');
  });
});
