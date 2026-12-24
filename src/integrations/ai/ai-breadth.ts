import { z } from 'zod';
import { bearerHeaders, queryUrl, resourcePath, restCall } from '../rest-helpers.js';
import type { IntegrationModule } from '../types.js';

/**
 * P1 #9 — AI breadth.
 *
 * Adds the missing high-value AI surfaces: Gemini Batch API, File Search
 * stores, media upload, Vertex RAG corpora, Vector Search indexes and Agent
 * Engine reasoning engines/sessions. Every shape was verified against live
 * Discovery documents fetched 2026-12-21 (generativelanguage v1beta,
 * aiplatform v1).
 *
 * Two families authenticate differently, so each tool declares the credential
 * it actually uses:
 *   - Gemini API tools use GOOGLE_API_KEY (x-goog-api-key) — no OAuth scope.
 *   - Vertex AI tools use cloud-platform OAuth via getAuthClient.
 * Gemini Batch and File Search mutations are billable/long-running -> write.
 * Context caching (cachedContents) is NOT in the published v1beta Discovery
 * document as of 2026-12-21 and is therefore not exposed here (see plan §5).
 *
 * Veo video generation is reached through the existing
 * `google_vertex_generate_content` tool with a Veo publisher model path; no
 * separate Discovery method exists, so it is documented rather than duplicated.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const VERTEX = 'https://aiplatform.googleapis.com/v1';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';


/** Typed platform error for missing key (kept local to avoid an extra import cycle). */
import { McpPlatformError } from '../../engine/errors.js';
function geminiKey(ctx: { apiKey?: string }): string {
  if (!ctx.apiKey) throw new McpPlatformError('AUTH_REQUIRED', 'GOOGLE_API_KEY is required for Gemini API tools.');
  return ctx.apiKey;
}

export const aiBreadthModule: IntegrationModule = {
  id: 'ai:breadth',
  category: 'ai',
  displayName: 'AI Breadth (Gemini Batch, File Search, Vertex RAG/Vector Search/Agent Engine)',
  mode: 'direct_rest',
  requiredScopes: [CLOUD_PLATFORM],
  tools: [
    // --- Gemini Batch API -----------------------------------------------------
    {
      name: 'google_gemini_batch_generate',
      service: 'gemini',
      title: 'Gemini Batch Generate',
      description: 'Submit a batch generateContent job (generativelanguage.models.batchGenerateContent). Billable, long-running.',
      inputSchema: z.object({
        model: z.string().default('models/gemini-2.5-flash'),
        requests: z.array(z.object({ contents: z.array(z.record(z.string(), z.unknown())) })).min(1).max(1000),
      }),
      requiredScopes: [],
      riskLevel: 'write',
      billable: true,
      readOnlyHint: true,
      tier: 'extended',
      async handler(input, ctx) {
        const key = geminiKey(ctx);
        const body = { requests: input.requests };
        return await restCall(
          `${GEMINI}/${resourcePath(input.model, 'model')}:batchGenerateContent`,
          { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) },
          ctx,
          'google_gemini_batch_generate',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gemini_list_batches',
      service: 'gemini',
      title: 'List Gemini Batches',
      description: 'List Gemini batch jobs (generativelanguage.batches.list).',
      inputSchema: z.object({ name: z.string().min(1).describe('Parent resource, e.g. models/gemini-2.5-flash.'), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const key = geminiKey(ctx);
        const url = queryUrl(GEMINI, `/${resourcePath(input.name, 'name')}/batches`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: { 'x-goog-api-key': key } }, ctx, 'google_gemini_list_batches', fetchFn);
      },
    },
    {
      name: 'google_gemini_get_batch',
      service: 'gemini',
      title: 'Get Gemini Batch',
      description: 'Fetch one Gemini batch job (generativelanguage.batches.get).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const key = geminiKey(ctx);
        return await restCall(
          `${GEMINI}/${resourcePath(input.name, 'name')}`,
          { method: 'GET', headers: { 'x-goog-api-key': key } },
          ctx,
          'google_gemini_get_batch',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gemini_cancel_batch',
      service: 'gemini',
      title: 'Cancel Gemini Batch',
      description: 'Cancel a Gemini batch job (generativelanguage.batches.cancel).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const key = geminiKey(ctx);
        return await restCall(
          `${GEMINI}/${resourcePath(input.name, 'name')}:cancel`,
          { method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: '{}' },
          ctx,
          'google_gemini_cancel_batch',
          fetchFn,
        );
      },
    },
    // --- Gemini File Search ---------------------------------------------------
    {
      name: 'google_gemini_create_file_search_store',
      service: 'gemini',
      title: 'Create File Search Store',
      description: 'Create a Gemini File Search store (generativelanguage.fileSearchStores.create).',
      inputSchema: z.object({ displayName: z.string().min(1).max(100) }),
      requiredScopes: [],
      riskLevel: 'write',
      billable: true,
      tier: 'extended',
      async handler(input, ctx) {
        const key = geminiKey(ctx);
        return await restCall(
          `${GEMINI}/fileSearchStores`,
          { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ displayName: input.displayName }) },
          ctx,
          'google_gemini_create_file_search_store',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gemini_list_file_search_stores',
      service: 'gemini',
      title: 'List File Search Stores',
      description: 'List Gemini File Search stores (generativelanguage.fileSearchStores.list).',
      inputSchema: z.object({ pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const key = geminiKey(ctx);
        const url = queryUrl(GEMINI, '/fileSearchStores', { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: { 'x-goog-api-key': key } }, ctx, 'google_gemini_list_file_search_stores', fetchFn);
      },
    },
    {
      name: 'google_gemini_get_file_search_store',
      service: 'gemini',
      title: 'Get File Search Store',
      description: 'Fetch one Gemini File Search store (generativelanguage.fileSearchStores.get).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const key = geminiKey(ctx);
        return await restCall(`${GEMINI}/${resourcePath(input.name, 'name')}`, { method: 'GET', headers: { 'x-goog-api-key': key } }, ctx, 'google_gemini_get_file_search_store', fetchFn);
      },
    },
    // --- Gemini media upload --------------------------------------------------
    {
      name: 'google_gemini_upload_file',
      service: 'gemini',
      title: 'Upload Gemini File',
      description: 'Upload a file via Gemini resumable media upload (generativelanguage.media.upload). Returns an upload URI for the file bytes.',
      inputSchema: z.object({
        displayName: z.string().min(1),
        mimeType: z.string().min(1).describe('MIME type of the file to upload.'),
        sizeBytes: z.number().int().min(1).describe('Size of the file in bytes.'),
      }),
      requiredScopes: [],
      riskLevel: 'write',
      billable: true,
      tier: 'extended',
      async handler(input, ctx) {
        const key = geminiKey(ctx);
        const url = new URL(`${GEMINI}/files`);
        url.searchParams.set('uploadType', 'resumable');
        const headers = {
          'x-goog-api-key': key,
          'x-goog-upload-protocol': 'raw',
          'x-goog-upload-content-type': input.mimeType,
          'x-goog-upload-content-length': String(input.sizeBytes),
          'content-type': 'application/json; charset=UTF-8',
        };
        return await restCall(url.toString(), { method: 'POST', headers, body: JSON.stringify({ file: { displayName: input.displayName, mimeType: input.mimeType } }) }, ctx, 'google_gemini_upload_file', fetchFn);
      },
    },
    {
      name: 'google_gemini_delete_file',
      service: 'gemini',
      title: 'Delete Gemini File',
      description: 'Delete an uploaded Gemini file (generativelanguage.files.delete).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const key = geminiKey(ctx);
        await restCall(`${GEMINI}/${resourcePath(input.name, 'name')}`, { method: 'DELETE', headers: { 'x-goog-api-key': key } }, ctx, 'google_gemini_delete_file', fetchFn);
        return { deleted: input.name };
      },
    },
    // --- Vertex RAG corpora ---------------------------------------------------
    {
      name: 'google_vertex_create_rag_corpus',
      service: 'vertex_ai',
      title: 'Create Vertex RAG Corpus',
      description: 'Create a Vertex AI RAG corpus (aiplatform.ragCorpora.create).',
      inputSchema: z.object({ project: z.string().min(1), region: z.string().default('us-central1'), displayName: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const parent = `projects/${input.project}/locations/${input.region}`;
        const url = `${VERTEX}/${resourcePath(parent, 'parent')}/ragCorpora`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ displayName: input.displayName }) }, ctx, 'google_vertex_create_rag_corpus', fetchFn);
      },
    },
    {
      name: 'google_vertex_list_rag_corpora',
      service: 'vertex_ai',
      title: 'List Vertex RAG Corpora',
      description: 'List Vertex AI RAG corpora (aiplatform.ragCorpora.list).',
      inputSchema: z.object({ project: z.string().min(1), region: z.string().default('us-central1'), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const parent = `projects/${input.project}/locations/${input.region}`;
        const url = queryUrl(VERTEX, `/${resourcePath(parent, 'parent')}/ragCorpora`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_vertex_list_rag_corpora', fetchFn);
      },
    },
    {
      name: 'google_vertex_delete_rag_corpus',
      service: 'vertex_ai',
      title: 'Delete Vertex RAG Corpus',
      description: 'Permanently delete a Vertex RAG corpus (aiplatform.ragCorpora.delete).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        await restCall(`${VERTEX}/${resourcePath(input.name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_vertex_delete_rag_corpus', fetchFn);
        return { deleted: input.name };
      },
    },
    // --- Vertex Vector Search -------------------------------------------------
    {
      name: 'google_vertex_create_index',
      service: 'vertex_ai',
      title: 'Create Vertex Vector Search Index',
      description: 'Create a Vertex Vector Search index (aiplatform.indexes.create). Long-running.',
      inputSchema: z.object({
        project: z.string().min(1), region: z.string().default('us-central1'),
        displayName: z.string().min(1), dimensions: z.number().int().min(1).max(10000),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const parent = `projects/${input.project}/locations/${input.region}`;
        const body = { displayName: input.displayName, indexUpdateMethod: 'STREAM_UPDATE', vectorSearchConfig: { dimensions: input.dimensions, approximateNeighborsCount: 100 } };
        return await restCall(
          `${VERTEX}/${resourcePath(parent, 'parent')}/indexes`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_vertex_create_index',
          fetchFn,
        );
      },
    },
    {
      name: 'google_vertex_list_indexes',
      service: 'vertex_ai',
      title: 'List Vertex Indexes',
      description: 'List Vertex Vector Search indexes (aiplatform.indexes.list).',
      inputSchema: z.object({ project: z.string().min(1), region: z.string().default('us-central1'), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const parent = `projects/${input.project}/locations/${input.region}`;
        const url = queryUrl(VERTEX, `/${resourcePath(parent, 'parent')}/indexes`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_vertex_list_indexes', fetchFn);
      },
    },
    // --- Vertex Agent Engine (reasoning engines + sessions) -------------------
    {
      name: 'google_vertex_create_reasoning_engine',
      service: 'vertex_ai',
      title: 'Create Vertex Agent Engine',
      description: 'Create a Vertex Agent Engine reasoning engine (aiplatform.reasoningEngines.create).',
      inputSchema: z.object({ project: z.string().min(1), region: z.string().default('us-central1'), displayName: z.string().min(1), spec: z.record(z.string(), z.unknown()).optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const parent = `projects/${input.project}/locations/${input.region}`;
        const body: Record<string, unknown> = { displayName: input.displayName };
        if (input.spec) body.spec = input.spec;
        return await restCall(
          `${VERTEX}/${resourcePath(parent, 'parent')}/reasoningEngines`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_vertex_create_reasoning_engine',
          fetchFn,
        );
      },
    },
    {
      name: 'google_vertex_list_reasoning_engines',
      service: 'vertex_ai',
      title: 'List Vertex Agent Engines',
      description: 'List Vertex Agent Engine reasoning engines (aiplatform.reasoningEngines.list).',
      inputSchema: z.object({ project: z.string().min(1), region: z.string().default('us-central1'), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const parent = `projects/${input.project}/locations/${input.region}`;
        const url = queryUrl(VERTEX, `/${resourcePath(parent, 'parent')}/reasoningEngines`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_vertex_list_reasoning_engines', fetchFn);
      },
    },
    {
      name: 'google_vertex_create_agent_session',
      service: 'vertex_ai',
      title: 'Create Agent Engine Session',
      description: 'Create a session on a Vertex Agent Engine (reasoningEngines.sessions.create).',
      inputSchema: z.object({ reasoningEngine: z.string().min(1).describe('projects/{p}/locations/{l}/reasoningEngines/{id}.'), userId: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(
          `${VERTEX}/${resourcePath(input.reasoningEngine, 'reasoningEngine')}/sessions`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ userId: input.userId }) },
          ctx,
          'google_vertex_create_agent_session',
          fetchFn,
        );
      },
    },
    {
      name: 'google_vertex_list_agent_sessions',
      service: 'vertex_ai',
      title: 'List Agent Engine Sessions',
      description: 'List sessions on a Vertex Agent Engine (reasoningEngines.sessions.list).',
      inputSchema: z.object({ reasoningEngine: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(VERTEX, `/${resourcePath(input.reasoningEngine, 'reasoningEngine')}/sessions`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_vertex_list_agent_sessions', fetchFn);
      },
    },
  ],
};
