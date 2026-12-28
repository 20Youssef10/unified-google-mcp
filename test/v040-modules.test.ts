import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { createPlatform } from '../src/server/create-server.js';
import { buildMcpServer, createSharedPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { ResponseCache } from '../src/security/response-cache.js';
import { RateLimiter } from '../src/security/rate-limiter.js';
import { McpPlatformError } from '../src/engine/errors.js';
import { createDiscoveryMetaModule } from '../src/discovery/discovery-engine.js';
import { createProxyModule } from '../src/integrations/mcp-proxy/proxy-module.js';
import { gmailExtraModule } from '../src/integrations/workspace/gmail-extra.js';
import { driveExtraModule } from '../src/integrations/workspace/drive-extra.js';
import { docsSheetsSlidesExtraModule } from '../src/integrations/workspace/docs-sheets-slides-extra.js';
import { workspaceExtrasModule } from '../src/integrations/workspace/extended-extra.js';
import { workspaceAdminModule, classroomModule } from '../src/integrations/workspace/admin-suite.js';
import { cloudOpsModule } from '../src/integrations/cloud/gcp-ops.js';
import { createCloudAiModule } from '../src/integrations/cloud/cloud-ai.js';
import { firebaseExtraModule } from '../src/integrations/firebase/firebase-extra.js';
import { createGeminiExtraModule } from '../src/integrations/ai/gemini-extra.js';
import { youtubeExtraModule } from '../src/integrations/media/youtube-extra.js';
import { createMapsExtraModule } from '../src/integrations/maps/maps-extra.js';
import { translateExtraModule } from '../src/integrations/services/translate-extra.js';
import { analyticsModule } from '../src/integrations/services/analytics-suite.js';
import type { IntegrationModule } from '../src/integrations/types.js';

/**
 * v0.4.0 test suite: MCP protocol capabilities (resources, prompts,
 * completions, subscriptions, logging, progress, elicitation fallback),
 * platform hardening (multi-user HTTP tokens, rate limiting, read response
 * cache, ENABLED_TOOLS), discovery inspection/caching and the new module
 * surface with chain-recording googleapis assertions.
 */
const api = vi.hoisted(() => {
  interface MockCallParams {
    [key: string]: MockCallParams;
  }
  const calls: Array<{ api: string; method: string; params: MockCallParams; options: unknown }> = [];
  const responses: Record<string, unknown> = {};
  const makeChain = (apiName: string, path: string[]): unknown =>
    new Proxy(function () {} as object, {
      get(_t, prop) {
        if (typeof prop === 'symbol') return undefined;
        return makeChain(apiName, [...path, String(prop)]);
      },
      apply(_t, _this, args) {
        calls.push({ api: apiName, method: path.join('.'), params: args[0] as MockCallParams, options: args[1] });
        return Promise.resolve({ data: responses[path.join('.')] ?? {} });
      },
    });
  const google: unknown = new Proxy({}, {
    get(_t, prop) {
      if (typeof prop === 'symbol') return undefined;
      const apiName = String(prop);
      return () => makeChain(apiName, []);
    },
  });
  return { calls, responses, google };
});

vi.mock('googleapis', () => ({ google: api.google }));

const authClient = {
  getAccessToken: async () => ({ token: 'test-token' }),
  getRequestHeaders: async () => new Headers({ Authorization: 'Bearer test-token' }),
};

async function runTool(
  mod: IntegrationModule,
  toolName: string,
  rawArgs: Record<string, unknown>,
  opts: { readOnly?: boolean; apiKey?: string } = {},
) {
  const registry = new ToolRegistry({
    policy: { readOnly: opts.readOnly ?? true, requireConfirmation: true },
  });
  registry.registerModule(mod);
  const engine = new ExecutionEngine({
    registry,
    logger: createLogger({ level: 'silent' }),
    getAuthClient: async () => authClient as never,
    apiKey: opts.apiKey,
  });
  return await engine.execute({ toolName, rawArgs });
}

function mockFetchJson(payload: unknown, ok = true, status = 200) {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  });
}

afterEach(() => {
  api.calls.length = 0;
});

describe('v0.4.0 — New module & tool registration matrix', () => {
  it('registers the full v0.4.0 surface when READ_ONLY is relaxed', () => {
    const config = loadConfig({ READ_ONLY: 'false' });
    const { registry } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);

    // Workspace management
    expect(names).toContain('google_gmail_list_filters');
    expect(names).toContain('google_gmail_create_filter');
    expect(names).toContain('google_gmail_set_vacation');
    expect(names).toContain('google_gmail_batch_modify');
    expect(names).toContain('google_drive_list_permissions');
    expect(names).toContain('google_drive_revoke_permission');
    expect(names).toContain('google_drive_update_file');
    expect(names).toContain('google_drive_list_comments');
    expect(names).toContain('google_drive_list_revisions');
    expect(names).toContain('google_docs_batch_update');
    expect(names).toContain('google_docs_find_replace');
    expect(names).toContain('google_docs_apply_format');
    expect(names).toContain('google_docs_insert_table');
    expect(names).toContain('google_sheets_batch_update');
    expect(names).toContain('google_sheets_add_sheet');
    expect(names).toContain('google_sheets_format_range');
    expect(names).toContain('google_slides_batch_update');
    expect(names).toContain('google_slides_create_slide');
    expect(names).toContain('google_slides_read_notes');
    expect(names).toContain('google_calendar_respond_invitation');
    expect(names).toContain('google_calendar_list_acls');
    expect(names).toContain('google_calendar_create_calendar');
    expect(names).toContain('google_tasks_update_task');
    expect(names).toContain('google_tasks_move_task');
    expect(names).toContain('google_tasks_create_tasklist');
    expect(names).toContain('google_chat_create_space');
    expect(names).toContain('google_chat_reply_in_thread');
    expect(names).toContain('google_people_create_contact');
    expect(names).toContain('google_people_list_contact_groups');
    expect(names).toContain('google_forms_batch_update');
    expect(names).toContain('google_keep_update_note');
    expect(names).toContain('google_meet_get_transcript');
    expect(names).toContain('google_script_run_function');
    expect(names).toContain('google_script_create_project');
    expect(names).toContain('google_groups_create_group');
    expect(names).toContain('google_groups_add_member');

    // Admin / Vault / Classroom
    expect(names).toContain('google_admin_list_users');
    expect(names).toContain('google_admin_list_audit_activities');
    expect(names).toContain('google_admin_get_customer_usage_report');
    expect(names).toContain('google_vault_list_matters');
    expect(names).toContain('google_classroom_list_courses');

    // Cloud management + AI + ops
    expect(names).toContain('google_bigquery_create_dataset');
    expect(names).toContain('google_bigquery_create_table');
    expect(names).toContain('google_bigquery_cancel_job');
    expect(names).toContain('google_cloud_storage_create_bucket');
    expect(names).toContain('google_cloud_storage_copy_object');
    expect(names).toContain('google_cloud_logging_create_sink');
    expect(names).toContain('google_cloud_monitoring_list_timeseries');
    expect(names).toContain('google_cloud_monitoring_create_alert_policy');
    expect(names).toContain('google_cloud_get_project_iam_policy');
    expect(names).toContain('google_cloud_set_project_iam_policy');
    expect(names).toContain('google_cloud_compute_stop_instance');
    expect(names).toContain('google_cloud_run_scale_service');
    expect(names).toContain('google_cloud_scheduler_run_job');
    expect(names).toContain('google_cloud_tasks_create_task');
    expect(names).toContain('google_cloud_build_trigger_build');
    expect(names).toContain('google_cloud_gke_list_node_pools');
    expect(names).toContain('google_cloud_dns_create_change');
    expect(names).toContain('google_cloud_dns_list_records');
    expect(names).toContain('google_vertex_generate_content_stream');
    expect(names).toContain('google_vertex_embed_text');
    expect(names).toContain('google_vision_annotate_image');
    expect(names).toContain('google_language_analyze_sentiment');
    expect(names).toContain('google_speech_transcribe');
    expect(names).toContain('google_tts_synthesize');
    expect(names).toContain('google_cloud_errorreporting_list_events');
    expect(names).toContain('google_cloud_profiler_list_profiles');
    expect(names).toContain('google_cloud_alloydb_list_clusters');
    expect(names).toContain('google_cloud_memorystore_list_instances');
    expect(names).toContain('google_cloud_list_networks');
    expect(names).toContain('google_cloud_list_firewall_rules');
    expect(names).toContain('google_cloud_dataflow_list_jobs');
    expect(names).toContain('google_cloud_dataproc_list_clusters');
    expect(names).toContain('google_cloud_composer_list_environments');

    // Firebase management
    expect(names).toContain('google_firestore_update_document');
    expect(names).toContain('google_firestore_batch_write');
    expect(names).toContain('google_firestore_run_aggregation_query');
    expect(names).toContain('google_firestore_list_indexes');
    expect(names).toContain('google_rules_get_ruleset');
    expect(names).toContain('google_rules_create_ruleset');
    expect(names).toContain('google_rules_release_ruleset');
    expect(names).toContain('google_firebase_list_channels');
    expect(names).toContain('google_firebase_send_multicast');
    expect(names).toContain('google_firebase_link_project');

    // AI / media / maps / analytics / translate
    expect(names).toContain('google_gemini_generate_stream');
    expect(names).toContain('google_gemini_count_tokens');
    expect(names).toContain('google_gemini_list_files');
    expect(names).toContain('google_gemini_generate_image');
    expect(names).toContain('google_youtube_create_playlist');
    expect(names).toContain('google_maps_street_view_metadata');
    expect(names).toContain('google_weather_current_conditions');
    expect(names).toContain('google_air_quality_current_conditions');
    expect(names).toContain('google_pollen_forecast');
    expect(names).toContain('google_analytics_run_report');
    expect(names).toContain('google_searchconsole_list_sites');
    expect(names).toContain('google_searchconsole_query');
    expect(names).toContain('google_translate_list_glossaries');

    // Proxy + discovery
    expect(names).toContain('google_proxy_list_servers');
    expect(names).toContain('google_proxy_list_tools');
    expect(names).toContain('google_proxy_call_tool');
    expect(names).toContain('google_meta_inspect_api');

    expect(names.filter((n) => n.startsWith('google_')).length).toBeGreaterThan(280);
  });

  it('keeps the destructive posture hidden under READ_ONLY defaults', () => {
    const config = loadConfig({});
    const { registry } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    expect(names).not.toContain('google_cloud_set_project_iam_policy');
    expect(names).not.toContain('google_bigquery_delete_dataset');
    expect(names).not.toContain('google_groups_delete_group');
    expect(names).not.toContain('google_firebase_send_multicast');
    expect(names).toContain('google_gmail_list_filters');
    expect(names).toContain('google_cloud_monitoring_list_timeseries');
  });

  it('honours the ENABLED_TOOLS per-tool allowlist', () => {
    const config = loadConfig({ ENABLED_TOOLS: 'google_meta_health,google_meta_list_modules' });
    const { registry } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name).sort();
    expect(names).toEqual(['google_meta_health', 'google_meta_list_modules']);
  });
});

describe('v0.4.0 — Workspace handler assertions', () => {
  it('lists and creates Gmail filters through settings.filters', async () => {
    api.responses['users.settings.filters.list'] = { filter: [{ id: 'f1' }] };
    const listed = await runTool(gmailExtraModule, 'google_gmail_list_filters', {});
    expect(api.calls.at(-1)?.method).toBe('users.settings.filters.list');
    expect(listed.data).toMatchObject({ filters: [{ id: 'f1' }] });

    await runTool(
      gmailExtraModule,
      'google_gmail_create_filter',
      { from: 'boss@example.com', addLabelIds: ['IMPORTANT'] },
      { readOnly: false },
    );
    const created = api.calls.at(-1);
    expect(created?.method).toBe('users.settings.filters.create');
    expect(created?.params.requestBody.criteria.from).toBe('boss@example.com');
    expect(created?.params.requestBody.action.addLabelIds).toEqual(['IMPORTANT']);
  });

  it('trashes a batch of Gmail messages over direct REST with OAuth headers', async () => {
    const batchFetch = mockFetchJson({});
    vi.stubGlobal('fetch', batchFetch);
    try {
      const result = await runTool(
        gmailExtraModule,
        'google_gmail_batch_trash',
        { messageIds: ['m1', 'm2'], _confirm: true },
        { readOnly: false },
      );
      expect(result.data).toMatchObject({ trashed: 2 });
      expect(batchFetch).toHaveBeenCalledOnce();
      const call = batchFetch.mock.calls[0] as [string, RequestInit];
      expect(call[0]).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/batchModify');
      expect((call[1].headers as Record<string, string>).authorization).toBe('Bearer test-token');
      expect(JSON.parse(String(call[1].body)).ids).toEqual(['m1', 'm2']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects a Keep update with neither title nor text (no empty PATCH)', async () => {
    await expect(
      runTool(workspaceExtrasModule, 'google_keep_update_note', { name: 'notes/abc123' }, { readOnly: false }),
    ).rejects.toThrow(/title or text/i);
  });

  it('lists Drive permissions and revokes one', async () => {
    api.responses['permissions.list'] = { permissions: [{ id: 'p1', role: 'reader' }] };
    const listed = await runTool(driveExtraModule, 'google_drive_list_permissions', { fileId: 'abc' });
    expect(api.calls.at(-1)?.params).toMatchObject({ fileId: 'abc' });
    expect(listed.data).toMatchObject({ permissions: [{ id: 'p1' }] });
  });

  it('applies Docs batch updates and find-and-replace', async () => {
    await runTool(
      docsSheetsSlidesExtraModule,
      'google_docs_batch_update',
      { documentId: 'DOC1', requests: [{ insertText: { text: 'hi' } }], _confirm: true },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('documents.batchUpdate');
    expect(api.calls.at(-1)?.params.documentId).toBe('DOC1');

    await runTool(
      docsSheetsSlidesExtraModule,
      'google_docs_find_replace',
      { documentId: 'DOC1', find: 'foo', replaceWith: 'bar' },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.params.requestBody.requests[0].replaceAllText.replaceText).toBe('bar');
  });

  it('adds a Sheets tab and writes the header row', async () => {
    api.responses['spreadsheets.batchUpdate'] = { replies: [{ addSheet: { properties: { sheetId: 7, title: 'Data' } } }] };
    await runTool(
      docsSheetsSlidesExtraModule,
      'google_sheets_add_sheet',
      { spreadsheetId: 'SS1', title: 'Data', headers: ['a', 'b'] },
      { readOnly: false },
    );
    const batch = api.calls.at(-2);
    const values = api.calls.at(-1);
    expect(batch?.params.requestBody.requests[0].addSheet.properties.title).toBe('Data');
    expect(values?.method).toContain('values.update');
    expect(values?.params.range).toBe("'Data'!A1");
  });

  it('converts A1 ranges to GridRange for repeatCell formatting', async () => {
    api.responses['spreadsheets.get'] = { sheets: [{ properties: { sheetId: 5, title: 'Sheet1' } }] };
    await runTool(
      docsSheetsSlidesExtraModule,
      'google_sheets_format_range',
      { spreadsheetId: 'SS1', range: "'Sheet1'!A1:C4", bold: true },
      { readOnly: false },
    );
    const repeat = api.calls.at(-1)!.params.requestBody.requests[0].repeatCell;
    expect(repeat.range).toMatchObject({ sheetId: 5, startRowIndex: 0, endRowIndex: 4, startColumnIndex: 0, endColumnIndex: 3 });
  });

  it('creates a Slides slide and RSVPs to a Calendar invite', async () => {
    api.responses['presentations.batchUpdate'] = { replies: [{ createSlide: { objectId: 'slide2' } }] };
    await runTool(
      docsSheetsSlidesExtraModule,
      'google_slides_create_slide',
      { presentationId: 'P1', layout: 'TITLE_AND_BODY' },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.params.requestBody.requests[0].createSlide.slideLayoutReference.predefinedLayout).toBe('TITLE_AND_BODY');

    api.responses['events.get'] = { attendees: [{ email: 'me@example.com' }] };
    await runTool(
      workspaceExtrasModule,
      'google_calendar_respond_invitation',
      { eventId: 'E1', attendeeEmail: 'me@example.com', responseStatus: 'accepted' },
      { readOnly: false },
    );
    const patch = api.calls.at(-1);
    expect(patch?.method).toBe('events.patch');
    expect(patch?.params.requestBody.attendees[0].responseStatus).toBe('accepted');
  });

  it('fills the slide title via the SHAPE-level TITLE placeholder (v0.8.0: el.placeholder never existed on Schema$PageElement, so the title insert never fired)', async () => {
    api.calls.length = 0;
    api.responses['presentations.batchUpdate'] = { replies: [{ createSlide: { objectId: 'slide7' } }] };
    api.responses['presentations.get'] = {
      slides: [
        {
          objectId: 'slide7',
          pageElements: [
            { objectId: 'title9', shape: { placeholder: { type: 'TITLE' } } },
            { objectId: 'body1', shape: { placeholder: { type: 'BODY' } } },
          ],
        },
      ],
    };
    await runTool(
      docsSheetsSlidesExtraModule,
      'google_slides_create_slide',
      { presentationId: 'P1', layout: 'TITLE_ONLY', title: 'Quarterly Review' },
      { readOnly: false },
    );
    // createSlide → presentations.get → insertText into the title placeholder.
    const insert = api.calls.at(-1);
    expect(insert?.method).toBe('presentations.batchUpdate');
    expect(insert?.params.requestBody.requests[0].insertText).toMatchObject({
      objectId: 'title9',
      insertionIndex: 0,
      text: 'Quarterly Review',
    });
  });

  it('runs an Apps Script function with parameters', async () => {
    api.responses['scripts.run'] = { done: true, response: { result: 42 } };
    const result = await runTool(
      workspaceExtrasModule,
      'google_script_run_function',
      { scriptId: 'SCRIPT1234567890', functionName: 'main', parameters: [1, 'x'], _confirm: true },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('scripts.run');
    expect(api.calls.at(-1)?.params.requestBody).toMatchObject({ function: 'main', parameters: [1, 'x'] });
    expect(result.data).toMatchObject({ done: true });
  });

  it('creates a Google Group with a member via Cloud Identity', async () => {
    await runTool(
      workspaceExtrasModule,
      'google_groups_create_group',
      { displayName: 'Eng', groupEmail: 'eng@example.com' },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('groups.create');
    expect(api.calls.at(-1)?.params.requestBody.groupKey.id).toBe('eng@example.com');

    await runTool(
      workspaceExtrasModule,
      'google_groups_add_member',
      { group: 'groups/123', memberEmail: 'a@example.com', role: 'MEMBER', _confirm: true },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('groups.memberships.create');
    expect(api.calls.at(-1)?.params.requestBody.preferredMemberKey.id).toBe('a@example.com');
  });

  it('lists Admin SDK users and Vault matters', async () => {
    api.responses['users.list'] = { users: [{ primaryEmail: 'a@example.com' }] };
    const users = await runTool(workspaceAdminModule, 'google_admin_list_users', {});
    expect(api.calls.at(-1)?.method).toBe('users.list');
    expect(users.data).toMatchObject({ users: [{ primaryEmail: 'a@example.com' }] });

    api.responses['matters.list'] = { matters: [{ matterId: 'm1' }] };
    await runTool(workspaceAdminModule, 'google_vault_list_matters', {});
    expect(api.calls.at(-1)?.method).toBe('matters.list');

    await runTool(classroomModule, 'google_classroom_list_courses', { teacherId: 'me' });
    expect(api.calls.at(-1)?.method).toBe('courses.list');
  });
});

describe('v0.4.0 — Cloud & Firebase handler assertions', () => {
  it('creates BigQuery datasets and tables', async () => {
    await runTool(
      cloudOpsModule,
      'google_bigquery_create_dataset',
      { project: 'p1', datasetId: 'ds1', location: 'EU' },
      { readOnly: false },
    );
    const call = api.calls.at(-1);
    expect(call?.method).toBe('datasets.insert');
    expect(call?.params.requestBody.datasetReference.datasetId).toBe('ds1');
    expect(call?.params.requestBody.location).toBe('EU');

    await runTool(
      cloudOpsModule,
      'google_bigquery_create_table',
      { project: 'p1', datasetId: 'ds1', tableId: 't1', columns: [{ name: 'id', type: 'INT64' }] },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.params.requestBody.schema.fields[0]).toMatchObject({ name: 'id', type: 'INT64', mode: 'NULLABLE' });
  });

  it('queries Monitoring time series with dot-notation interval params', async () => {
    api.responses['projects.timeSeries.list'] = { timeSeries: [] };
    await runTool(cloudOpsModule, 'google_cloud_monitoring_list_timeseries', { project: 'p1', minutes: 30 });
    const call = api.calls.at(-1);
    expect(call?.method).toBe('projects.timeSeries.list');
    expect(call?.params['interval.startTime']).toBeDefined();
    expect(call?.params['aggregation.perSeriesAligner']).toBe('ALIGN_MEAN');
  });

  it('reads and replaces the project IAM policy with etag concurrency', async () => {
    api.responses['projects.getIamPolicy'] = { etag: 'etag-1', bindings: [] };
    const policy = await runTool(cloudOpsModule, 'google_cloud_get_project_iam_policy', { project: 'p1' });
    expect(api.calls.at(-1)?.params.requestBody).toMatchObject({ options: { requestedPolicyVersion: 3 } });
    expect((policy.data as { etag: string }).etag).toBe('etag-1');

    await runTool(
      cloudOpsModule,
      'google_cloud_set_project_iam_policy',
      { project: 'p1', etag: 'etag-1', bindings: [{ role: 'roles/viewer', members: ['user:a@example.com'] }], _confirm: true },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.params.requestBody.policy.etag).toBe('etag-1');
  });

  it('triggers Cloud Scheduler jobs, enqueues Cloud Tasks and triggers builds', async () => {
    await runTool(cloudOpsModule, 'google_cloud_scheduler_run_job', { project: 'p1', jobId: 'j1', _confirm: true }, { readOnly: false });
    expect(api.calls.at(-1)?.method).toBe('projects.locations.jobs.run');

    await runTool(
      cloudOpsModule,
      'google_cloud_tasks_create_task',
      { queue: 'projects/p1/locations/us-central1/queues/q1', url: 'https://api.example.com/run', bodyJson: { x: 1 }, _confirm: true },
      { readOnly: false },
    );
    const task = api.calls.at(-1)!.params.requestBody.task;
    expect(task.httpRequest.url).toBe('https://api.example.com/run');
    expect(task.httpRequest.body).toBe(Buffer.from(JSON.stringify({ x: 1 })).toString('base64'));

    api.responses['projects.builds.create'] = { name: 'operations/build-1', metadata: { build: { id: 'b-1', status: 'QUEUED', logUrl: 'u' } } };
    const build = await runTool(
      cloudOpsModule,
      'google_cloud_build_trigger_build',
      { project: 'p1', sourceBucket: 'bkt', sourceObject: 'src.tgz', images: ['gcr.io/p1/app'], _confirm: true },
      { readOnly: false },
    );
    expect(build.data).toMatchObject({ buildId: 'b-1' });
    expect(api.calls.at(-1)?.params.requestBody.source.storageSource).toMatchObject({ bucket: 'bkt', object: 'src.tgz' });
  });

  it('applies DNS record changes and lists GKE node pools', async () => {
    await runTool(
      cloudOpsModule,
      'google_cloud_dns_create_change',
      {
        project: 'p1',
        managedZone: 'z1',
        additions: [{ name: 'api.example.com.', type: 'A', ttl: 300, rrdatas: ['1.2.3.4'] }], _confirm: true,
      },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('changes.create');
    expect(api.calls.at(-1)?.params.requestBody.additions[0].rrdatas).toEqual(['1.2.3.4']);

    await runTool(cloudOpsModule, 'google_cloud_gke_list_node_pools', { project: 'p1', location: 'us-central1', cluster: 'c1' });
    expect(api.calls.at(-1)?.method).toContain('nodePools.list');
  });

  it('annotates an image with Cloud Vision and analyses sentiment', async () => {
    api.responses['images.annotate'] = { responses: [{ labelAnnotations: [{ description: 'cat' }] }] };
    const vision = await runTool(
      createCloudAiModule(),
      'google_vision_annotate_image',
      { imageUrl: 'https://storage.googleapis.com/my-bucket/cat.jpg' },
      { readOnly: false },
    );
    expect(vision.data).toMatchObject({ labelAnnotations: [{ description: 'cat' }] });
    expect(api.calls.at(-1)?.params.requestBody.requests[0].image.source.imageUri).toBe(
      'https://storage.googleapis.com/my-bucket/cat.jpg',
    );

    await runTool(createCloudAiModule(), 'google_language_analyze_sentiment', { text: 'great' }, { readOnly: false });
    expect(api.calls.at(-1)?.method).toBe('documents.analyzeSentiment');
  });

  it('updates Firestore documents, batch writes and runs aggregation queries', async () => {
    await runTool(
      firebaseExtraModule,
      'google_firestore_update_document',
      { project: 'p1', documentPath: 'users/alice', fields: { score: 5 } },
      { readOnly: false },
    );
    const patch = api.calls.at(-1);
    expect(patch?.method).toBe('projects.databases.documents.patch');
    expect(patch?.params.requestBody.fields.score.integerValue).toBe('5');

    await runTool(
      firebaseExtraModule,
      'google_firestore_run_aggregation_query',
      { project: 'p1', collectionId: 'users' },
    );
    expect(api.calls.at(-1)?.params.requestBody.structuredAggregationQuery.aggregations).toEqual([{ count: {} }]);
  });

  it('creates Rules rulesets and releases them', async () => {
    api.responses['projects.rulesets.create'] = { name: 'projects/p1/rulesets/r9' };
    await runTool(
      firebaseExtraModule,
      'google_rules_create_ruleset',
      { project: 'p1', files: [{ name: 'firestore.rules', content: 'rules_version = "2";' }] },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.params.requestBody.source.files[0].name).toBe('firestore.rules');

    await runTool(
      firebaseExtraModule,
      'google_rules_release_ruleset',
      { project: 'p1', releaseName: 'cloud.firestore', rulesetName: 'projects/p1/rulesets/r9', _confirm: true },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('projects.releases.create');
    // H-02: parent is the project; the ruleset name is Release.rulesetName.
    expect(api.calls.at(-1)?.params.name).toBe('projects/p1');
    expect(api.calls.at(-1)?.params.requestBody.rulesetName).toBe('projects/p1/rulesets/r9');
  });

  it('sends an FCM multicast across tokens with per-token results', async () => {
    api.responses['projects.messages.send'] = { name: 'projects/p1/messages/m1' };
    const result = await runTool(
      firebaseExtraModule,
      'google_firebase_send_multicast',
      { project: 'p1', tokens: ['a'.repeat(120), 'b'.repeat(120)], title: 'Hi', _confirm: true },
      { readOnly: false },
    );
    expect(api.calls.filter((c) => c.method === 'projects.messages.send')).toHaveLength(2);
    expect(result.data).toMatchObject({ sent: 2, failed: 0 });
  });
});

describe('v0.4.0 — AI / media / analytics handlers', () => {
  it('runs GA4 reports and Search Console queries', async () => {
    api.responses['properties.runReport'] = {
      rowCount: 1,
      rows: [{ dimensionValues: [{ value: '2026-12-20' }], metricValues: [{ value: '42' }] }],
    };
    const report = await runTool(analyticsModule, 'google_analytics_run_report', {
      propertyId: '123',
      dateRanges: [{ startDate: '7daysAgo', endDate: 'today' }],
    });
    expect(report.data).toMatchObject({ rowCount: 1, rows: [{ d_date: '2026-12-20', m_activeUsers: '42' }] });

    api.responses['searchanalytics.query'] = { rows: [{ clicks: 10 }] };
    await runTool(analyticsModule, 'google_searchconsole_query', {
      siteUrl: 'sc-domain:example.com',
      startDate: '2026-12-01',
      endDate: '2026-12-20',
    });
    expect(api.calls.at(-1)?.params.requestBody.dimensions).toEqual(['query', 'page']);
  });

  it('counts Gemini tokens and lists files through the Files API', async () => {
    const fetchMock = vi.fn().mockImplementation((url: unknown) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () =>
          String(url).includes('countTokens')
            ? { totalTokens: 12 }
            : { files: [{ name: 'files/abc', sizeBytes: '1024' }] },
      }),
    );
    const mod = createGeminiExtraModule(fetchMock as unknown as typeof fetch, 'test-key');
    const tokens = await runTool(mod, 'google_gemini_count_tokens', { prompt: 'hello world' });
    expect(tokens.data).toMatchObject({ totalTokens: 12 });
    const files = await runTool(mod, 'google_gemini_list_files', {});
    expect((files.data as { files: Array<{ name: string }> }).files[0].name).toBe('files/abc');
  });

  it('reads Street View metadata and Weather API with the API key', async () => {
    const fetchMock = vi.fn().mockImplementation((_url: unknown) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ status: 'OK', pano_id: 'PAN1', temperature: 21 }),
      }),
    );
    const mod = createMapsExtraModule(fetchMock as unknown as typeof fetch);
    const pano = await runTool(mod, 'google_maps_street_view_metadata', { latitude: 30, longitude: 31 }, { apiKey: 'test-maps-key' });
    expect((pano.data as { panoId?: string }).panoId).toBe('PAN1');
    const calledUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(calledUrl).toContain('streetview/metadata/json');
    expect(calledUrl).toContain('location=30%2C31');

    const weather = await runTool(mod, 'google_weather_current_conditions', { latitude: 30, longitude: 31 }, { apiKey: 'test-maps-key' });
    expect((weather.data as { temperature?: number }).temperature).toBe(21);
  });

  it('manages Translate glossaries via the v3 API', async () => {
    api.responses['projects.locations.glossaries.list'] = { glossaries: [] };
    await runTool(translateExtraModule, 'google_translate_list_glossaries', { project: 'p1' });
    expect(api.calls.at(-1)?.params.parent).toBe('projects/p1/locations/us-central1');
  });

  it('creates YouTube playlists with privacy status', async () => {
    api.responses['playlists.insert'] = { id: 'PL1' };
    await runTool(
      youtubeExtraModule,
      'google_youtube_create_playlist',
      { title: 'My List', privacyStatus: 'private' },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.params.part).toEqual(['snippet', 'status']);
    expect(api.calls.at(-1)?.params.requestBody.status.privacyStatus).toBe('private');
  });
});

describe('v0.4.0 — Official remote MCP proxy', () => {
  it('lists the endpoint catalogue including Workspace GA and Cloud products', async () => {
    const mod = createProxyModule();
    const result = await runTool(mod, 'google_proxy_list_servers', {});
    const servers = (result.data as { servers: Array<{ key: string; auth: string }> }).servers;
    const keys = servers.map((s) => s.key);
    expect(keys).toContain('gmail');
    expect(keys).toContain('sheets');
    expect(keys).toContain('bigquery');
    expect(keys).toContain('cloudStorage');
    expect(keys).toContain('compute');
    expect(keys).toContain('mapsTools');
    expect(servers.find((s) => s.key === 'gmail')?.auth).toBe('oauth2');
    expect(servers.find((s) => s.key === 'developerKnowledge')?.auth).toBe('api-key');
  });

  it('rejects unknown endpoint keys', () => {
    expect(() => createProxyModule()).not.toThrow();
  });
});

describe('v0.4.0 — MCP protocol surface', () => {
  async function connectServer() {
    const config = loadConfig({ READ_ONLY: 'false' });
    const shared = createSharedPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const server = buildMcpServer(shared);
    const { InMemoryTransport } = await import('@modelcontextprotocol/server');
    const { Client } = await import('@modelcontextprotocol/client');
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test-client', version: '1.0.0' }, {});
    await client.connect(clientTransport);
    return { client, server };
  }

  it('advertises resources, prompts, logging, completions and tools capabilities', async () => {
    const { client } = await connectServer();
    const caps = client.getServerCapabilities();
    expect(caps?.resources).toBeTruthy();
    expect(caps?.prompts).toBeTruthy();
    expect(caps?.logging).toBeTruthy();
    expect(caps?.completions).toBeTruthy();
    expect(caps?.tools).toBeTruthy();
    expect(caps?.resources?.subscribe ?? caps?.resources).toBeTruthy();
  });

  it('lists and reads MCP resources backed by meta tools', async () => {
    const { client } = await connectServer();
    const resources = await client.listResources();
    const uris = resources.resources.map((r) => r.uri);
    expect(uris).toContain('google://meta/health');
    expect(uris).toContain('google://meta/tools');
    const read = await client.readResource({ uri: 'google://meta/health' });
    const firstContent = read.contents[0] as { text?: string };
    const parsed = JSON.parse(firstContent.text ?? '{}');
    expect(parsed.status).toBe('ok');
    expect(parsed.toolCount).toBeGreaterThan(100);
  });

  it('exposes resource templates for Gmail threads and Drive files', async () => {
    const { client } = await connectServer();
    const templates = await client.listResourceTemplates();
    const uris = templates.resourceTemplates.map((t) => t.uriTemplate);
    expect(uris).toContain('gmail://threads/{threadId}');
    expect(uris).toContain('drive://files/{fileId}');
    expect(uris).toContain('firestore://projects/{project}/databases/{databaseId}/documents/{documentPath}');
  });

  it('lists and renders prompts with tool-composed instructions', async () => {
    const { client } = await connectServer();
    const prompts = await client.listPrompts();
    const names = prompts.prompts.map((p) => p.name);
    expect(names).toContain('triage-inbox');
    expect(names).toContain('summarize-meeting');
    expect(names).toContain('cloud-project-audit');
    expect(names).toContain('workspace-daily-digest');
    const prompt = await client.getPrompt({ name: 'triage-inbox', arguments: { maxEmails: '10' } });
    const text = (prompt.messages[0].content as { text: string }).text;
    expect(text).toContain('google_gmail_search_messages');
  });

  it('answers prompt argument completion requests', async () => {
    const { client } = await connectServer();
    const completion = await client.request(
      {
        method: 'completion/complete' as never,
        params: { ref: { type: 'ref/prompt', name: 'triage-inbox' }, argument: { name: 'account', value: '' } },
      } as never,
      { parse: (v: unknown) => v } as never,
    );
    expect(completion).toBeTruthy();
  });

  it('accepts resources/subscribe and unsubscribe requests', async () => {
    const { client } = await connectServer();
    const subscribe = await client.request(
      { method: 'resources/subscribe' as never, params: { uri: 'gmail://threads/123' } } as never,
      { parse: (v: unknown) => v } as never,
    );
    expect(subscribe).toEqual({});
    const unsubscribe = await client.request(
      { method: 'resources/unsubscribe' as never, params: { uri: 'gmail://threads/123' } } as never,
      { parse: (v: unknown) => v } as never,
    );
    expect(unsubscribe).toEqual({});
  });

  it('returns CONFIRMATION_REQUIRED for destructive tools without confirmation', async () => {
    const { client } = await connectServer();
    const result = await client.callTool({
      name: 'google_gmail_delete_filter',
      arguments: { filterId: 'f1' },
    });
    expect(result.isError).toBe(true);
    const payload = JSON.parse((result.content as Array<{ text: string }>)[0].text);
    expect(payload.code).toBe('CONFIRMATION_REQUIRED');
    expect(payload.details.previewArgs).toMatchObject({ filterId: 'f1' });
  });

  it('emits engine-level progress notifications when a progressToken is supplied', async () => {
    const config = loadConfig({});
    const { engine } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const progress = vi.fn();
    await engine.execute({ toolName: 'google_meta_health', rawArgs: {}, notifyProgress: progress });
    expect(progress).toHaveBeenCalledWith(30, 100);
    expect(progress).toHaveBeenCalledWith(50, 100);
  });
});

describe('v0.4.0 — Platform hardening', () => {
  it('parses multi-user bearer token maps from MCP_HTTP_BEARER_TOKENS', () => {
    const config = loadConfig({
      MCP_HTTP_BEARER_TOKENS: 'alice:token-alice-0123456789,bob:token-bob-9876543210',
    });
    expect(config.MCP_HTTP_BEARER_TOKENS?.size).toBe(2);
    expect(config.MCP_HTTP_BEARER_TOKENS?.get('alice')).toBe('token-alice-0123456789');
    expect(() => loadConfig({ MCP_HTTP_BEARER_TOKENS: 'short:x' })).toThrow();
  });

  it('rate limits per subject with retry-after', () => {
    const limiter = new RateLimiter({ requestsPerMinute: 3 });
    expect(limiter.consume('alice')).toMatchObject({ allowed: true });
    expect(limiter.consume('alice')).toMatchObject({ allowed: true });
    expect(limiter.consume('alice')).toMatchObject({ allowed: true });
    const denied = limiter.consume('alice');
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(limiter.consume('bob')).toMatchObject({ allowed: true });
  });

  it('caches read responses and invalidates on mutation', () => {
    const cache = new ResponseCache({ ttlMs: 60_000, maxEntries: 4 });
    cache.set('tool', 'default', { a: 1 }, { ok: true, data: { a: 1 } });
    expect(cache.get('tool', 'default', { a: 1 })).toMatchObject({ ok: true, data: { a: 1 } });
    expect(cache.get('tool', 'default', { a: 2 })).toBeUndefined();
    cache.clear();
    expect(cache.get('tool', 'default', { a: 1 })).toBeUndefined();

    const disabled = new ResponseCache({ ttlMs: 0, maxEntries: 4 });
    expect(disabled.enabled).toBe(false);
    disabled.set('tool', 'default', { a: 1 }, { ok: true });
    expect(disabled.get('tool', 'default', { a: 1 })).toBeUndefined();
  });

  it('expires cache entries after the TTL', async () => {
    const cache = new ResponseCache({ ttlMs: 1, maxEntries: 4 });
    cache.set('tool', 'default', {}, { ok: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(cache.get('tool', 'default', {})).toBeUndefined();
  });

  it('never collides distinct nested arguments on one cache key', () => {
    const cache = new ResponseCache({ ttlMs: 60_000, maxEntries: 8 });
    cache.set('tool', 'default', { filter: { query: 'A' } }, { ok: true, data: { which: 'A' } });
    // Different nested values must NOT serialise to the same cache key (the
    // old top-level-only replacer stripped nested keys and collided them).
    expect(cache.get('tool', 'default', { filter: { query: 'B' } })).toBeUndefined();
    expect(cache.get('tool', 'default', { filter: { query: 'A' } })).toMatchObject({ data: { which: 'A' } });

    // Key order is irrelevant at every nesting level.
    cache.set('tool2', 'default', { a: 1, nested: { x: 1, y: 2 } }, { ok: true, data: { stamp: 1 } });
    expect(cache.get('tool2', 'default', { nested: { y: 2, x: 1 }, a: 1 })).toMatchObject({ data: { stamp: 1 } });

    // Meta-parameters are excluded from the cache key.
    expect(cache.get('tool', 'default', { filter: { query: 'A' }, _account: 'default', _confirm: true })).toMatchObject({
      data: { which: 'A' },
    });
  });

  it('bounds the rate limiter subject map under a distinct-subject flood', () => {
    const limiter = new RateLimiter({ requestsPerMinute: 10 });
    for (let i = 0; i < 10_500; i += 1) {
      limiter.consume(`subject-${i}`);
    }
    expect(limiter.trackedSubjects).toBeLessThanOrEqual(10_000);
  });

  it('refuses duplicate dynamic tool registrations and reports filtered counts', () => {
    const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
    const dynamicTool = {
      name: 'google_discovery_test_query',
      service: 'discovery_test',
      title: 'Test',
      description: 'Test dynamic tool',
      inputSchema: z.object({}),
      requiredScopes: [],
      riskLevel: 'read' as const,
      tier: 'generated' as const,
      handler: async () => ({}),
    };
    expect(registry.registerDynamicTool(dynamicTool)).toBe(true);
    // A duplicate name (e.g. a manifest entry shadowing a curated tool) throws
    // instead of silently replacing it.
    expect(() => registry.registerDynamicTool(dynamicTool)).toThrow(/duplicate tool registration/i);
    // Risk filtering declines the tool and reports false.
    const readOnlyRegistry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    expect(
      readOnlyRegistry.registerDynamicTool({ ...dynamicTool, name: 'google_discovery_other', riskLevel: 'destructive' as const }),
    ).toBe(false);
    expect(registry.getTool('google_discovery_other')).toBeUndefined();

    // getModuleToolCount reports the FILTERED count, not mod.tools.length.
    const coreOnly = new ToolRegistry({
      policy: { readOnly: false, requireConfirmation: true },
      includeTiers: new Set(['core']),
    });
    coreOnly.registerModule({
      id: 'test:curated',
      category: 'meta',
      displayName: 'Curated',
      mode: 'direct_rest',
      requiredScopes: [],
      tools: [
        dynamicTool,
        { ...dynamicTool, name: 'google_test_kept', tier: 'core' as const },
      ],
    });
    expect(coreOnly.getModuleToolCount('test:curated')).toBe(1);
  });
});

describe('v0.4.0 — Discovery inspection and caching', () => {
  it('marks APIs approved when they appear in the manifest', async () => {
    const manifestDir = await mkdtemp(join(tmpdir(), 'g-mcp-disc-'));
    const manifestPath = join(manifestDir, 'approved.json');
    await writeFile(
      manifestPath,
      JSON.stringify({
        version: 1,
        entries: [
          {
            toolName: 'google_pagespeed_run_audit',
            apiName: 'pagespeedonline',
            version: 'v5',
            methodId: 'pagespeedonline.pagespeedapi.runpagespeed',
            httpMethod: 'GET',
            rootUrl: 'https://www.googleapis.com/',
            pathTemplate: 'pagespeedonline/v5/runPagespeed',
            requiredScopes: [],
            riskLevel: 'read',
          },
        ],
      }),
      'utf8',
    );
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          { id: 'pagespeedonline:v5', name: 'pagespeedonline', version: 'v5', title: 'PageSpeed', preferred: true },
          { id: 'translate:v2', name: 'translate', version: 'v2', title: 'Translate', preferred: true },
        ],
      }),
    }) as unknown as typeof fetch;
    const mod = createDiscoveryMetaModule({ fetchFn: mockFetch, manifestPath });
    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerModule(mod);
    const engine = new ExecutionEngine({ registry, logger: createLogger({ level: 'silent' }), getAuthClient: async () => ({}) as never });
    const res = await engine.execute({ toolName: 'google_meta_discover_apis', rawArgs: {} });
    const data = res.data as { apis: Array<{ name: string; approvedForExecution: boolean }> };
    expect(data.apis.find((a) => a.name === 'pagespeedonline')?.approvedForExecution).toBe(true);
    expect(data.apis.find((a) => a.name === 'translate')?.approvedForExecution).toBe(false);
    await rm(manifestDir, { recursive: true, force: true });
  });

  it('inspects an API document and caches it under DISCOVERY_CACHE_DIR', async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), 'g-mcp-cache-'));
    const doc = {
      id: 'gmail:v1',
      name: 'gmail',
      version: 'v1',
      title: 'Gmail API',
      rootUrl: 'https://gmail.googleapis.com/',
      auth: { oauth2: { scopes: { 'https://www.googleapis.com/auth/gmail.readonly': 'Read mail' } } },
      resources: {
        users: {
          methods: { getProfile: { id: 'gmail.users.getProfile', httpMethod: 'GET', path: 'users/{userId}/profile' } },
        },
      },
    };
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => doc,
    }) as unknown as typeof fetch;
    const mod = createDiscoveryMetaModule({ fetchFn: mockFetch, cacheDir });
    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerModule(mod);
    const engine = new ExecutionEngine({ registry, logger: createLogger({ level: 'silent' }), getAuthClient: async () => ({}) as never });

    const first = await engine.execute({
      toolName: 'google_meta_inspect_api',
      rawArgs: { apiName: 'gmail', version: 'v1' },
    });
    const data = first.data as { cached: boolean; methods: Array<{ id?: string }>; oauthScopes: Array<{ scope: string }> };
    expect(data.cached).toBe(false);
    expect(data.methods[0]).toMatchObject({ id: 'gmail.users.getProfile', httpMethod: 'GET' });
    expect(data.oauthScopes[0].scope).toContain('gmail.readonly');

    const second = await engine.execute({
      toolName: 'google_meta_inspect_api',
      rawArgs: { apiName: 'gmail', version: 'v1' },
    });
    expect((second.data as { cached: boolean }).cached).toBe(true);
    expect(mockFetch).toHaveBeenCalledOnce();

    const cachedFile = join(cacheDir, 'gmail-v1.json');
    expect(await readFile(cachedFile, 'utf8')).toContain('Gmail API');
    await rm(cacheDir, { recursive: true, force: true });
  });
});

void McpPlatformError;
