import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash as nodeCreateHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/logging/logger.js';
import { createPlatform } from '../src/server/create-server.js';
import { buildMcpServer, createSharedPlatform } from '../src/server/create-server.js';
import { ToolRegistry } from '../src/registry/tool-registry.js';
import { ExecutionEngine } from '../src/engine/execution-engine.js';
import { OAuthAuthorizationServer } from '../src/auth/authorization-server.js';
import { documentAiModule } from '../src/integrations/cloud/documentai.js';
import { vertexJobsModule } from '../src/integrations/cloud/vertex-jobs.js';
import { cloudTraceModule } from '../src/integrations/cloud/cloud-trace.js';
import { classroomModule } from '../src/integrations/workspace/admin-suite.js';
import { createGeminiExtraModule } from '../src/integrations/ai/gemini-extra.js';
import { buildApprovedDiscoveryTool } from '../src/discovery/rest-adapter.js';
import type { ApprovedDiscoveryEntry } from '../src/discovery/discovery-engine.js';
import type { IntegrationModule } from '../src/integrations/types.js';

/**
 * v0.5.0 (M11) test suite: streaming tool results (_stream chunk channel),
 * the full OAuth 2.1 authorization-server flow (RFC 8414 / 7591 / 7592 /
 * 6749 + PKCE / 7009 relayed to Google), Document AI, Vertex AI batch
 * prediction + tuning jobs, Cloud Trace span queries + ingestion, Classroom
 * coursework/submission write paths, the new prompts and the Discovery
 * manifest expansion pack.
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

afterEach(() => {
  api.calls.length = 0;
});

// ---------------------------------------------------------------------------
// Registration matrix
// ---------------------------------------------------------------------------
describe('v0.5.0 — M11 tool registration matrix', () => {
  it('registers all 22 new curated tools when READ_ONLY is relaxed', () => {
    const config = loadConfig({ READ_ONLY: 'false' });
    const { registry } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);

    // Document AI
    expect(names).toContain('google_documentai_list_processors');
    expect(names).toContain('google_documentai_get_processor');
    expect(names).toContain('google_documentai_list_processor_versions');
    expect(names).toContain('google_documentai_process_document');
    expect(names).toContain('google_documentai_batch_process_documents');

    // Vertex AI batch prediction + tuning
    expect(names).toContain('google_vertex_create_batch_prediction_job');
    expect(names).toContain('google_vertex_list_batch_prediction_jobs');
    expect(names).toContain('google_vertex_get_batch_prediction_job');
    expect(names).toContain('google_vertex_cancel_batch_prediction_job');
    expect(names).toContain('google_vertex_create_tuning_job');
    expect(names).toContain('google_vertex_list_tuning_jobs');
    expect(names).toContain('google_vertex_get_tuning_job');
    expect(names).toContain('google_vertex_cancel_tuning_job');

    // Cloud Trace
    expect(names).toContain('google_cloud_trace_list_traces');
    expect(names).toContain('google_cloud_trace_get_trace');
    expect(names).toContain('google_cloud_trace_write_spans');

    // Classroom coursework/submission write paths
    expect(names).toContain('google_classroom_create_course_work');
    expect(names).toContain('google_classroom_update_course_work');
    expect(names).toContain('google_classroom_list_student_submissions');
    expect(names).toContain('google_classroom_get_student_submission');
    expect(names).toContain('google_classroom_grade_submission');
    expect(names).toContain('google_classroom_return_submission');
  });

  it('hides the new write tools under the READ_ONLY default posture', () => {
    const config = loadConfig({});
    const { registry } = createPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const names = registry.listTools().map((t) => t.name);
    expect(names).not.toContain('google_documentai_batch_process_documents');
    expect(names).not.toContain('google_vertex_create_batch_prediction_job');
    expect(names).not.toContain('google_vertex_cancel_tuning_job');
    expect(names).not.toContain('google_cloud_trace_write_spans');
    expect(names).not.toContain('google_classroom_create_course_work');
    expect(names).not.toContain('google_classroom_grade_submission');
    expect(names).toContain('google_documentai_list_processors');
    expect(names).toContain('google_cloud_trace_list_traces');
    expect(names).toContain('google_classroom_list_student_submissions');
  });
});

// ---------------------------------------------------------------------------
// Handler assertions
// ---------------------------------------------------------------------------
describe('v0.5.0 — Document AI handlers', () => {
  it('lists processors with a location-scoped parent', async () => {
    api.responses['projects.locations.processors.list'] = { processors: [{ name: 'p1' }] };
    const result = await runTool(documentAiModule, 'google_documentai_list_processors', { project: 'proj-1', location: 'eu' });
    expect(api.calls.at(-1)?.method).toBe('projects.locations.processors.list');
    expect(api.calls.at(-1)?.params.parent).toBe('projects/proj-1/locations/eu');
    expect(result.data).toMatchObject({ processors: [{ name: 'p1' }] });
  });

  it('processes an inline document with a processor name', async () => {
    api.responses['projects.locations.processors.process'] = { document: { text: 'extracted' } };
    const result = await runTool(
      documentAiModule,
      'google_documentai_process_document',
      {
        name: 'projects/p/locations/us/processors/ocr',
        documentBase64: 'ZmFrZQ==',
      },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('projects.locations.processors.process');
    expect(api.calls.at(-1)?.params.name).toBe('projects/p/locations/us/processors/ocr');
    expect(api.calls.at(-1)?.params.requestBody.inlineDocument.content).toBe('ZmFrZQ==');
    expect((result.data as { document: { text: string } }).document.text).toBe('extracted');
  });

  it('starts a batch job with a GCS prefix input and output config', async () => {
    const result = await runTool(
      documentAiModule,
      'google_documentai_batch_process_documents',
      {
        name: 'projects/p/locations/us/processors/batch',
        inputDocumentsGcsPrefix: { gcsUriPrefix: 'gs://bucket/invoices/' },
        outputGcsUri: 'gs://bucket/out/',
      },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('projects.locations.processors.batchProcess');
    expect(api.calls.at(-1)?.params.name).toBe('projects/p/locations/us/processors/batch');
    expect(api.calls.at(-1)?.params.requestBody.inputDocuments.gcsPrefix.gcsUriPrefix).toBe('gs://bucket/invoices/');
    expect(api.calls.at(-1)?.params.requestBody.documentOutputConfig.gcsOutputConfig.gcsUri).toBe('gs://bucket/out/');
    expect(result.data).toMatchObject({ done: false });
  });

  it('starts a batch job with individual documents', async () => {
    await runTool(
      documentAiModule,
      'google_documentai_batch_process_documents',
      {
        name: 'projects/p/locations/us/processors/batch',
        documents: [{ gcsUri: 'gs://bucket/a.pdf', mimeType: 'application/pdf' }],
        outputGcsUri: 'gs://bucket/out/',
      },
      { readOnly: false },
    );
    const params = api.calls.at(-1)!.params;
    // H-06: individual documents live under inputDocuments.gcsDocuments.documents
    expect(params.requestBody.inputDocuments.gcsDocuments.documents[0].gcsUri).toBe('gs://bucket/a.pdf');
    expect(params.requestBody.inputDocuments.gcsDocuments.documents[0].mimeType).toBe('application/pdf');
  });
});

describe('v0.5.0 — Vertex AI batch prediction + tuning handlers', () => {
  it('creates a batch prediction job with GCS input and output config', async () => {
    api.responses['projects.locations.batchPredictionJobs.create'] = { name: 'bpj-1', state: 'JOB_STATE_PENDING' };
    const result = await runTool(
      vertexJobsModule,
      'google_vertex_create_batch_prediction_job',
      {
        project: 'proj-1',
        displayName: 'my-batch',
        model: 'projects/proj-1/locations/us-central1/models/model-1',
        gcsInputUris: ['gs://bucket/in.jsonl'],
        gcsOutputUriPrefix: 'gs://bucket/out/',
      },
      { readOnly: false },
    );
    const call = api.calls.at(-1);
    expect(call?.method).toBe('projects.locations.batchPredictionJobs.create');
    expect(call?.params.parent).toBe('projects/proj-1/locations/us-central1');
    expect(call?.params.requestBody.displayName).toBe('my-batch');
    expect(call?.params.requestBody.inputConfig.gcsSource.uris).toEqual(['gs://bucket/in.jsonl']);
    expect(call?.params.requestBody.outputConfig.gcsDestination.outputUriPrefix).toBe('gs://bucket/out/');
    expect(result.data).toMatchObject({ job: 'bpj-1' });
  });

  it('lists batch prediction jobs with a state filter', async () => {
    api.responses['projects.locations.batchPredictionJobs.list'] = {
      batchPredictionJobs: [{ name: 'bpj-1', state: 'JOB_STATE_SUCCEEDED' }],
    };
    const result = await runTool(vertexJobsModule, 'google_vertex_list_batch_prediction_jobs', {
      project: 'proj-1',
      filter: 'state=JOB_STATE_SUCCEEDED',
    });
    expect(api.calls.at(-1)?.params.parent).toBe('projects/proj-1/locations/us-central1');
    expect(api.calls.at(-1)?.params.filter).toBe('state=JOB_STATE_SUCCEEDED');
    expect(result.data).toMatchObject({ jobs: [{ name: 'bpj-1', state: 'JOB_STATE_SUCCEEDED' }] });
  });

  it('cancels a batch prediction job by name', async () => {
    const result = await runTool(
      vertexJobsModule,
      'google_vertex_cancel_batch_prediction_job',
      { name: 'projects/p/locations/l/batchPredictionJobs/123' },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('projects.locations.batchPredictionJobs.cancel');
    expect(api.calls.at(-1)?.params.name).toBe('projects/p/locations/l/batchPredictionJobs/123');
    expect(result.data).toMatchObject({ cancelled: true });
  });

  it('creates a supervised tuning job with string-typed hyperparameters', async () => {
    api.responses['projects.locations.tuningJobs.create'] = { name: 'tj-1', state: 'JOB_STATE_PENDING' };
    const result = await runTool(
      vertexJobsModule,
      'google_vertex_create_tuning_job',
      {
        project: 'proj-1',
        description: 'tune flash',
        baseModel: 'publishers/google/models/gemini-2.0-flash-001',
        trainingDatasetUri: 'gs://bucket/train.jsonl',
        epochCount: 4,
        learningRateMultiplier: 2,
        adapterSize: 'ADAPTER_SIZE_FOUR',
        tunedModelDisplayName: 'my-tuned',
      },
      { readOnly: false },
    );
    const call = api.calls.at(-1);
    expect(call?.method).toBe('projects.locations.tuningJobs.create');
    expect(call?.params.parent).toBe('projects/proj-1/locations/us-central1');
    expect(call?.params.requestBody.baseModel).toBe('publishers/google/models/gemini-2.0-flash-001');
    expect(call?.params.requestBody.description).toBe('tune flash');
    expect(call?.params.requestBody.supervisedTuningSpec.trainingDatasetUri).toBe('gs://bucket/train.jsonl');
    expect(call?.params.requestBody.supervisedTuningSpec.hyperParameters.epochCount).toBe('4');
    expect(call?.params.requestBody.supervisedTuningSpec.hyperParameters.learningRateMultiplier).toBe(2);
    expect(call?.params.requestBody.supervisedTuningSpec.hyperParameters.adapterSize).toBe('ADAPTER_SIZE_FOUR');
    expect(call?.params.requestBody.tunedModelDisplayName).toBe('my-tuned');
    expect(result.data).toMatchObject({ tuningJob: 'tj-1' });
  });

  it('lists and gets tuning jobs', async () => {
    api.responses['projects.locations.tuningJobs.list'] = { tuningJobs: [{ name: 'tj-1', state: 'JOB_STATE_RUNNING' }] };
    const result = await runTool(vertexJobsModule, 'google_vertex_list_tuning_jobs', { project: 'proj-1' });
    expect(api.calls.at(-1)?.params.parent).toBe('projects/proj-1/locations/us-central1');
    expect(result.data).toMatchObject({ tuningJobs: [{ name: 'tj-1' }] });

    await runTool(vertexJobsModule, 'google_vertex_get_tuning_job', { name: 'projects/p/locations/l/tuningJobs/tj-1' });
    expect(api.calls.at(-1)?.method).toBe('projects.locations.tuningJobs.get');
    expect(api.calls.at(-1)?.params.name).toBe('projects/p/locations/l/tuningJobs/tj-1');
  });
});

describe('v0.5.0 — Cloud Trace handlers', () => {
  it('lists traces through the v1 read API with filters', async () => {
    api.responses['projects.traces.list'] = { traces: [{ traceId: 'a'.repeat(32) }] };
    const result = await runTool(cloudTraceModule, 'google_cloud_trace_list_traces', {
      project: 'proj-1',
      startTime: '2026-12-20T00:00:00Z',
      filter: 'service:frontend',
    });
    expect(api.calls.at(-1)?.method).toBe('projects.traces.list');
    expect(api.calls.at(-1)?.params.projectId).toBe('proj-1');
    expect(api.calls.at(-1)?.params.filter).toBe('service:frontend');
    expect(api.calls.at(-1)?.params.startTime).toBe('2026-12-20T00:00:00Z');
    // H-07: no parameters outside the v1 API set may be forwarded.
    const sent = api.calls.at(-1)?.params as Record<string, unknown>;
    expect(sent).not.toHaveProperty('latencyOption');
    expect(sent).not.toHaveProperty('minStartTime');
    expect(sent).not.toHaveProperty('maxStartTime');
    expect((result.data as { traces: unknown[] }).traces).toHaveLength(1);
    expect((result.data as { note: string }).note).toContain('v1 read surface');
  });

  it('gets one trace with the full span tree', async () => {
    api.responses['projects.traces.get'] = { traceId: 'a'.repeat(32), spans: [] };
    await runTool(cloudTraceModule, 'google_cloud_trace_get_trace', { project: 'proj-1', traceId: 'a'.repeat(32) });
    expect(api.calls.at(-1)?.method).toBe('projects.traces.get');
    expect(api.calls.at(-1)?.params).toMatchObject({ projectId: 'proj-1', traceId: 'a'.repeat(32) });
  });

  it('writes custom spans through the v2 batchWrite API', async () => {
    const result = await runTool(
      cloudTraceModule,
      'google_cloud_trace_write_spans',
      {
        project: 'proj-1',
        spans: [
          { name: '/checkout', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), startTime: '2026-12-20T12:00:00.000000000Z', attributes: { env: 'prod' } },
        ],
      },
      { readOnly: false },
    );
    const call = api.calls.at(-1);
    expect(call?.method).toBe('projects.traces.batchWrite');
    expect(call?.api).toBe('cloudtrace');
    expect(call?.params.name).toBe('projects/proj-1');
    const span = call!.params.requestBody.spans[0];
    expect(span.name).toBe(`projects/proj-1/traces/${'a'.repeat(32)}/spans/${'b'.repeat(16)}`);
    expect(span.displayName.value).toBe('/checkout');
    expect(span.attributes.attributeMap.env.stringValue.value).toBe('prod');
    expect(result.data).toMatchObject({ written: 1 });
  });
});

describe('v0.5.0 — Classroom coursework/submission handlers', () => {
  it('creates course work with due dates and points', async () => {
    api.responses['courses.courseWork.create'] = { id: 'cw-1' };
    const result = await runTool(
      classroomModule,
      'google_classroom_create_course_work',
      {
        courseId: 'c1',
        title: 'Essay',
        description: 'Write about X',
        maxPoints: 20,
        dueDate: '2026-12-25',
        dueTimeHour: 9,
        _confirm: true,
      },
      { readOnly: false },
    );
    const call = api.calls.at(-1);
    expect(call?.method).toBe('courses.courseWork.create');
    expect(call?.params.courseId).toBe('c1');
    expect(call?.params.requestBody.title).toBe('Essay');
    expect(call?.params.requestBody.workType).toBe('ASSIGNMENT');
    expect(call?.params.requestBody.maxPoints).toBe(20);
    expect(call?.params.requestBody.dueDate).toEqual({ year: 2026, month: 12, day: 25 });
    expect(call?.params.requestBody.dueTime).toEqual({ hours: 9, minutes: 0 });
    expect((result.data as { id: string }).id).toBe('cw-1');
  });

  it('updates course work with an explicit update mask', async () => {
    await runTool(
      classroomModule,
      'google_classroom_update_course_work',
      { courseId: 'c1', courseWorkId: 'cw-1', updateMask: 'title,state', title: 'New title' },
      { readOnly: false },
    );
    const call = api.calls.at(-1);
    expect(call?.method).toBe('courses.courseWork.patch');
    expect(call?.params.courseId).toBe('c1');
    expect(call?.params.id).toBe('cw-1');
    expect(call?.params.updateMask).toBe('title,state');
    expect(call?.params.requestBody.title).toBe('New title');
  });

  it('lists and reads student submissions', async () => {
    api.responses['courses.courseWork.studentSubmissions.list'] = { studentSubmissions: [{ id: 's1', state: 'TURNED_IN' }] };
    const listed = await runTool(classroomModule, 'google_classroom_list_student_submissions', { courseId: 'c1', courseWorkId: 'cw-1' });
    expect(api.calls.at(-1)?.method).toBe('courses.courseWork.studentSubmissions.list');
    expect(api.calls.at(-1)?.params).toMatchObject({ courseId: 'c1', courseWorkId: 'cw-1' });
    expect(listed.data).toMatchObject({ studentSubmissions: [{ id: 's1' }] });

    await runTool(classroomModule, 'google_classroom_get_student_submission', { courseId: 'c1', courseWorkId: 'cw-1', submissionId: 's1' });
    expect(api.calls.at(-1)?.method).toBe('courses.courseWork.studentSubmissions.get');
    expect(api.calls.at(-1)?.params.id).toBe('s1');
  });

  it('grades a submission with a derived update mask', async () => {
    await runTool(
      classroomModule,
      'google_classroom_grade_submission',
      { courseId: 'c1', courseWorkId: 'cw-1', submissionId: 's1', assignedGrade: 18, draftGrade: 19 },
      { readOnly: false },
    );
    const call = api.calls.at(-1);
    expect(call?.method).toBe('courses.courseWork.studentSubmissions.patch');
    expect(call?.params.updateMask).toBe('draftGrade,assignedGrade');
    expect(call?.params.requestBody).toEqual({ assignedGrade: 18, draftGrade: 19 });
  });

  it('refuses grading without any grade value', async () => {
    await expect(
      runTool(classroomModule, 'google_classroom_grade_submission', { courseId: 'c1', courseWorkId: 'cw-1', submissionId: 's1', _confirm: true }, { readOnly: false }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('returns a submission to its student', async () => {
    const result = await runTool(
      classroomModule,
      'google_classroom_return_submission',
      { courseId: 'c1', courseWorkId: 'cw-1', submissionId: 's1', _confirm: true },
      { readOnly: false },
    );
    expect(api.calls.at(-1)?.method).toBe('courses.courseWork.studentSubmissions.return');
    expect(api.calls.at(-1)?.params).toMatchObject({ courseId: 'c1', courseWorkId: 'cw-1', id: 's1' });
    expect(result.data).toMatchObject({ returned: true });
  });
});

// ---------------------------------------------------------------------------
// Streaming tool results
// ---------------------------------------------------------------------------
function sseResponse(lines: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(lines.map((l) => `data: ${l}\n\n`).join('')));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const GEMINI_SSE = [
  JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hello ' }] } }] }),
  JSON.stringify({ candidates: [{ content: { parts: [{ text: 'world' }] } }] }),
  JSON.stringify({ candidates: [{ content: { parts: [{ text: '!' }] }, finishReason: 'STOP' }], usageMetadata: { totalTokenCount: 12 } }),
];

describe('v0.5.0 — Streaming tool results (_stream channel)', () => {
  it('delivers ordered chunks with cumulative counts when notifyStreamChunk is present', async () => {
    const fetchFn = vi.fn().mockResolvedValue(sseResponse(GEMINI_SSE));
    const geminiModule = createGeminiExtraModule(fetchFn as unknown as typeof fetch, 'test-key');
    const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
    registry.registerModule(geminiModule);
    const chunks: Array<{ index: number; delta: string; cumulativeChars: number }> = [];
    const result = await new ExecutionEngine({
      registry,
      logger: createLogger({ level: 'silent' }),
      getAuthClient: async () => authClient as never,
    }).execute({
      toolName: 'google_gemini_generate_stream',
      rawArgs: { prompt: 'hi' },
      notifyStreamChunk: (chunk) => chunks.push({ index: chunk.index, delta: chunk.delta, cumulativeChars: chunk.cumulativeChars }),
    });
    expect(chunks).toEqual([
      { index: 1, delta: 'Hello ', cumulativeChars: 6 },
      { index: 2, delta: 'world', cumulativeChars: 11 },
      { index: 3, delta: '!', cumulativeChars: 12 },
    ]);
    expect(result.data).toMatchObject({ text: 'Hello world!', chunkCount: 3, stream: { chunksDelivered: 3, characters: 12 } });
  });

  it('aggregates silently when no streaming channel is supplied', async () => {
    const fetchFn = vi.fn().mockResolvedValue(sseResponse(GEMINI_SSE));
    const geminiModule = createGeminiExtraModule(fetchFn as unknown as typeof fetch, 'test-key');
    const registry = new ToolRegistry({ policy: { readOnly: false, requireConfirmation: true } });
    registry.registerModule(geminiModule);
    const result = await new ExecutionEngine({
      registry,
      logger: createLogger({ level: 'silent' }),
      getAuthClient: async () => authClient as never,
    }).execute({ toolName: 'google_gemini_generate_stream', rawArgs: { prompt: 'hi' } });
    expect(result.data).toMatchObject({ text: 'Hello world!', stream: { chunksDelivered: 0, characters: 0 } });
  });

  it('emits notifications/message stream events to the MCP client over an InMemory transport', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(GEMINI_SSE)));
    try {
      const config = loadConfig({ READ_ONLY: 'false', GOOGLE_GEMINI_API_KEY: 'test-key' });
      const shared = createSharedPlatform({ config, logger: createLogger({ level: 'silent' }) });
      const server = buildMcpServer(shared);
      const { InMemoryTransport } = await import('@modelcontextprotocol/server');
      const { Client } = await import('@modelcontextprotocol/client');
      const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      const client = new Client({ name: 'stream-client', version: '1.0.0' }, {});
      await client.connect(clientTransport);

      const notifications: Array<{ method: string; params?: { logger?: string; data?: Record<string, unknown> } }> = [];
      client.setNotificationHandler('notifications/message', (notification) => {
        notifications.push({
          method: 'notifications/message',
          params: notification.params as unknown as { logger?: string; data?: Record<string, unknown> },
        });
      });

      const result = await client.callTool({
        name: 'google_gemini_generate_stream',
        arguments: { prompt: 'hi', _stream: true },
      });
      expect(result.isError).toBeFalsy();
      const payload = JSON.parse((result.content as Array<{ text: string }>)[0].text);
      expect(payload.data.text).toBe('Hello world!');
      expect(payload.data.stream.chunksDelivered).toBe(3);

      const streamEvents = notifications.filter((n) => n.method === 'notifications/message');
      expect(streamEvents.length).toBeGreaterThanOrEqual(3);
      expect(streamEvents[0]!.params?.logger).toBe('tool-stream');
      expect(streamEvents[0]!.params?.data).toMatchObject({ streamEvent: 'tool_chunk', tool: 'google_gemini_generate_stream', index: 1, delta: 'Hello ' });
      expect(streamEvents[2]!.params?.data).toMatchObject({ index: 3, delta: '!', cumulativeChars: 12 });
      await client.close();
      await server.close();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not emit stream chunks when _stream is not set', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(GEMINI_SSE)));
    try {
      const config = loadConfig({ READ_ONLY: 'false', GOOGLE_GEMINI_API_KEY: 'test-key' });
      const shared = createSharedPlatform({ config, logger: createLogger({ level: 'silent' }) });
      const server = buildMcpServer(shared);
      const { InMemoryTransport } = await import('@modelcontextprotocol/server');
      const { Client } = await import('@modelcontextprotocol/client');
      const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      const client = new Client({ name: 'quiet-client', version: '1.0.0' }, {});
      await client.connect(clientTransport);

      const notifications: Array<{ method: string; params?: { logger?: string; data?: Record<string, unknown> } }> = [];
      client.setNotificationHandler('notifications/message', (notification) => {
        notifications.push({
          method: 'notifications/message',
          params: notification.params as unknown as { logger?: string; data?: Record<string, unknown> },
        });
      });

      const result = await client.callTool({ name: 'google_gemini_generate_stream', arguments: { prompt: 'hi' } });
      expect(result.isError).toBeFalsy();
      const payload = JSON.parse((result.content as Array<{ text: string }>)[0].text);
      expect(payload.data.stream.chunksDelivered).toBe(0);
      expect(notifications.filter((n) => n.params?.data?.streamEvent === 'tool_chunk').length).toBe(0);
      await client.close();
      await server.close();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// ---------------------------------------------------------------------------
// OAuth 2.1 authorization server
// ---------------------------------------------------------------------------
const CODE_VERIFIER = 'v'.repeat(48);
const CODE_CHALLENGE = nodeCreateHash('sha256').update(CODE_VERIFIER, 'ascii').digest().toString('base64url');
const CLIENT_STATE = 'client-state-1234567890';

function makeServer(clock?: () => number) {
  const exchanged = vi.fn();
  const created: Array<{ url: string; state: string }> = [];
  const server = new OAuthAuthorizationServer({
    baseUrl: 'http://127.0.0.1:8080',
    googleScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    accessTokenTtlSeconds: 3600,
    logger: createLogger({ level: 'silent' }),
    ...(clock ? { clock } : {}),
    googleRelay: {
      createAuthorizationUrl: async (_scopes, state) => {
        const url = `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`;
        created.push({ url, state });
        return { url, codeVerifier: 'google-verifier-1' };
      },
      exchangeCode: async (accountId, code) => {
        exchanged(accountId, code);
        return {};
      },
    },
  });
  return { server, exchanged, created };
}

function registerClient(server: OAuthAuthorizationServer, extra: Record<string, unknown> = {}): { clientId: string; registrationToken: string } {
  const response = server.registerClient({
    redirect_uris: ['https://client.example/callback'],
    client_name: 'Example MCP Client',
    ...extra,
  });
  const json = response.json as Record<string, string>;
  return { clientId: json.client_id as string, registrationToken: json.registration_access_token as string };
}

async function driveToCode(server: OAuthAuthorizationServer, clientId: string): Promise<{ code: string; redirectUrl: string }> {
  const authorize = await server.authorize(
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: 'https://client.example/callback',
      response_type: 'code',
      state: CLIENT_STATE,
      code_challenge: CODE_CHALLENGE,
      code_challenge_method: 'S256',
    }),
  );
  expect(authorize.status).toBe(302);
  const googleState = new URL(authorize.redirectUrl!).searchParams.get('state') as string;

  const callback = await server.googleCallback(new URLSearchParams({ state: googleState, code: 'google-code-1' }));
  expect(callback.status).toBe(302);
  const redirect = new URL(callback.redirectUrl!);
  expect(redirect.origin + redirect.pathname).toBe('https://client.example/callback');
  return { code: redirect.searchParams.get('code') as string, redirectUrl: redirect.toString() };
}

describe('v0.5.0 — OAuth 2.1 authorization server (RFC 8414 / 7591 / 6749 + PKCE / 7009)', () => {
  it('serves RFC 8414 authorization-server metadata', () => {
    const { server } = makeServer();
    const metadata = server.metadata() as Record<string, unknown>;
    expect(metadata.issuer).toBe('http://127.0.0.1:8080');
    expect(metadata.authorization_endpoint).toBe('http://127.0.0.1:8080/oauth/authorize');
    expect(metadata.token_endpoint).toBe('http://127.0.0.1:8080/oauth/token');
    expect(metadata.registration_endpoint).toBe('http://127.0.0.1:8080/oauth/register');
    expect(metadata.response_types_supported).toEqual(['code']);
    expect(metadata.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
    expect(metadata.code_challenge_methods_supported).toEqual(['S256']);
    expect(metadata.token_endpoint_auth_methods_supported).toContain('none');
  });

  it('registers public clients dynamically (RFC 7591)', () => {
    const { server } = makeServer();
    const response = server.registerClient({ redirect_uris: ['https://client.example/callback'], client_name: 'Example MCP Client' });
    expect(response.status).toBe(201);
    const json = response.json as Record<string, unknown>;
    expect(json.client_id).toMatch(/^mcp-/);
    expect(json.registration_access_token).toBeTruthy();
    expect(json.client_secret).toBeUndefined();
    expect(json.token_endpoint_auth_method).toBe('none');
    expect(json.registration_client_uri).toContain('/oauth/register/');
  });

  it('rejects invalid dynamic registrations', () => {
    const { server } = makeServer();
    expect(server.registerClient({ redirect_uris: [] }).status).toBe(400);
    expect(server.registerClient({ redirect_uris: ['http://evil.example/cb'] }).json).toMatchObject({ error: 'invalid_redirect_uri' });
    expect(server.registerClient({ redirect_uris: ['https://client.example/cb'], grant_types: ['password'] }).json).toMatchObject({ error: 'invalid_client_metadata' });
    expect(server.registerClient({ redirect_uris: ['https://client.example/cb'], token_endpoint_auth_method: 'client_secret_jwt' }).status).toBe(400);
  });

  it('accepts loopback redirect URIs for local MCP clients', () => {
    const { server } = makeServer();
    const response = server.registerClient({ redirect_uris: ['http://127.0.0.1:45678/callback'] });
    expect(response.status).toBe(201);
  });

  it('issues confidential clients a client secret', () => {
    const { server } = makeServer();
    const response = server.registerClient({
      redirect_uris: ['https://client.example/callback'],
      token_endpoint_auth_method: 'client_secret_post',
    });
    const json = response.json as Record<string, string>;
    expect(json.client_secret).toBeTruthy();
    expect(json.client_secret!.length).toBeGreaterThanOrEqual(32);
  });

  it('relays the authorization request to Google with PKCE and an opaque pending id', async () => {
    const { server, created } = makeServer();
    const { clientId } = registerClient(server);
    const authorize = await server.authorize(
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: 'https://client.example/callback',
        response_type: 'code',
        state: CLIENT_STATE,
        code_challenge: CODE_CHALLENGE,
        code_challenge_method: 'S256',
      }),
    );
    expect(authorize.status).toBe(302);
    expect(authorize.redirectUrl).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect(created).toHaveLength(1);
    // The Google-facing state must be our opaque pending id, not the client's state.
    expect(created[0].state).not.toBe(CLIENT_STATE);
  });

  it('never redirects to an unregistered redirect_uri (shows an error page instead)', async () => {
    const { server } = makeServer();
    const { clientId } = registerClient(server);
    const result = await server.authorize(
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: 'https://evil.example/callback',
        response_type: 'code',
        state: CLIENT_STATE,
        code_challenge: CODE_CHALLENGE,
        code_challenge_method: 'S256',
      }),
    );
    expect(result.status).toBe(400);
    expect(result.html).toContain('Invalid redirect URI');
  });

  it('rejects authorization without PKCE or with the wrong scope', async () => {
    const { server } = makeServer();
    const { clientId } = registerClient(server);
    const noPkce = await server.authorize(
      new URLSearchParams({ client_id: clientId, redirect_uri: 'https://client.example/callback', response_type: 'code', state: CLIENT_STATE }),
    );
    const redirect = new URL(noPkce.redirectUrl!);
    expect(redirect.searchParams.get('error')).toBe('invalid_request');

    const badScope = await server.authorize(
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: 'https://client.example/callback',
        response_type: 'code',
        state: CLIENT_STATE,
        code_challenge: CODE_CHALLENGE,
        code_challenge_method: 'S256',
        scope: 'admin',
      }),
    );
    expect(new URL(badScope.redirectUrl!).searchParams.get('error')).toBe('invalid_scope');
  });

  it('completes the full authorization-code flow with PKCE and binds the account alias', async () => {
    const { server, exchanged } = makeServer();
    const { clientId } = registerClient(server);
    const { code, redirectUrl } = await driveToCode(server, clientId);
    expect(redirectUrl).toContain(`state=${CLIENT_STATE}`);
    expect(redirectUrl).toContain('iss=http%3A%2F%2F127.0.0.1%3A8080');
    // v0.7.0: the Google token-store alias is derived from the unique
    // client_id (never the shared client_name), so distinct clients can never
    // clobber each other's stored Google tokens.
    expect(exchanged).toHaveBeenCalledWith(expect.stringMatching(/^oauth-[0-9a-f]{32}$/), 'google-code-1');

    const token = server.token(
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://client.example/callback',
        code_verifier: CODE_VERIFIER,
        client_id: clientId,
      },
      { clientId, clientSecret: undefined },
    );
    expect(token.status).toBe(200);
    const json = token.json as Record<string, unknown>;
    expect(json.token_type).toBe('Bearer');
    expect(json.expires_in).toBe(3600);
    expect(json.refresh_token).toBeTruthy();

    const resolved = server.authenticate(String(json.access_token));
    expect(resolved).toMatchObject({ accountAlias: expect.stringMatching(/^oauth-[0-9a-f]{32}$/), clientId });
  });

  it('rejects a wrong PKCE verifier', async () => {
    const { server } = makeServer();
    const { clientId } = registerClient(server);
    const { code } = await driveToCode(server, clientId);
    const token = server.token(
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://client.example/callback',
        code_verifier: 'w'.repeat(48),
        client_id: clientId,
      },
      { clientId, clientSecret: undefined },
    );
    expect(token.status).toBe(400);
    expect((token.json as Record<string, string>).error).toBe('invalid_grant');
  });

  it('revokes issued tokens when an authorization code is replayed', async () => {
    const { server } = makeServer();
    const { clientId } = registerClient(server);
    const { code } = await driveToCode(server, clientId);
    const first = server.token(
      { grant_type: 'authorization_code', code, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER, client_id: clientId },
      { clientId, clientSecret: undefined },
    );
    expect(first.status).toBe(200);
    const accessToken = (first.json as Record<string, string>).access_token;

    const replay = server.token(
      { grant_type: 'authorization_code', code, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER, client_id: clientId },
      { clientId, clientSecret: undefined },
    );
    expect(replay.status).toBe(400);
    expect((replay.json as Record<string, string>).error).toBe('invalid_grant');
    // The previously issued access token was revoked as part of the replay response.
    expect(server.authenticate(accessToken)).toBeUndefined();
  });

  it('refreshes access tokens, rotates the refresh token, and revocation kills them (RFC 7009 / OAuth 2.1)', async () => {
    const { server } = makeServer();
    const { clientId } = registerClient(server);
    const { code } = await driveToCode(server, clientId);
    const first = server.token(
      { grant_type: 'authorization_code', code, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER, client_id: clientId },
      { clientId, clientSecret: undefined },
    ) as { json: Record<string, string> };
    const initialRefreshToken = first.json.refresh_token as string;

    const refreshed = server.token(
      { grant_type: 'refresh_token', refresh_token: initialRefreshToken, client_id: clientId },
      { clientId, clientSecret: undefined },
    ) as { json: Record<string, string> };
    expect((refreshed as unknown as { status: number }).status).toBe(200);
    const newAccess = refreshed.json.access_token as string;
    // OAuth 2.1: every use issues a NEW refresh token — the presented one dies.
    const rotatedRefreshToken = refreshed.json.refresh_token as string;
    expect(rotatedRefreshToken).not.toBe(initialRefreshToken);
    expect(server.authenticate(newAccess)?.accountAlias).toMatch(/^oauth-[0-9a-f]{32}$/);

    // Replaying the rotated-away token revokes the whole token family.
    const replay = server.token(
      { grant_type: 'refresh_token', refresh_token: initialRefreshToken, client_id: clientId },
      { clientId, clientSecret: undefined },
    ) as { json: Record<string, string> };
    expect((replay.json as Record<string, string>).error).toBe('invalid_grant');
    expect(server.authenticate(newAccess)).toBeUndefined();

    // RFC 7009 revocation of the current (rotated) refresh token kills it.
    const second = server.token(
      { grant_type: 'refresh_token', refresh_token: rotatedRefreshToken, client_id: clientId },
      { clientId, clientSecret: undefined },
    ) as { json: Record<string, string> };
    const currentRefresh = (second.json as Record<string, string>).refresh_token as string;
    const revoked = server.revoke({ token: currentRefresh, client_id: clientId }, { clientId, clientSecret: undefined });
    expect(revoked.status).toBe(200);
    const afterRevoke = server.token(
      { grant_type: 'refresh_token', refresh_token: currentRefresh, client_id: clientId },
      { clientId, clientSecret: undefined },
    );
    expect((afterRevoke.json as Record<string, string>).error).toBe('invalid_grant');
  });

  it('authenticates confidential clients with a hashed secret and rejects bad ones', async () => {
    const { server } = makeServer();
    const response = server.registerClient({
      redirect_uris: ['https://client.example/callback'],
      client_name: 'Confidential Client',
      token_endpoint_auth_method: 'client_secret_post',
    });
    const json = response.json as Record<string, string>;
    const clientId = json.client_id;
    const secret = json.client_secret as string;

    const { code } = await driveToCode(server, clientId);
    const ok = server.token(
      { grant_type: 'authorization_code', code, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER, client_id: clientId, client_secret: secret },
      { clientId, clientSecret: secret },
    );
    expect(ok.status).toBe(200);

    const { code: code2 } = await driveToCode(server, clientId);
    const bad = server.token(
      { grant_type: 'authorization_code', code: code2, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER, client_id: clientId },
      { clientId, clientSecret: 'wrong-secret-wrong-secret-0' },
    );
    expect(bad.status).toBe(401);
    expect((bad.json as Record<string, string>).error).toBe('invalid_client');
  });

  it('supports RFC 7592 client management with the registration access token', async () => {
    const { server } = makeServer();
    const { clientId, registrationToken } = registerClient(server);
    const read = await server.manageClient(clientId, 'GET', registrationToken, undefined);
    expect(read.status).toBe(200);
    expect((read.json as Record<string, unknown>).redirect_uris).toEqual(['https://client.example/callback']);

    const updated = await server.manageClient(clientId, 'PUT', registrationToken, {
      redirect_uris: ['https://client.example/cb2'],
      client_name: 'Renamed Client',
    });
    expect(updated.status).toBe(200);
    expect((updated.json as Record<string, unknown>).redirect_uris).toEqual(['https://client.example/cb2']);

    const wrongToken = await server.manageClient(clientId, 'GET', 'attacker-token-00000000000000', undefined);
    expect(wrongToken.status).toBe(401);

    const deleted = await server.manageClient(clientId, 'DELETE', registrationToken, undefined);
    expect(deleted.status).toBe(204);
    const afterDelete = await server.manageClient(clientId, 'GET', registrationToken, undefined);
    expect(afterDelete.status).toBe(401);
  });

  it('expires access tokens after the TTL', async () => {
    let now = 1_000_000_000_000;
    const { server } = makeServer(() => now);
    const { clientId } = registerClient(server);
    const { code } = await driveToCode(server, clientId);
    const token = server.token(
      { grant_type: 'authorization_code', code, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER, client_id: clientId },
      { clientId, clientSecret: undefined },
    ) as { json: Record<string, string> };
    const accessToken = token.json.access_token;
    expect(server.authenticate(accessToken)).toBeTruthy();
    now += 3_601_000;
    expect(server.authenticate(accessToken)).toBeUndefined();
  });

  it('rejects refresh tokens from another client', async () => {
    const { server } = makeServer();
    const first = registerClient(server);
    const second = registerClient(server, { client_name: 'Second Client' });
    const { code } = await driveToCode(server, first.clientId);
    const token = server.token(
      { grant_type: 'authorization_code', code, redirect_uri: 'https://client.example/callback', code_verifier: CODE_VERIFIER, client_id: first.clientId },
      { clientId: first.clientId, clientSecret: undefined },
    ) as { json: Record<string, string> };
    const cross = server.token(
      { grant_type: 'refresh_token', refresh_token: token.json.refresh_token!, client_id: second.clientId },
      { clientId: second.clientId, clientSecret: undefined },
    );
    expect((cross.json as Record<string, string>).error).toBe('invalid_grant');
  });

  it('parses basic-auth client credentials', () => {
    const header = `Basic ${Buffer.from('client-a:secret-a').toString('base64')}`;
    expect(OAuthAuthorizationServer.parseBasicAuth(header)).toEqual({ clientId: 'client-a', clientSecret: 'secret-a' });
    expect(OAuthAuthorizationServer.parseBasicAuth('Bearer token')).toBeUndefined();
    expect(OAuthAuthorizationServer.parseBasicAuth(undefined)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Prompts and discovery expansion
// ---------------------------------------------------------------------------
describe('v0.5.0 — new prompts', () => {
  async function connectServer() {
    const config = loadConfig({ READ_ONLY: 'false' });
    const shared = createSharedPlatform({ config, logger: createLogger({ level: 'silent' }) });
    const server = buildMcpServer(shared);
    const { InMemoryTransport } = await import('@modelcontextprotocol/server');
    const { Client } = await import('@modelcontextprotocol/client');
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'prompt-client', version: '1.0.0' }, {});
    await client.connect(clientTransport);
    return { client, server };
  }

  it('exposes the log-based alerting and cross-service audit digest prompts', async () => {
    const { client, server } = await connectServer();
    const prompts = await client.listPrompts();
    const names = prompts.prompts.map((p) => p.name);
    expect(names).toContain('log-alerting-review');
    expect(names).toContain('cross-service-audit-digest');
    expect(names.length).toBeGreaterThanOrEqual(8);

    const rendered = await client.getPrompt({ name: 'log-alerting-review', arguments: { project: 'p1', hours: '6' } });
    const text = (rendered.messages[0].content as { text: string }).text;
    expect(text).toContain('google_cloud_logging_list_entries');
    expect(text).toContain('google_cloud_logging_create_metric');
    expect(text).toContain('google_cloud_monitoring_create_alert_policy');

    const digest = await client.getPrompt({ name: 'cross-service-audit-digest', arguments: { project: 'p1' } });
    const digestText = (digest.messages[0].content as { text: string }).text;
    expect(digestText).toContain('google_admin_list_audit_activities');
    expect(digestText).toContain('google_cloud_logging_list_entries');
    expect(digestText).toContain('google_cloud_get_project_iam_policy');
    await client.close();
    await server.close();
  });
});

describe('v0.5.0 — Discovery manifest expansion pack', () => {
  it('carries the approved entries across the expanded manifest', async () => {
    const manifestPath = join(process.cwd(), 'config/discovery-approved.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { entries: Array<{ toolName: string; requiredScopes: string[]; pathTemplate: string; riskLevel: string }> };
    expect(manifest.entries.length).toBeGreaterThanOrEqual(80);
    const toolNames = manifest.entries.map((e) => e.toolName);
    expect(toolNames).toContain('google_discovery_calendar_list_calendars');
    expect(toolNames).toContain('google_discovery_tasks_list_tasklists');
    expect(toolNames).toContain('google_discovery_gmail_list_labels');
    expect(toolNames).toContain('google_discovery_drive_list_files');
    expect(toolNames).toContain('google_discovery_sheets_get_spreadsheet');
    expect(toolNames).toContain('google_discovery_bigquery_list_datasets');
    expect(toolNames).toContain('google_discovery_storage_list_buckets');
    expect(toolNames).toContain('google_discovery_compute_list_instances');
    expect(toolNames).toContain('google_discovery_generativelanguage_list_models');
    expect(toolNames).toContain('google_discovery_civicinfo_find_divisions');
    expect(manifest.entries.every((e) => ['read', 'write', 'destructive', 'external_send'].includes(e.riskLevel))).toBe(true);
    // Entries whose API exposes a read-only scope stay `read`; entries whose only
    // accepted scope is write-capable are classified `write` and carry that scope.
    expect(manifest.entries.filter((e) => e.riskLevel === 'read').length).toBeGreaterThanOrEqual(60);
    expect(manifest.entries.filter((e) => e.riskLevel === 'write').every((e) => e.requiredScopes.length > 0)).toBe(true);
    const scoped = manifest.entries.filter((e) => e.requiredScopes.length > 0);
    expect(scoped.length).toBeGreaterThanOrEqual(60);
    for (const name of ['google_discovery_gmail_list_threads', 'google_discovery_drive_list_comments', 'google_discovery_pubsub_list_topics', 'google_discovery_run_list_services']) {
      expect(toolNames).toContain(name);
    }
  });

  it('executes an OAuth-scoped expansion entry with auth headers', async () => {
    const manifestPath = join(process.cwd(), 'config/discovery-approved.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { entries: ApprovedDiscoveryEntry[] };
    const entry = manifest.entries.find((e) => e.toolName === 'google_discovery_calendar_list_calendars')!;
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items: [{ id: 'cal-1' }] }),
      headers: { get: () => 'application/json' },
    });
    const tool = buildApprovedDiscoveryTool(entry, fetchFn as unknown as typeof fetch);
    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerDynamicTool(tool);
    const result = await new ExecutionEngine({
      registry,
      logger: createLogger({ level: 'silent' }),
      getAuthClient: async () => authClient as never,
    }).execute({ toolName: tool.name, rawArgs: {} });
    expect(fetchFn).toHaveBeenCalledOnce();
    const call = fetchFn.mock.calls[0] as [URL, RequestInit];
    expect(call[0].toString()).toBe('https://www.googleapis.com/calendar/v3/users/me/calendarList');
    expect((call[1].headers as Record<string, string>).authorization).toBe('Bearer test-token');
    expect(result.data).toMatchObject({ items: [{ id: 'cal-1' }] });
  });

  it('substitutes path parameters safely on expansion entries', async () => {
    const manifestPath = join(process.cwd(), 'config/discovery-approved.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { entries: ApprovedDiscoveryEntry[] };
    const entry = manifest.entries.find((e) => e.toolName === 'google_discovery_sheets_get_spreadsheet')!;
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ properties: { title: 'Sheet' } }),
      headers: { get: () => 'application/json' },
    });
    const tool = buildApprovedDiscoveryTool(entry, fetchFn as unknown as typeof fetch);
    const registry = new ToolRegistry({ policy: { readOnly: true, requireConfirmation: true } });
    registry.registerDynamicTool(tool);
    await new ExecutionEngine({
      registry,
      logger: createLogger({ level: 'silent' }),
      getAuthClient: async () => authClient as never,
    }).execute({ toolName: tool.name, rawArgs: { pathParams: { spreadsheetId: 'abc123' } } });
    const call = fetchFn.mock.calls[0] as [URL, RequestInit];
    expect(call[0].toString()).toBe('https://sheets.googleapis.com/v4/spreadsheets/abc123');
  });
});

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
describe('v0.5.0 — OAuth authorization-server configuration', () => {
  it('defaults the authorization server off with a 1-hour token TTL', () => {
    const config = loadConfig({});
    expect(config.MCP_HTTP_OAUTH_SERVER_ENABLED).toBe(false);
    expect(config.MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS).toBe(3600);
    expect(config.MCP_HTTP_OAUTH_GOOGLE_PRESET).toBe('everything-ro');
    const enabled = loadConfig({ MCP_HTTP_OAUTH_SERVER_ENABLED: 'true', MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS: '7200' });
    expect(enabled.MCP_HTTP_OAUTH_SERVER_ENABLED).toBe(true);
    expect(enabled.MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS).toBe(7200);
  });
});
