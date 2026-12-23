import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { UI_VIEWS, uiViewForTool, uiResultExtras, registerUiResources } from '../src/server/ui-resources.js';

function src(rel: string): string {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

describe('P3 #16 — MCP Apps interactive result resources', () => {
  it('declares three UI views for Sheets, BigQuery and GA4', () => {
    expect(UI_VIEWS).toHaveLength(3);
    expect(UI_VIEWS.map((v) => v.toolName)).toEqual([
      'google_sheets_read_range',
      'google_bigquery_query',
      'google_analytics_run_report',
    ]);
    for (const view of UI_VIEWS) {
      expect(view.uri.startsWith('ui://')).toBe(true);
      expect(view.mimeType).toBe('text/html;profile=mcp-app');
      expect(view.html).toContain('<!doctype html>');
      // self-contained: no external network references
      expect(view.html).not.toMatch(/https?:\/\//);
    }
  });

  it('resolves a view per tool and builds resource_link + _meta extras', () => {
    expect(uiViewForTool('google_sheets_read_range')?.uri).toBe('ui://sheets/table');
    expect(uiViewForTool('google_gmail_search_messages')).toBeUndefined();
    const extras = uiResultExtras('google_bigquery_query');
    expect(extras).toBeDefined();
    expect(extras?.content[0]).toMatchObject({
      type: 'resource_link',
      uri: 'ui://bigquery/table',
      mimeType: 'text/html;profile=mcp-app',
    });
    expect(extras?.meta).toEqual({ ui: { resourceUri: 'ui://bigquery/table' } });
    expect(uiResultExtras('google_gmail_search_messages')).toBeUndefined();
  });

  it('registers one resource per UI view on the MCP server', async () => {
    const registered: Array<{ name: string; uri: string }> = [];
    const fakeServer = {
      registerResource(name: string, uri: string, _meta: unknown, _handler: unknown) {
        registered.push({ name, uri });
      },
    };
    registerUiResources(fakeServer as never);
    expect(registered).toHaveLength(3);
    expect(registered.map((r) => r.uri)).toEqual(['ui://sheets/table', 'ui://bigquery/table', 'ui://analytics/chart']);
  });

  it('attaches resource_link and _meta to tool results in create-server', () => {
    const server = src('src/server/create-server.ts');
    expect(server).toContain('toolResultEnvelope(effectiveTool.name, result)');
    expect(server).toContain('toolResultEnvelope(effectiveTool.name, withCacheMeta)');
    expect(server).toContain('registerUiResources(server)');
    expect(server).toContain('_meta: ui.meta');
  });
});
