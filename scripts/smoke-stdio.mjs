/**
 * End-to-end smoke test: spawns the built server over STDIO, drives it with a
 * real MCP client (initialize -> tools/list -> tools/call x3), and prints a
 * summary used to validate the release build.
 */
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { deriveCounts } from './derive-counts.mjs';

const expected = await deriveCounts({ READ_ONLY: 'false', LOG_LEVEL: 'error' });

/**
 * Asserting smoke helper: a failed check records a failure and the script
 * exits non-zero (L-04). Previously every check only printed a label.
 */
let failures = 0;
function check(label, condition, detail = '') {
  const ok = Boolean(condition);
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}:`, label, detail);
  return ok;
}
function finish() {
  if (failures > 0) {
    console.error(`Smoke test failed: ${failures} check(s)`);
    process.exitCode = 1;
  }
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/index.js'],
  env: {
    ...process.env,
    READ_ONLY: 'false',
    LOG_LEVEL: 'error',
  },
});

const client = new Client({ name: 'smoke-test', version: '0.0.0' });
await client.connect(transport);

const init = await client.listTools();
const toolNames = init.tools.map((t) => t.name);
check('TOOL_COUNT', toolNames.length === expected.total, `(actual ${toolNames.length}, derived ${expected.total})`);
check('HAS_META_HEALTH', toolNames.includes('google_meta_health'));
check('HAS_GEMINI', toolNames.includes('google_gemini_generate'));
check('HAS_DIRECTIONS', toolNames.includes('google_maps_get_directions'));
check('HAS_DISCOVERY_PAGESPEED', toolNames.includes('google_discovery_pagespeedonline_run_audit'));
check('HAS_KEEP', toolNames.includes('google_keep_list_notes'));
check('HAS_MEET', toolNames.includes('google_meet_list_conference_records'));
check('HAS_SCRIPT', toolNames.includes('google_script_get_project_content'));
check('HAS_GKE', toolNames.includes('google_cloud_gke_list_clusters'));
check('HAS_VERTEX', toolNames.includes('google_vertex_generate_content'));
check('HAS_FIREBASE_PROJECTS', toolNames.includes('google_firebase_list_projects'));
check('HAS_FIRESTORE_QUERY', toolNames.includes('google_firestore_run_query'));
check('HAS_RTDB_READ', toolNames.includes('google_firebase_rtdb_get_data'));
check('HAS_REMOTECONFIG', toolNames.includes('google_firebase_remoteconfig_get_template'));
check('HAS_FCM', toolNames.includes('google_firebase_send_message'));
check('HAS_CLOUD_INVENTORY', toolNames.includes('google_cloud_project_inventory'));
check('HAS_V050_M11_TOOLS', [
  'google_documentai_list_processors',
  'google_documentai_process_document',
  'google_documentai_batch_process_documents',
  'google_vertex_create_batch_prediction_job',
  'google_vertex_list_tuning_jobs',
  'google_vertex_create_tuning_job',
  'google_cloud_trace_list_traces',
  'google_cloud_trace_write_spans',
  'google_classroom_create_course_work',
  'google_classroom_grade_submission',
  'google_classroom_return_submission',
  'google_classroom_list_student_submissions',
].every((n) => toolNames.includes(n)));
check('HAS_V050_DISCOVERY_EXPANSION', [
  'google_discovery_calendar_list_calendars',
  'google_discovery_tasks_list_tasklists',
  'google_discovery_gmail_list_labels',
  'google_discovery_drive_list_files',
  'google_discovery_sheets_get_spreadsheet',
  'google_discovery_bigquery_list_datasets',
  'google_discovery_storage_list_buckets',
  'google_discovery_compute_list_instances',
  'google_discovery_books_search_volumes',
  'google_discovery_generativelanguage_list_models',
  'google_discovery_civicinfo_find_divisions',
].every((n) => toolNames.includes(n)));
check('HAS_V040_PROTOCOL_TOOLS', [
  'google_gmail_list_filters',
  'google_drive_list_permissions',
  'google_docs_batch_update',
  'google_sheets_add_sheet',
  'google_calendar_respond_invitation',
  'google_tasks_update_task',
  'google_chat_create_space',
  'google_people_create_contact',
  'google_bigquery_create_dataset',
  'google_cloud_storage_create_bucket',
  'google_cloud_monitoring_list_timeseries',
  'google_cloud_get_project_iam_policy',
  'google_cloud_build_trigger_build',
  'google_cloud_dns_create_change',
  'google_firestore_update_document',
  'google_rules_create_ruleset',
  'google_firebase_send_multicast',
  'google_admin_list_users',
  'google_vault_list_matters',
  'google_classroom_list_courses',
  'google_analytics_run_report',
  'google_searchconsole_query',
  'google_vision_annotate_image',
  'google_tts_synthesize',
  'google_vertex_generate_content_stream',
  'google_gemini_generate_stream',
  'google_gemini_count_tokens',
  'google_maps_street_view_metadata',
  'google_translate_list_glossaries',
  'google_proxy_list_servers',
  'google_meta_inspect_api',
  'google_cloud_run_scale_service',
].every((n) => toolNames.includes(n)));
check('HAS_V060_META_TOOLS', [
  'google_meta_search_tools',
  'google_meta_get_tool_schema',
  'google_meta_invoke_tool',
  'google_task_list',
  'google_task_get',
  'google_task_cancel',
].every((n) => toolNames.includes(n)));

const capabilities = client.getServerCapabilities?.() ?? null;
check('CAPABILITIES_RESOURCES', Boolean(capabilities?.resources));
check('CAPABILITIES_PROMPTS', Boolean(capabilities?.prompts));
check('CAPABILITIES_LOGGING', Boolean(capabilities?.logging));
check('CAPABILITIES_COMPLETIONS', Boolean(capabilities?.completions));

const resources = await client.listResources();
check('RESOURCE_COUNT', resources.resources.length > 0);
check('HAS_META_HEALTH_RESOURCE', resources.resources.some((r) => r.uri === 'google://meta/health'));

const templates = await client.listResourceTemplates();
check('RESOURCE_TEMPLATE_COUNT', templates.resourceTemplates.length > 0);
check('HAS_GMAIL_THREAD_TEMPLATE', templates.resourceTemplates.some((t) => t.uriTemplate === 'gmail://threads/{threadId}'));
check('HAS_CALENDAR_SCOPED_TEMPLATE', templates.resourceTemplates.some((t) => t.uriTemplate === 'calendar://calendars/{calendarId}/events/{eventId}'));

const search = await client.callTool({
  name: 'google_meta_search_tools',
  arguments: { query: 'gmail label', limit: 5 },
});
const searchPayload = JSON.parse(search.content[0].text);
check('META_SEARCH_GMAIL_LABEL_COUNT', searchPayload.data.count > 0);
check('META_SEARCH_MATCHES_GMAIL', searchPayload.data.tools.every((t) => t.name.includes('gmail')));
const schema = await client.callTool({
  name: 'google_meta_get_tool_schema',
  arguments: { tool: 'google_gmail_search_messages' },
});
const schemaPayload = JSON.parse(schema.content[0].text);
check('META_SCHEMA_TYPE', schemaPayload.data.inputSchema.type === 'object');
check('META_SCHEMA_HAS_QUERY', Object.keys(schemaPayload.data.inputSchema.properties ?? {}).includes('query'));

const prompts = await client.listPrompts();
check('PROMPT_COUNT', prompts.prompts.length > 0);
check('HAS_TRIAGE_PROMPT', prompts.prompts.some((p) => p.name === 'triage-inbox'));
check('HAS_LOG_ALERTING_PROMPT', prompts.prompts.some((p) => p.name === 'log-alerting-review'));
check('HAS_AUDIT_DIGEST_PROMPT', prompts.prompts.some((p) => p.name === 'cross-service-audit-digest'));
const rendered = await client.getPrompt({ name: 'triage-inbox', arguments: {} });
check('TRIAGE_PROMPT_RENDERS', JSON.stringify(rendered).includes('google_gmail_search_messages'));

const health = await client.callTool({ name: 'google_meta_health', arguments: {} });
const healthStructured = health.structuredContent;
check('HEALTH_STATUS', healthStructured?.data?.status === 'ok');
check('HEALTH_TOOLCOUNT', healthStructured?.data?.toolCount === expected.total, `(actual ${healthStructured?.data?.toolCount}, derived ${expected.total})`);
check('HEALTH_NODEVERSION', Boolean(healthStructured?.data?.nodeVersion));

const listTools = await client.callTool({
  name: 'google_meta_list_tools',
  arguments: { serviceFilter: 'gemini' },
});
const lt = listTools.structuredContent;
check('GEMINI_TOOL_LIST_COUNT', (lt?.data?.count ?? 0) > 0);

// A Gmail call without credentials must fail closed with structured AUTH_REQUIRED.
const gmailRes = await client.callTool({ name: 'google_gmail_search_messages', arguments: { query: 'test' } });
const gmailErr = gmailRes.structuredContent;
check('GMAIL_FAIL_CLOSED_CODE', gmailErr?.code === 'AUTH_REQUIRED');
check('GMAIL_IS_ERROR_TEXT', JSON.stringify(gmailRes.content).includes('AUTH_REQUIRED'));

// A destructive call must be blocked without _confirm even in READ_ONLY=false.
const driveRes = await client.callTool({ name: 'google_drive_delete_file', arguments: { fileId: 'abc' } });
const driveErr = driveRes.structuredContent;
check('DRIVE_CONFIRMATION_GATE', driveErr?.code === 'CONFIRMATION_REQUIRED');

// Gemini without an API key must fail closed.
const geminiRes = await client.callTool({ name: 'google_gemini_generate', arguments: { prompt: 'hi' } });
const geminiErr = geminiRes.structuredContent;
check('GEMINI_FAIL_CLOSED_CODE', geminiErr?.code === 'AUTH_REQUIRED');

await client.close();
finish();
