/**
 * End-to-end smoke test: spawns the built server over STDIO, drives it with a
 * real MCP client (initialize -> tools/list -> tools/call x3), and prints a
 * summary used to validate the release build.
 */
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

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
console.log('TOOL_COUNT:', toolNames.length);
console.log('HAS_META_HEALTH:', toolNames.includes('google_meta_health'));
console.log('HAS_GEMINI:', toolNames.includes('google_gemini_generate'));
console.log('HAS_DIRECTIONS:', toolNames.includes('google_maps_get_directions'));
console.log('HAS_DISCOVERY_PAGESPEED:', toolNames.includes('google_pagespeed_run_audit'));
console.log('HAS_KEEP:', toolNames.includes('google_keep_list_notes'));
console.log('HAS_MEET:', toolNames.includes('google_meet_list_conference_records'));
console.log('HAS_SCRIPT:', toolNames.includes('google_script_get_project_content'));
console.log('HAS_GKE:', toolNames.includes('google_cloud_gke_list_clusters'));
console.log('HAS_VERTEX:', toolNames.includes('google_vertex_generate_content'));
console.log('HAS_FIREBASE_PROJECTS:', toolNames.includes('google_firebase_list_projects'));
console.log('HAS_FIRESTORE_QUERY:', toolNames.includes('google_firestore_run_query'));
console.log('HAS_RTDB_READ:', toolNames.includes('google_firebase_rtdb_get_data'));
console.log('HAS_REMOTECONFIG:', toolNames.includes('google_firebase_remoteconfig_get_template'));
console.log('HAS_FCM:', toolNames.includes('google_firebase_send_message'));
console.log('HAS_CLOUD_INVENTORY:', toolNames.includes('google_cloud_project_inventory'));

const health = await client.callTool({ name: 'google_meta_health', arguments: {} });
const healthStructured = health.structuredContent;
console.log('HEALTH_STATUS:', healthStructured?.data?.status ?? 'missing');
console.log('HEALTH_TOOLCOUNT:', healthStructured?.data?.toolCount ?? 'missing');
console.log('HEALTH_NODEVERSION:', healthStructured?.data?.nodeVersion ?? 'missing');

const listTools = await client.callTool({
  name: 'google_meta_list_tools',
  arguments: { serviceFilter: 'gemini' },
});
const lt = listTools.structuredContent;
console.log('GEMINI_TOOL_LIST_COUNT:', lt?.data?.count ?? 'missing');

// A Gmail call without credentials must fail closed with structured AUTH_REQUIRED.
const gmailRes = await client.callTool({ name: 'google_gmail_search_messages', arguments: { query: 'test' } });
const gmailErr = gmailRes.structuredContent;
console.log('GMAIL_FAIL_CLOSED_CODE:', gmailErr?.code ?? 'missing');
console.log('GMAIL_IS_ERROR_TEXT:', JSON.stringify(gmailRes.content).includes('AUTH_REQUIRED'));

// A destructive call must be blocked without _confirm even in READ_ONLY=false.
const driveRes = await client.callTool({ name: 'google_drive_delete_file', arguments: { fileId: 'abc' } });
const driveErr = driveRes.structuredContent;
console.log('DRIVE_CONFIRMATION_GATE:', driveErr?.code ?? 'missing');

// Gemini without an API key must fail closed.
const geminiRes = await client.callTool({ name: 'google_gemini_generate', arguments: { prompt: 'hi' } });
const geminiErr = geminiRes.structuredContent;
console.log('GEMINI_FAIL_CLOSED_CODE:', geminiErr?.code ?? 'missing');

await client.close();
process.exit(0);
