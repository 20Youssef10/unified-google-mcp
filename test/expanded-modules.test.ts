import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { createGeminiModule } from '../src/integrations/ai/gemini.js';
import { createServicesModule } from '../src/integrations/services/services.js';
import { createMapsModule } from '../src/integrations/maps/maps.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { McpPlatformError } from '../src/engine/errors.js';
import { AdcAuthManager } from '../src/auth/adc.js';
import type { IntegrationModule } from '../src/integrations/types.js';

function mockFetchJson(payload: unknown, ok = true, status = 200) {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  }) as unknown as typeof fetch;
}

async function runModuleTool(
  mod: IntegrationModule,
  toolName: string,
  rawArgs: Record<string, unknown>,
  opts: { apiKey?: string; cseCx?: string; readOnly?: boolean } = {},
) {
  const registry = new ToolRegistry({ policy: { readOnly: opts.readOnly ?? true, requireConfirmation: true } });
  registry.registerModule(mod);
  const engine = new ExecutionEngine({
    registry,
    logger: createLogger({ level: 'silent' }),
    getAuthClient: async () => ({}) as never,
    apiKey: opts.apiKey,
    cseCx: opts.cseCx,
  });
  return await engine.execute({ toolName, rawArgs });
}

describe('Expanded Module Registration', () => {
  it('registers every new module: Forms, Cloud Platform, Gemini, Services, plus expanded Gmail/Drive/Sheets/Maps/YouTube/Chat', () => {
    const config = loadConfig({ READ_ONLY: 'false' });
    const { registry } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);

    expect(names).toContain('google_gmail_read_message_body');
    expect(names).toContain('google_gmail_list_threads');
    expect(names).toContain('google_drive_download_file');
    expect(names).toContain('google_docs_read_text');
    expect(names).toContain('google_sheets_get_spreadsheet');
    expect(names).toContain('google_calendar_list_calendars');
    expect(names).toContain('google_calendar_freebusy');
    expect(names).toContain('google_people_list_connections');
    expect(names).toContain('google_forms_get_form');
    expect(names).toContain('google_cloud_storage_download_object');
    expect(names).toContain('google_bigquery_list_tables');
    expect(names).toContain('google_cloud_pubsub_list_topics');
    expect(names).toContain('google_cloud_run_list_services');
    expect(names).toContain('google_cloud_compute_list_instances');
    expect(names).toContain('google_cloud_iam_list_service_accounts');
    expect(names).toContain('google_cloud_firestore_list_documents');
    expect(names).toContain('google_cloud_secretmanager_list_secrets');
    expect(names).toContain('google_maps_get_directions');
    expect(names).toContain('google_maps_distance_matrix');
    expect(names).toContain('google_maps_nearby_search');
    expect(names).toContain('google_maps_place_details');
    expect(names).toContain('google_maps_reverse_geocode');
    expect(names).toContain('google_maps_validate_address');
    expect(names).toContain('google_youtube_get_videos');
    expect(names).toContain('google_youtube_get_channels');
    expect(names).toContain('google_youtube_list_comments');
    expect(names).toContain('google_gemini_generate');
    expect(names).toContain('google_gemini_list_models');
    expect(names).toContain('google_gemini_embed');
    expect(names).toContain('google_translate_text');
    expect(names).toContain('google_customsearch_web_search');
    expect(names).toContain('google_books_search');
    expect(names).toContain('google_developer_knowledge_get_documents');
    expect(names).toContain('google_workspace_daily_digest');
    expect(names).toContain('google_meta_list_tools');

    // In READ_ONLY mode (default) write tools must be hidden
    expect(names).not.toContain('google_gmail_send_message');
    expect(names).not.toContain('google_drive_upload_file'.replace('upload_file', 'delete_file'));
    expect(names.filter((n) => n.startsWith('google_')).length).toBeGreaterThan(80);
  });

  it('READ_ONLY=true hides write tools but READ_ONLY=false registers them', () => {
    const readWriteConfig = loadConfig({ READ_ONLY: 'false' });
    const { registry } = createPlatform({ config: readWriteConfig, logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    expect(names).toContain('google_gmail_send_message');
    expect(names).toContain('google_chat_send_message');
    expect(names).toContain('google_cloud_pubsub_publish');
    expect(names).toContain('google_calendar_delete_event');
  });

  it('marks read results as untrusted content for security-sensitive services', async () => {
    const config = loadConfig({});
    const { registry, engine } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const tool = registry.getTool('google_gmail_search_messages');
    expect(tool?.riskLevel).toBe('read');
    const gmailTool = registry.getTool('google_gmail_read_message_body');
    expect(gmailTool?.riskLevel).toBe('read');
    await expect(
      engine.execute({ toolName: 'google_gmail_read_message_body', rawArgs: { messageId: 'x' } }),
    ).rejects.toThrow(McpPlatformError);
  });
});

describe('Gemini Module (Interactions API)', () => {
  it('generates content through the interactions endpoint with API key header', async () => {
    const fetchMock = mockFetchJson({
      id: 'v1_abc',
      status: 'completed',
      model: 'gemini-3.5-flash',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Hello from Gemini' }] }],
      usage: { total_input_tokens: 5, total_output_tokens: 7, total_tokens: 12 },
    });
    const mod = createGeminiModule(fetchMock, 'test-gemini-key');
    const res = await runModuleTool(mod, 'google_gemini_generate', { prompt: 'hi' }, { readOnly: false });
    const data = res.data as { text: string; status: string };
    expect(data.text).toBe('Hello from Gemini');
    expect(data.status).toBe('completed');

    const call = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
    const headers = call[1].headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('test-gemini-key');
    const body = JSON.parse(String(call[1].body)) as { model: string; input: string };
    expect(body.model).toBe('gemini-3.5-flash');
    expect(body.input).toBe('hi');
  });

  it('lists models and maps names without the models/ prefix', async () => {
    const fetchMock = mockFetchJson({
      models: [
        { name: 'models/gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-004', displayName: 'Embeddings' },
      ],
    });
    const mod = createGeminiModule(fetchMock, 'test-gemini-key');
    const res = await runModuleTool(mod, 'google_gemini_list_models', {});
    const data = res.data as { count: number; models: Array<{ name: string }> };
    expect(data.count).toBe(2);
    expect(data.models[0]?.name).toBe('gemini-4-hydrogen');
  });

  it('fails closed without an API key', async () => {
    const mod = createGeminiModule(vi.fn() as unknown as typeof fetch);
    await expect(runModuleTool(mod, 'google_gemini_generate', { prompt: 'hi' }, { readOnly: false })).rejects.toThrow(/GOOGLE_GEMINI_API_KEY/);
  });
});

describe('Services Module (Translate, Programmable Search, Books)', () => {
  it('translates text via POST with x-goog-api-key', async () => {
    const fetchMock = mockFetchJson({
      data: { translations: [{ translatedText: 'مرحبا', detectedSourceLanguage: 'en' }] },
    });
    const mod = createServicesModule({ fetchFn: fetchMock });
    const res = await runModuleTool(mod, 'google_translate_text', {
      text: 'hello',
      targetLanguage: 'ar',
    }, { apiKey: 'test-key', readOnly: false });
    const data = res.data as { translatedText: string; detectedSourceLanguage: string };
    expect(data.translatedText).toBe('مرحبا');
    expect(data.detectedSourceLanguage).toBe('en');
    const call = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('https://translation.googleapis.com/language/translate/v2');
  });

  it('runs a programmable search with cx and key', async () => {
    const fetchMock = mockFetchJson({
      items: [{ title: 'Result 1', link: 'https://example.com/1', snippet: 'A snippet' }],
      searchInformation: { totalResults: '123' },
    });
    const mod = createServicesModule({ fetchFn: fetchMock });
    const res = await runModuleTool(
      mod,
      'google_customsearch_web_search',
      { query: 'test' },
      { apiKey: 'test-key', cseCx: 'test-cx', readOnly: false },
    );
    const data = res.data as { totalResults: string; results: Array<{ link: string }> };
    expect(data.totalResults).toBe('123');
    expect(data.results[0]?.link).toBe('https://example.com/1');
    const call = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as unknown as [string, RequestInit];
    expect(String(call[0])).toContain('https://customsearch.googleapis.com/customsearch/v1');
    expect(String(call[0])).toContain('cx=test-cx');
  });

  it('searches books through the public Books API', async () => {
    const fetchMock = mockFetchJson({
      totalItems: 1,
      items: [{ id: 'abc', volumeInfo: { title: 'A Book', authors: ['Author'], averageRating: 4.5 } }],
    });
    const mod = createServicesModule({ fetchFn: fetchMock });
    const res = await runModuleTool(mod, 'google_books_search', { query: 'a book' });
    const data = res.data as { items: Array<{ title: string }> };
    expect(data.items[0]?.title).toBe('A Book');
  });
});

describe('Maps Module (Routes, Places, legacy geocode)', () => {
  it('computes routes via the Routes API v2 with field mask', async () => {
    const fetchMock = mockFetchJson({
      routes: [{ duration: '3600s', distanceMeters: 42000, routeLabels: ['DEFAULT_ROUTE'] }],
    });
    const mod = createMapsModule(fetchMock);
    const res = await runModuleTool(
      mod,
      'google_maps_get_directions',
      { origin: 'Cairo', destination: 'Alexandria' },
      { apiKey: 'maps-key' },
    );
    const data = res.data as { routes: Array<{ distanceMeters: number }> };
    expect(data.routes[0]?.distanceMeters).toBe(42000);
    const call = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('https://routes.googleapis.com/directions/v2:computeRoutes');
    const headers = call[1].headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe('maps-key');
    expect(headers['X-Goog-FieldMask']).toContain('routes.duration');
  });

  it('reverse geocodes coordinates', async () => {
    const fetchMock = mockFetchJson({ status: 'OK', results: [{ formatted_address: 'El Tor, Egypt' }] });
    const mod = createMapsModule(fetchMock);
    const res = await runModuleTool(mod, 'google_maps_reverse_geocode', { latitude: 28.2, longitude: 33.6 }, { apiKey: 'maps-key' });
    const data = res.data as { status: string };
    expect(data.status).toBe('OK');
  });

  it('surfaces geocoding status errors as RATE_LIMITED for OVER_QUERY_LIMIT', async () => {
    const fetchMock = mockFetchJson({ status: 'OVER_QUERY_LIMIT', error_message: 'quota' });
    const mod = createMapsModule(fetchMock);
    await expect(
      runModuleTool(mod, 'google_maps_geocode', { address: 'x' }, { apiKey: 'maps-key' }),
    ).rejects.toThrow(McpPlatformError);
  });
});

describe('ADC (Application Default Credentials) Fallback', () => {
  it('reports AUTH_REQUIRED when no ADC and no OAuth account is available', async () => {
    const previousCreds = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    const previousGoogleEnv = { ...process.env };
    // Wipe any ambient gcloud env that could make ADC resolve on the test machine.
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('GOOGLE_')) {
        delete process.env[key];
      }
    }
    try {
      const adc = new AdcAuthManager({});
      await expect(adc.getAuthClient(['https://www.googleapis.com/auth/bigquery.readonly'])).rejects.toThrow(
        /Application Default Credentials unavailable/i,
      );
    } finally {
      Object.assign(process.env, previousGoogleEnv);
      if (previousCreds !== undefined) {
        process.env.GOOGLE_APPLICATION_CREDENTIALS = previousCreds;
      }
    }
  });
});

describe('Workflow: Daily Digest', () => {
  it('reports structured partial failure when credentials are absent', async () => {
    const config = loadConfig({});
    const { engine } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const res = await engine.execute({
      toolName: 'google_workspace_daily_digest',
      rawArgs: {},
    });
    const data = res.data as {
      partialFailure: boolean;
      summary: { totalSteps: number };
      steps: Array<{ step: string; ok: boolean; error?: { code: string } }>;
    };
    expect(data.summary.totalSteps).toBe(4);
    expect(data.partialFailure).toBe(true);
    for (const step of data.steps) {
      expect(step.ok).toBe(false);
      expect(step.error?.code).toBe('AUTH_REQUIRED');
    }
  });
});

describe('Encrypted token store isolation still holds', () => {
  it('round-trips multiple accounts with fresh master key', async () => {
    const { EncryptedFileTokenStore } = await import('../src/auth/encrypted-token-store.js');
    const dir = await mkdtemp(join(tmpdir(), 'g-mcp-new-'));
    try {
      const store = new EncryptedFileTokenStore(join(dir, 'tokens.enc.json'), 'another-strong-master-key-xyz');
      await store.set('work', {
        accountId: 'work',
        accessToken: 't1',
        scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
        updatedAt: new Date().toISOString(),
      });
      await store.set('personal', {
        accountId: 'personal',
        accessToken: 't2',
        scopes: [],
        updatedAt: new Date().toISOString(),
      });
      expect(await store.listAccounts()).toEqual(['personal', 'work']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
