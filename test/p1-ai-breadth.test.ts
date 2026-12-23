import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { aiBreadthModule } from '../src/integrations/ai/ai-breadth.js';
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

async function runTool(mod: IntegrationModule, toolName: string, rawArgs: Record<string, unknown>, apiKey?: string) {
  const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
  registry.registerModule(mod);
  const engine = new ExecutionEngine({
    registry, logger: createLogger({ level: 'silent' }),
    getAuthClient: async () => authClient as never, apiKey,
  });
  return await engine.execute({ toolName, rawArgs });
}

function src(rel: string): string {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

describe('P1 #9 — AI breadth (live-Discovery-verified shapes)', () => {
  it('registers all 18 AI breadth tools', () => {
    expect(aiBreadthModule.tools).toHaveLength(18);
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_gemini_batch_generate', 'google_gemini_list_batches', 'google_gemini_create_file_search_store',
      'google_gemini_upload_file', 'google_gemini_delete_file',
      'google_vertex_create_rag_corpus', 'google_vertex_create_index', 'google_vertex_create_reasoning_engine',
      'google_vertex_create_agent_session', 'google_vertex_list_agent_sessions',
    ]) expect(names, name).toContain(name);
  });

  it('posts Gemini batch generate with the API key header', async () => {
    const fetchMock = mockFetch({ name: 'batches/b1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(aiBreadthModule, 'google_gemini_batch_generate', {
      model: 'models/gemini-2.5-flash',
      requests: [{ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }],
    }, 'test-key');
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:batchGenerateContent');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
  });

  it('requires an API key for Gemini tools', async () => {
    const fetchMock = mockFetch({});
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await expect(runTool(aiBreadthModule, 'google_gemini_list_batches', { name: 'models/gemini-2.5-flash' })).rejects.toThrow(/GOOGLE_API_KEY/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('creates a Vertex RAG corpus at the verified parent path', async () => {
    const fetchMock = mockFetch({ name: 'ragCorpora/r1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(aiBreadthModule, 'google_vertex_create_rag_corpus', {
      project: 'p1', region: 'us-central1', displayName: 'docs',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://aiplatform.googleapis.com/v1/projects/p1/locations/us-central1/ragCorpora');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-token');
    expect(JSON.parse(String(init.body)).displayName).toBe('docs');
  });

  it('creates an Agent Engine session at the reasoningEngines sessions path', async () => {
    const fetchMock = mockFetch({ id: 's1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(aiBreadthModule, 'google_vertex_create_agent_session', {
      reasoningEngine: 'projects/p1/locations/us-central1/reasoningEngines/e1', userId: 'u1',
    });
    const [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://aiplatform.googleapis.com/v1/projects/p1/locations/us-central1/reasoningEngines/e1/sessions');
  });

  it('marks billable tools and never exposes read tools', () => {
    expect(aiBreadthModule.tools.every((t) => t.riskLevel !== 'read')).toBe(true);
    expect(aiBreadthModule.tools.filter((t) => t.billable === true).length).toBeGreaterThanOrEqual(4);
    const source = src('src/integrations/ai/ai-breadth.ts');
    // No context caching in the published v1beta Discovery doc — documented, not invented.
    expect(source).toContain('cachedContents');
    expect(source).not.toContain('as any');
  });
});
