import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { classicAiExtrasModule } from '../src/integrations/cloud/classic-ai-extras.js';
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

describe('P2 #14 — Classic + premium AI extras (live-Discovery-verified shapes)', () => {
  it('registers all 13 classic AI extra tools', () => {
    expect(classicAiExtrasModule.tools).toHaveLength(13);
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_translate_batch_translate_text', 'google_translate_document', 'google_translate_detect_language',
      'google_translate_list_supported_languages_v3', 'google_vision_async_batch_annotate', 'google_vision_annotate_file',
      'google_speech_long_running_transcribe', 'google_speech_get_operation', 'google_tts_list_voices',
      'google_tts_synthesize_long_audio', 'google_language_classify_text', 'google_language_moderate_text',
      'google_language_analyze_syntax',
    ]) expect(names, name).toContain(name);
  });

  it('posts batch translation at the verified :batchTranslateText path', async () => {
    const fetchMock = mockFetch({ name: 'operations/op1' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(classicAiExtrasModule, 'google_translate_batch_translate_text', {
      parent: 'projects/p1/locations/global', sourceLanguageCode: 'en', targetLanguageCodes: ['fr'],
      inputGcsUri: 'gs://b/in/', outputGcsUri: 'gs://b/out/',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://translation.googleapis.com/v3/projects/p1/locations/global:batchTranslateText');
    const body = JSON.parse(String(init.body));
    expect(body.targetLanguageCodes).toEqual(['fr']);
    expect(body.inputConfigs[0].gcsSource.inputUri).toBe('gs://b/in/');
  });

  it('posts long-running speech recognition with GCS audio uri', async () => {
    const fetchMock = mockFetch({ name: 'operations/op2' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(classicAiExtrasModule, 'google_speech_long_running_transcribe', {
      gcsUri: 'gs://b/audio.flac', languageCode: 'en-US',
    });
    const [url, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://speech.googleapis.com/v1/speech:longrunningrecognize');
    expect(JSON.parse(String(init.body)).audio.uri).toBe('gs://b/audio.flac');
  });

  it('uses the correct Vision asyncBatchAnnotate and NL moderateText paths', async () => {
    const fetchMock = mockFetch({});
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(classicAiExtrasModule, 'google_vision_async_batch_annotate', {
      requests: [{ image: { source: { gcsImageUri: 'gs://b/img.jpg' } }, features: [{ type: 'LABEL_DETECTION' }] }],
      outputGcsUriPrefix: 'gs://b/out/',
    });
    let [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://vision.googleapis.com/v1/images:asyncBatchAnnotate');
    (fetchMock as ReturnType<typeof vi.fn>).mockClear();
    await runTool(classicAiExtrasModule, 'google_language_moderate_text', { content: 'some text' });
    [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://language.googleapis.com/v2/documents:moderateText');
  });

  it('marks billable tools and never exposes read tools', () => {
    expect(classicAiExtrasModule.tools.every((t) => t.riskLevel !== 'read')).toBe(true);
    const tools = Object.fromEntries(classicAiExtrasModule.tools.map((t) => [t.name, t]));
    expect(tools['google_translate_batch_translate_text']?.billable).toBe(true);
    expect(tools['google_speech_long_running_transcribe']?.billable).toBe(true);
    expect(tools['google_tts_synthesize_long_audio']?.billable).toBe(true);
    expect(src('src/integrations/cloud/classic-ai-extras.ts')).not.toContain('as any');
  });
});
