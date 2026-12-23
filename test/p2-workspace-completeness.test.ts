import { describe, expect, it, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { workspaceCompletenessModule } from '../src/integrations/workspace/workspace-completeness.js';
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

describe('P2 #11 — Workspace completeness (live-Discovery-verified shapes)', () => {
  it('registers all 23 completeness tools', () => {
    expect(workspaceCompletenessModule.tools).toHaveLength(23);
    const { registry } = createPlatform({ config: loadConfig({ MCP_PROXY_ENABLED: 'false', READ_ONLY: 'false' }), logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_drive_export_file', 'google_drive_create_shared_drive', 'google_drive_create_permission',
      'google_drive_update_comment', 'google_drive_resolve_access_proposal', 'google_slides_get_page_thumbnail',
      'google_sheets_batch_get_values', 'google_sheets_batch_update_values', 'google_sheets_get_with_grid_data',
      'google_meet_list_recordings', 'google_meet_list_smart_notes', 'google_meet_add_space_member',
    ]) expect(names, name).toContain(name);
  });

  it('exports a file at the Drive files/{id}/export path', async () => {
    const fetchMock = mockFetch({ export: 'data' });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(workspaceCompletenessModule, 'google_drive_export_file', { fileId: 'f1', mimeType: 'application/pdf' });
    const [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://www.googleapis.com/drive/v3/files/f1/export?mimeType=application%2Fpdf');
  });

  it('batch-gets multiple sheet ranges with encoded commas', async () => {
    const fetchMock = mockFetch({ valueRanges: [] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(workspaceCompletenessModule, 'google_sheets_batch_get_values', {
      spreadsheetId: 's1', ranges: ['Sheet1!A1:B10', 'Sheet2!C1:D10'],
    });
    const [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://sheets.googleapis.com/v4/spreadsheets/s1/values:batchGet');
    expect(url).toContain('ranges=Sheet1%21A1%3AB10%2CSheet2%21C1%3AD10');
  });

  it('uses includeGridData for the formatted spreadsheet read', async () => {
    const fetchMock = mockFetch({ sheets: [] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(workspaceCompletenessModule, 'google_sheets_get_with_grid_data', { spreadsheetId: 's1' });
    const [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('includeGridData=true');
  });

  it('lists Meet recordings at the verified conferenceRecords path', async () => {
    const fetchMock = mockFetch({ recordings: [] });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await runTool(workspaceCompletenessModule, 'google_meet_list_recordings', {
      parent: 'conferenceRecords/cr1',
    });
    const [url] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://meet.googleapis.com/v2/conferenceRecords/cr1/recordings');
  });

  it('classifies destructive operations and never exposes read tools', () => {
    expect(workspaceCompletenessModule.tools.every((t) => t.riskLevel !== 'read')).toBe(true);
    const tools = Object.fromEntries(workspaceCompletenessModule.tools.map((t) => [t.name, t]));
    for (const name of [
      'google_drive_delete_shared_drive', 'google_drive_delete_comment', 'google_drive_delete_reply',
      'google_meet_remove_space_member',
    ]) expect(tools[name]?.riskLevel, name).toBe('destructive');
  });

  it('uses the shared helper and no as-any', () => {
    const source = src('src/integrations/workspace/workspace-completeness.ts');
    expect(source).toContain("from '../rest-helpers.js'");
    expect(source).not.toContain('as any');
  });
});
