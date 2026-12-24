import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLogger } from '../src/logging/logger.js';
import { loadConfig } from '../src/config/env.js';
import { createPlatform } from '../src/server/create-server.js';
import { workspaceEventsModule } from '../src/integrations/workspace/workspace-events.js';
import { OFFICIAL_GOOGLE_MCP_ENDPOINTS } from '../src/integrations/mcp-proxy/official-endpoints.js';

const logger = createLogger({ level: 'silent' });

function src(rel: string): string {
  return readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
}

describe('P0 #1 — eventing foundation', () => {
  it('registers all 13 eventing tools on the platform', () => {
    const { registry } = createPlatform({ config: loadConfig({ READ_ONLY: 'false', MCP_PROXY_ENABLED: 'false' }), logger });
    const names = registry.listTools().map((t) => t.name);
    for (const name of [
      'google_workspace_subscribe',
      'google_workspace_list_subscriptions',
      'google_workspace_get_subscription',
      'google_workspace_delete_subscription',
      'google_workspace_reactivate_subscription',
      'google_gmail_watch',
      'google_gmail_history_list',
      'google_gmail_get_profile',
      'google_drive_changes_list',
      'google_drive_changes_get_start_page_token',
      'google_calendar_watch',
      'google_chat_space_events_list',
      'google_drive_activity_query',
    ]) {
      expect(names, `missing ${name}`).toContain(name);
    }
  });

  it('declares Live-Discovery-verified shapes and risk levels', () => {
    const tools = Object.fromEntries(workspaceEventsModule.tools.map((t) => [t.name, t]));
    expect(tools['google_workspace_delete_subscription']?.riskLevel).toBe('destructive');
    expect(tools['google_gmail_watch']?.riskLevel).toBe('write');
    expect(tools['google_gmail_history_list']?.riskLevel).toBe('read');
    expect(tools['google_drive_activity_query']?.requiredScopes).toEqual(['https://www.googleapis.com/auth/drive.activity.readonly']);
    const module = src('src/integrations/workspace/workspace-events.ts');
    // Raw REST paths from the live Discovery documents — not memory-derived.
    expect(module).toContain('https://workspaceevents.googleapis.com/v1');
    expect(module).toContain('https://driveactivity.googleapis.com/v2/activity:query');
    expect(module).toContain(':reactivate');
    expect(module).toContain('notificationEndpoint: { pubsubTopic: input.pubsubTopic }');
  });

  it('uses a Headers-safe bearer helper and passes the abort signal', () => {
    const module = src('src/integrations/workspace/workspace-events.ts');
    expect(module).toContain('headersToRecord(raw)');
    expect(module).toContain("redirect: 'error'");
    expect(module).toContain('signal: ctx.abortSignal');
  });
});

describe('P0 #2 — unified search + Universal Search endpoint', () => {
  it('registers google_workspace_search and google_chat_search_spaces', () => {
    const { registry } = createPlatform({ config: loadConfig({ READ_ONLY: 'false', MCP_PROXY_ENABLED: 'false' }), logger });
    const names = registry.listTools().map((t) => t.name);
    expect(names).toContain('google_workspace_search');
    expect(names).toContain('google_chat_search_spaces');
  });

  it('fans out to the five Workspace sources via runSteps', () => {
    const workflow = src('src/workflows/workspace-search.ts');
    for (const tool of [
      'google_gmail_search_messages',
      'google_drive_search_files',
      'google_calendar_list_events',
      'google_chat_search_spaces',
      'google_people_search_contacts',
    ]) {
      expect(workflow, `missing fan-out to ${tool}`).toContain(tool);
    }
    expect(workflow).toContain('runSteps(engine, ctx.accountId, ctx.requestId, steps)');
    expect(workflow).toContain('partialFailure');
  });

  it('registers workspacemcp.googleapis.com and passes the endpoint host gate', () => {
    expect(OFFICIAL_GOOGLE_MCP_ENDPOINTS.workspace).toBe('https://workspacemcp.googleapis.com/mcp/v1');
    const parsed = new URL(OFFICIAL_GOOGLE_MCP_ENDPOINTS.workspace);
    expect(parsed.protocol).toBe('https:');
    expect(parsed.hostname.endsWith('.googleapis.com')).toBe(true);
    const proxy = src('src/integrations/mcp-proxy/proxy-module.ts');
    expect(proxy).toContain('workspace: [');
  });
});

describe('P0 #3 — modern-era MCP conformance', () => {
  it('advertises cacheHints with ttlMs/cacheScope and deterministic ordering', () => {
    const server = src('src/server/create-server.ts');
    expect(server).toContain("'tools/list': { ttlMs: 60_000, cacheScope: 'public' }");
    expect(server).toContain("'resources/read': { ttlMs: 5_000, cacheScope: 'private' }");
    // P2-1: deterministic sorted ordering is hoisted into ToolRegistry.
    expect(src('src/registry/tool-registry.ts')).toContain('.sort((a, b) => a.name.localeCompare(b.name))');
    expect(server).toContain('blueprintFor(shared.registry)');
  });

  it('publishes resourcesChanged on mutating tool success', () => {
    const server = src('src/server/create-server.ts');
    expect(server).toContain('shared.getChangeNotifier()?.resourcesChanged()');
    expect(server).toContain('shared.getChangeNotifier()?.resourceUpdated(uri)');
    const http = src('src/transport/http.ts');
    expect(http).toContain('shared.setChangeNotifier(mcpFetchHandler.notify)');
  });
});
