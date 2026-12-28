import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { createPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { McpPlatformError } from '../src/engine/errors.js';
import { keepModule } from '../src/integrations/workspace/keep.js';
import { meetModule } from '../src/integrations/workspace/meet.js';
import { appsScriptModule } from '../src/integrations/workspace/script.js';
import { groupsModule } from '../src/integrations/workspace/groups.js';
import {
  cloudFunctionsModule,
  cloudSchedulerModule,
  cloudTasksModule,
  cloudKmsModule,
  gkeModule,
  artifactRegistryModule,
  cloudBuildModule,
  cloudDnsModule,
  spannerModule,
  bigtableModule,
  vertexAiModule,
} from '../src/integrations/cloud/gcp-suite.js';
import { firebaseManagementModule } from '../src/integrations/firebase/management.js';
import { firebaseFirestoreModule } from '../src/integrations/firebase/firestore.js';
import { firebaseExtraModule } from '../src/integrations/firebase/firebase-extra.js';
import { firebaseRealtimeDbModule } from '../src/integrations/firebase/rtdb.js';
import { firebaseAuthAdminModule } from '../src/integrations/firebase/auth.js';
import { firebaseRemoteConfigModule } from '../src/integrations/firebase/remoteconfig.js';
import { firebaseMessagingModule } from '../src/integrations/firebase/messaging.js';
import { firebaseHostingModule } from '../src/integrations/firebase/hosting.js';
import { firebaseRulesModule } from '../src/integrations/firebase/rules.js';
import { firebaseAppDistributionModule } from '../src/integrations/firebase/appdistribution.js';
import type { IntegrationModule } from '../src/integrations/types.js';

/**
 * googleapis is replaced by a chain-recording Proxy so every handler can be
 * asserted against the exact client/method/params it would dispatch.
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

const authClient = { getAccessToken: async () => ({ token: 'test-token' }) };

async function runTool(
  mod: IntegrationModule,
  toolName: string,
  rawArgs: Record<string, unknown>,
  opts: { readOnly?: boolean } = {},
) {
  const registry = new ToolRegistry({
    policy: { readOnly: opts.readOnly ?? true, requireConfirmation: true },
  });
  registry.registerModule(mod);
  const engine = new ExecutionEngine({
    registry,
    logger: createLogger({ level: 'silent' }),
    getAuthClient: async () => authClient as never,
  });
  return await engine.execute({ toolName, rawArgs });
}

function mockFetchJson(payload: unknown, ok = true, status = 200) {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
    headers: new Map([['etag', '"etag-123"']]) as unknown as Headers,
  }) as unknown as typeof fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('v0.3.0 — Full Registration Matrix', () => {
  it('registers every new Workspace, Cloud and Firebase module and tool', () => {
    const config = loadConfig({});
    const { registry } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);

    // Workspace expansion
    expect(names).toContain('google_keep_list_notes');
    expect(names).toContain('google_keep_get_note');
    expect(names).toContain('google_meet_get_space');
    expect(names).toContain('google_meet_list_conference_records');
    expect(names).toContain('google_meet_list_participants');
    expect(names).toContain('google_meet_list_transcripts');
    expect(names).toContain('google_script_list_processes');
    expect(names).toContain('google_script_get_project_content');
    expect(names).toContain('google_groups_list_groups');
    expect(names).toContain('google_groups_list_memberships');

    // Cloud expansion
    expect(names).toContain('google_cloud_functions_list_functions');
    expect(names).toContain('google_cloud_scheduler_list_jobs');
    expect(names).toContain('google_cloud_tasks_list_queues');
    expect(names).toContain('google_cloud_kms_list_keyrings');
    expect(names).toContain('google_cloud_gke_list_clusters');
    expect(names).toContain('google_cloud_artifactregistry_list_repositories');
    expect(names).toContain('google_cloud_build_list_builds');
    expect(names).toContain('google_cloud_dns_list_zones');
    expect(names).toContain('google_cloud_spanner_list_instances');
    expect(names).toContain('google_cloud_bigtable_list_instances');
    expect(names).toContain('google_vertex_list_endpoints');

    // Firebase suite
    expect(names).toContain('google_firebase_list_projects');
    expect(names).toContain('google_firebase_list_apps');
    expect(names).toContain('google_firebase_get_admin_sdk_config');
    expect(names).toContain('google_firestore_list_collections');
    expect(names).toContain('google_firestore_list_documents');
    expect(names).toContain('google_firestore_get_document');
    expect(names).toContain('google_firestore_run_query');
    expect(names).toContain('google_firebase_rtdb_list_instances');
    expect(names).toContain('google_firebase_rtdb_get_data');
    expect(names).toContain('google_firebase_auth_get_config');
    expect(names).toContain('google_firebase_auth_list_tenants');
    expect(names).toContain('google_firebase_remoteconfig_get_template');
    expect(names).toContain('google_firebase_hosting_list_sites');
    expect(names).toContain('google_firebase_hosting_list_releases');
    expect(names).toContain('google_firebase_rules_list_rulesets');
    expect(names).toContain('google_firebase_appdistribution_list_releases');

    // Workflows
    expect(names).toContain('google_cloud_project_inventory');

    // READ_ONLY posture: mutating tools stay hidden
    expect(names).not.toContain('google_keep_delete_note');
    expect(names).not.toContain('google_firestore_create_document');
    expect(names).not.toContain('google_firestore_delete_document');
    expect(names).not.toContain('google_firebase_rtdb_set_data');
    expect(names).not.toContain('google_firebase_rtdb_delete_data');
    expect(names).not.toContain('google_firebase_remoteconfig_update_template');
    expect(names).not.toContain('google_firebase_send_message');
  });

  it('exposes mutating tools once READ_ONLY is relaxed', () => {
    const config = loadConfig({ READ_ONLY: 'false' });
    const { registry } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    expect(names).toContain('google_keep_create_note');
    expect(names).toContain('google_keep_delete_note');
    expect(names).toContain('google_firestore_create_document');
    expect(names).toContain('google_firestore_delete_document');
    expect(names).toContain('google_firebase_rtdb_set_data');
    expect(names).toContain('google_firebase_send_message');
    expect(names).toContain('google_firebase_remoteconfig_update_template');
  });
});

describe('v0.3.0 — Workspace Expansion Handlers', () => {
  it('lists Keep notes through notes.list with pagination mapping', async () => {
    api.responses['notes.list'] = { notes: [{ name: 'notes/abc', title: 'Groceries' }] };
    const res = await runTool(keepModule, 'google_keep_list_notes', { pageSize: 10 });
    const data = res.data as { notes: Array<{ name: string }> };
    expect(data.notes[0]?.name).toBe('notes/abc');
    const call = api.calls.at(-1);
    expect(call?.api).toBe('keep');
    expect(call?.method).toBe('notes.list');
    expect(call?.params?.pageSize).toBe(10);
  });

  it('creates a Keep note with the Section text body', async () => {
    await runTool(keepModule, 'google_keep_create_note', { title: 'Ideas', text: 'hello' }, { readOnly: false });
    const call = api.calls.at(-1);
    expect(call?.method).toBe('notes.create');
    expect(call?.params?.requestBody?.body?.text?.text).toBe('hello');
    expect(call?.params?.requestBody?.title).toBe('Ideas');
  });

  it('lists Meet conference records via conferenceRecords.list', async () => {
    api.responses['conferenceRecords.list'] = { conferenceRecords: [{ name: 'conferenceRecords/xyz' }] };
    const res = await runTool(meetModule, 'google_meet_list_conference_records', { pageSize: 5 });
    const data = res.data as { conferenceRecords: Array<{ name: string }> };
    expect(data.conferenceRecords[0]?.name).toBe('conferenceRecords/xyz');
    expect(api.calls.at(-1)?.api).toBe('meet');
  });

  it('lists Meet participants under a conference record', async () => {
    await runTool(meetModule, 'google_meet_list_participants', {
      conferenceRecord: 'conferenceRecords/xyz',
      pageSize: 10,
    });
    const call = api.calls.at(-1);
    expect(call?.method).toBe('conferenceRecords.participants.list');
    expect(call?.params?.parent).toBe('conferenceRecords/xyz');
  });

  it('reads Apps Script project content and maps files', async () => {
    api.responses['projects.getContent'] = { files: [{ name: 'main' }] };
    const res = await runTool(appsScriptModule, 'google_script_get_project_content', { scriptId: 'abc123' });
    const data = res.data as { files: Array<{ name: string }> };
    expect(data.files).toHaveLength(1);
    expect(api.calls.at(-1)?.params?.scriptId).toBe('abc123');
  });

  it('lists Google Groups with the customers/ parent', async () => {
    api.responses['groups.list'] = { groups: [{ name: 'groups/3zyx', displayName: 'Eng' }] };
    const res = await runTool(groupsModule, 'google_groups_list_groups', {
      parent: 'customers/C046psxkn',
      pageSize: 10,
    });
    const data = res.data as { groups: Array<{ displayName: string }> };
    expect(data.groups[0]?.displayName).toBe('Eng');
    expect(api.calls.at(-1)?.api).toBe('cloudidentity');
  });
});

describe('v0.3.0 — Cloud Expansion Handlers', () => {
  it('lists Cloud Functions with the region parent', async () => {
    await runTool(cloudFunctionsModule, 'google_cloud_functions_list_functions', {
      project: 'myproj',
      region: 'europe-west1',
    });
    const call = api.calls.at(-1);
    expect(call?.api).toBe('cloudfunctions');
    expect(call?.params?.parent).toBe('projects/myproj/locations/europe-west1');
  });

  it('lists Cloud Scheduler jobs and Cloud Tasks queues with location parents', async () => {
    await runTool(cloudSchedulerModule, 'google_cloud_scheduler_list_jobs', { project: 'p1' });
    expect(api.calls.at(-1)?.params?.parent).toBe('projects/p1/locations/us-central1');
    await runTool(cloudTasksModule, 'google_cloud_tasks_list_queues', { project: 'p1' });
    expect(api.calls.at(-1)?.api).toBe('cloudtasks');
  });

  it('lists KMS crypto keys under a key ring parent', async () => {
    await runTool(cloudKmsModule, 'google_cloud_kms_list_crypto_keys', {
      keyRing: 'projects/myproj/locations/global/keyRings/myring',
    });
    const call = api.calls.at(-1);
    expect(call?.api).toBe('cloudkms');
    expect(call?.params?.parent).toBe('projects/myproj/locations/global/keyRings/myring');
  });

  it('lists GKE clusters aggregated across locations', async () => {
    await runTool(gkeModule, 'google_cloud_gke_list_clusters', { project: 'myproj' });
    const call = api.calls.at(-1);
    expect(call?.api).toBe('container');
    expect(call?.params?.parent).toBe('projects/myproj/locations/-');
  });

  it('lists Artifact Registry repos, Cloud Builds, DNS zones, Spanner and Bigtable instances', async () => {
    await runTool(artifactRegistryModule, 'google_cloud_artifactregistry_list_repositories', { project: 'p1' });
    expect(api.calls.at(-1)?.api).toBe('artifactregistry');
    await runTool(cloudBuildModule, 'google_cloud_build_list_builds', { project: 'p1' });
    expect(api.calls.at(-1)?.params?.projectId).toBe('p1');
    await runTool(cloudDnsModule, 'google_cloud_dns_list_zones', { project: 'p1' });
    expect(api.calls.at(-1)?.params?.maxResults).toBe(25);
    await runTool(spannerModule, 'google_cloud_spanner_list_instances', { project: 'p1' });
    expect(api.calls.at(-1)?.params?.parent).toBe('projects/p1');
    await runTool(bigtableModule, 'google_cloud_bigtable_list_instances', { project: 'p1' });
    expect(api.calls.at(-1)?.api).toBe('bigtableadmin');
  });

  it('generates Vertex AI content against a publisher model path', async () => {
    api.responses['projects.locations.publishers.models.generateContent'] = {
      candidates: [{ content: { parts: [{ text: 'vertex says hi' }] }, finishReason: 'STOP' }],
      usageMetadata: { totalTokens: 5 },
    };
    const res = await runTool(
      vertexAiModule,
      'google_vertex_generate_content',
      {
        project: 'myproj',
        model: 'gemini-2.0-flash',
        prompt: 'hi',
        temperature: 0.7,
        systemInstruction: 'be terse',
      },
      { readOnly: false },
    );
    const data = res.data as { text: string; model: string };
    expect(data.text).toBe('vertex says hi');
    expect(data.model).toBe('gemini-2.0-flash');
    const call = api.calls.at(-1);
    expect(call?.api).toBe('aiplatform');
    expect(call?.params?.model).toBe(
      'projects/myproj/locations/us-central1/publishers/google/models/gemini-2.0-flash',
    );
    expect(call?.params?.requestBody?.systemInstruction?.parts?.[0]?.text).toBe('be terse');
    expect(call?.params?.requestBody?.generationConfig?.temperature).toBe(0.7);
  });
});

describe('v0.3.0 — Firebase Integration Handlers', () => {
  it('lists Firebase projects (results array) and apps (searchApps)', async () => {
    api.responses['projects.list'] = { results: [{ name: 'projects/p1', displayName: 'My App' }] };
    const res = await runTool(firebaseManagementModule, 'google_firebase_list_projects', {});
    const data = res.data as { firebaseProjects: Array<{ displayName: string }> };
    expect(data.firebaseProjects[0]?.displayName).toBe('My App');
    api.responses['projects.searchApps'] = { apps: [{ appId: '1:123:android:com.x', platform: 'ANDROID' }] };
    const appsRes = await runTool(firebaseManagementModule, 'google_firebase_list_apps', { project: 'p1' });
    const appsData = appsRes.data as { apps: Array<{ platform: string }> };
    expect(appsData.apps[0]?.platform).toBe('ANDROID');
    expect(api.calls.at(-1)?.params?.parent).toBe('projects/p1');
  });

  it('gets, lists and queries Firestore documents', async () => {
    await runTool(firebaseFirestoreModule, 'google_firestore_get_document', {
      project: 'p1',
      documentPath: 'users/alice',
    });
    const getCall = api.calls.at(-1);
    expect(getCall?.api).toBe('firestore');
    expect(getCall?.params?.name).toBe('projects/p1/databases/(default)/documents/users/alice');

    api.responses['projects.databases.documents.runQuery'] = [
      { document: { name: 'projects/p1/databases/(default)/documents/orders/1' } },
      {},
    ];
    const queryRes = await runTool(firebaseFirestoreModule, 'google_firestore_run_query', {
      project: 'p1',
      collectionId: 'orders',
      fieldPath: 'status',
      operator: 'EQUAL',
      value: 'open',
      limit: 10,
    });
    const queryData = queryRes.data as { documents: Array<{ name: string }> };
    expect(queryData.documents[0]?.name).toContain('documents/orders/1');
    const queryCall = api.calls.at(-1);
    const structuredQuery = queryCall?.params?.requestBody?.structuredQuery as unknown as {
      from?: Array<{ collectionId?: string }>;
      where?: { fieldFilter?: { field?: { fieldPath?: string }; value?: { stringValue?: string } } };
      limit?: number;
    };
    expect(structuredQuery.from?.[0]?.collectionId).toBe('orders');
    expect(structuredQuery.where?.fieldFilter?.field?.fieldPath).toBe('status');
    expect(structuredQuery.where?.fieldFilter?.value?.stringValue).toBe('open');
    expect(structuredQuery.limit).toBe(10);
  });

  it('patches Firestore documents with the flattened updateMask.fieldPaths query param (v0.8.0: the mask was nested in the document body, where the API ignores it and an unmasked patch replaces the document)', async () => {
    await runTool(
      firebaseExtraModule,
      'google_firestore_update_document',
      {
        project: 'p1',
        documentPath: 'users/alice',
        fields: { age: 31, city: 'Berlin' },
      },
      { readOnly: false },
    );
    const call = api.calls.at(-1);
    expect(call?.api).toBe('firestore');
    expect(call?.method).toBe('projects.databases.documents.patch');
    expect(call?.params?.['updateMask.fieldPaths']).toEqual(['age', 'city']);
    expect(call?.params?.requestBody?.updateMask).toBeUndefined();
    expect(call?.params?.requestBody?.fields).toMatchObject({ age: { integerValue: '31' }, city: { stringValue: 'Berlin' } });
  });

  it('creates Firestore documents with wrapped field values', async () => {
    await runTool(
      firebaseFirestoreModule,
      'google_firestore_create_document',
      {
        project: 'p1',
        collectionId: 'users',
        documentId: 'alice',
        fields: { name: 'Alice', age: 30, active: true },
      },
      { readOnly: false },
    );
    const call = api.calls.at(-1);
    expect(call?.method).toContain('createDocument');
    expect(call?.params?.requestBody?.fields?.name?.stringValue).toBe('Alice');
    expect(call?.params?.requestBody?.fields?.age?.integerValue).toBe('30');
    expect(call?.params?.requestBody?.fields?.active?.booleanValue).toBe(true);
  });

  it('reads Realtime Database data over REST with a bearer token', async () => {
    const fetchMock = mockFetchJson({ name: 'Alice' });
    vi.stubGlobal('fetch', fetchMock);
    const res = await runTool(firebaseRealtimeDbModule, 'google_firebase_rtdb_get_data', {
      databaseUrl: 'https://mydb-default-rtdb.firebaseio.com',
      path: '/users/alice',
    });
    const data = res.data as { data: { name: string } };
    expect(data.data.name).toBe('Alice');
    const url = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
    expect(url).toBe('https://mydb-default-rtdb.firebaseio.com/users/alice/.json');
    const init = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-token');
  });

  it('rejects Realtime Database path traversal', async () => {
    vi.stubGlobal('fetch', mockFetchJson(null));
    await expect(
      runTool(firebaseRealtimeDbModule, 'google_firebase_rtdb_get_data', {
        databaseUrl: 'https://mydb-default-rtdb.firebaseio.com',
        path: '/users/../secrets',
      }),
    ).rejects.toThrow(McpPlatformError);
  });

  it('writes Realtime Database data with PUT', async () => {
    const fetchMock = mockFetchJson({ name: 'Alice' });
    vi.stubGlobal('fetch', fetchMock);
    await runTool(
      firebaseRealtimeDbModule,
      'google_firebase_rtdb_set_data',
      { databaseUrl: 'https://mydb.firebaseio.com', path: '/users/alice', value: { name: 'Alice' } },
      { readOnly: false },
    );
    const init = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Alice' });
  });

  it('gets the Firebase Auth project config and tenants via Identity Toolkit', async () => {
    await runTool(firebaseAuthAdminModule, 'google_firebase_auth_get_config', { project: 'p1' });
    expect(api.calls.at(-1)?.api).toBe('identitytoolkit');
    await runTool(firebaseAuthAdminModule, 'google_firebase_auth_list_tenants', { project: 'p1' });
    expect(api.calls.at(-1)?.params?.parent).toBe('projects/p1');
  });

  it('fetches and publishes Remote Config templates over direct REST', async () => {
    const fetchMock = mockFetchJson({ parameters: { motto: { defaultValue: 'hi' } }, version: { versionNumber: 3 } });
    vi.stubGlobal('fetch', fetchMock);
    const res = await runTool(firebaseRemoteConfigModule, 'google_firebase_remoteconfig_get_template', { project: 'p1' });
    const data = res.data as { etag?: string };
    expect(data.etag).toBe('"etag-123"');
    const getUrl = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
    expect(getUrl).toBe('https://firebaseremoteconfig.googleapis.com/v1/projects/p1/remoteConfig');

    await runTool(
      firebaseRemoteConfigModule,
      'google_firebase_remoteconfig_update_template',
      { project: 'p1', parameters: { motto: { defaultValue: 'hello' } }, etag: '"etag-123"' },
      { readOnly: false },
    );
    const putInit = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[1]?.[1] as RequestInit;
    expect(putInit.method).toBe('PUT');
    expect((putInit.headers as Record<string, string>)['if-match']).toBe('"etag-123"');
    expect(JSON.parse(String(putInit.body))).toEqual({ parameters: { motto: { defaultValue: 'hello' } }, conditions: [] });
  });

  it('gates FCM sends behind confirmation and then dispatches to projects.messages.send', async () => {
    await expect(
      runTool(firebaseMessagingModule, 'google_firebase_send_message', {
        project: 'p1',
        token: 'a'.repeat(40),
        title: 'Hi',
        body: 'There',
      }, { readOnly: false }),
    ).rejects.toThrow(/confirmation/i);

    api.responses['projects.messages.send'] = { name: 'projects/p1/messages/0:123' };
    const res = await runTool(
      firebaseMessagingModule,
      'google_firebase_send_message',
      {
        project: 'p1',
        token: 'a'.repeat(40),
        title: 'Hi',
        body: 'There',
        data: { kind: 'test' },
        _confirm: true,
      },
      { readOnly: false },
    );
    const data = res.data as { message_id?: string };
    expect(data.message_id).toBe('projects/p1/messages/0:123');
    const call = api.calls.at(-1);
    expect(call?.api).toBe('fcm');
    expect(call?.method).toBe('projects.messages.send');
    expect(call?.params?.parent).toBe('projects/p1');
    expect(call?.params?.requestBody?.message?.notification?.title).toBe('Hi');
    expect(call?.params?.requestBody?.message?.token).toBe('a'.repeat(40));
    expect(call?.params?.requestBody?.message?.data?.kind).toBe('test');
  });

  it('rejects FCM messages without exactly one target', async () => {
    await expect(
      runTool(firebaseMessagingModule, 'google_firebase_send_message', {
        project: 'p1',
        token: 'a'.repeat(40),
        topic: 'news',
        title: 'Hi',
        body: 'There',
        _confirm: true,
      }, { readOnly: false }),
    ).rejects.toThrow(McpPlatformError);
  });

  it('lists Hosting sites via projects.sites.list and releases via sites.releases.list', async () => {
    api.responses['projects.sites.list'] = { sites: [{ name: 'sites/my-site' }] };
    const res = await runTool(firebaseHostingModule, 'google_firebase_hosting_list_sites', { project: 'p1' });
    const data = res.data as { sites: Array<{ name: string }> };
    expect(data.sites[0]?.name).toBe('sites/my-site');
    expect(api.calls.at(-1)?.params?.parent).toBe('projects/p1');

    api.responses['sites.releases.list'] = { releases: [{ name: 'sites/my-site/releases/abc' }] };
    await runTool(firebaseHostingModule, 'google_firebase_hosting_list_releases', { site: 'sites/my-site' });
    expect(api.calls.at(-1)?.params?.parent).toBe('sites/my-site');
  });

  it('lists Firebase Rules rulesets, releases and App Distribution releases', async () => {
    await runTool(firebaseRulesModule, 'google_firebase_rules_list_rulesets', { project: 'p1' });
    expect(api.calls.at(-1)?.api).toBe('firebaserules');
    await runTool(firebaseRulesModule, 'google_firebase_rules_list_releases', { project: 'p1' });
    expect(api.calls.at(-1)?.method).toBe('projects.releases.list');
    await runTool(firebaseAppDistributionModule, 'google_firebase_appdistribution_list_releases', {
      parent: 'projects/12345/apps/1:12345:android:com.example.app',
    });
    expect(api.calls.at(-1)?.api).toBe('firebaseappdistribution');
  });
});

describe('v0.3.0 — Cloud Project Inventory Workflow', () => {
  it('reports structured partial failure across all 9 services without credentials', async () => {
    const config = loadConfig({});
    const { engine } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const res = await engine.execute({
      toolName: 'google_cloud_project_inventory',
      rawArgs: { project: 'myproj' },
    });
    const data = res.data as {
      partialFailure: boolean;
      summary: { totalSteps: number; succeeded: number; failed: number };
      steps: Array<{ step: string; ok: boolean; error?: { code: string } }>;
    };
    expect(data.summary.totalSteps).toBe(9);
    expect(data.partialFailure).toBe(true);
    expect(data.steps.every((s) => !s.ok && s.error?.code === 'AUTH_REQUIRED')).toBe(true);
    expect(data.steps.map((s) => s.step)).toEqual([
      'project',
      'enabled_apis',
      'billing',
      'storage',
      'bigquery',
      'cloud_run',
      'gke',
      'spanner',
      'bigtable',
    ]);
  });
});
