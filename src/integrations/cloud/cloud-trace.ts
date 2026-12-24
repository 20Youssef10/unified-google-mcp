import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { IntegrationModule } from '../types.js';
import { cachedGoogleClient } from '../google-clients.js';

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';

/**
 * v0.5.0 Cloud Trace module.
 *
 * Span *queries* are served by the Cloud Trace API v1 read surface
 * (traces.list / traces.get) — Cloud Trace API v2 exposes only span-write
 * endpoints (traces.batchWrite), which this module exposes for span
 * ingestion; the v1 read surface is deprecated but remains the only
 * query-capable REST API for trace data.
 */
export const cloudTraceModule: IntegrationModule = {
  id: 'cloud:trace',
  category: 'cloud',
  displayName: 'Google Cloud Trace (span queries, trace detail, span ingestion)',
  mode: 'hybrid',
  requiredScopes: [CLOUD_PLATFORM_RO],
  tools: [
    {
      name: 'google_cloud_trace_list_traces',
      service: 'cloud_trace',
      title: 'List Cloud Traces',
      description:
        'Query recent traces with filters (service/operation/span duration/annotations) and a time window, via the Cloud Trace v1 read API (deprecated but the only span-query REST surface). Returns trace ids, spans counts, start times and latencies. The `view` enum follows v1 (MINIMAL/ROOTSPAN/COMPLETE).',
      inputSchema: z.object({
        project: z.string().min(1),
        startTime: z.string().optional().describe('RFC3339 lower bound for start times, e.g. 2026-12-20T00:00:00Z.'),
        endTime: z.string().optional().describe('RFC3339 upper bound for start times (defaults to now).'),
        filter: z
          .string()
          .max(2000)
          .optional()
          .describe('Trace filter, e.g. "service:frontend span:200ms" or "+span:0.5s" or "annotation:http.status_code=500".'),
        pageSize: z.number().int().min(1).max(1000).default(25),
        pageToken: z.string().optional(),
        // H-07: v1 view enum is MINIMAL | ROOTSPAN | COMPLETE.
        view: z.enum(['MINIMAL', 'ROOTSPAN', 'COMPLETE']).optional().describe('Amount of detail returned per trace (MINIMAL default).'),
      }),
      requiredScopes: [CLOUD_PLATFORM_RO],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
        const cloudtrace = cachedGoogleClient('cloudtrace_v1', 'v1', auth);
        const res = await cloudtrace.projects.traces.list(
          {
            projectId: input.project,
            ...(input.startTime ? { startTime: input.startTime } : {}),
            ...(input.endTime ? { endTime: input.endTime } : {}),
            ...(input.filter ? { filter: input.filter } : {}),
            ...(input.view ? { view: input.view } : {}),
            pageSize: input.pageSize,
            pageToken: input.pageToken,
          },
          { signal: ctx.abortSignal },
        );
        return {
          traces: res.data.traces ?? [],
          nextPageToken: (res.data as { nextPageToken?: string }).nextPageToken ?? undefined,
          note: 'Span queries use the deprecated-but-functional Cloud Trace API v1 read surface (v2 has no read endpoints).',
        };
      },
    },
    {
      name: 'google_cloud_trace_get_trace',
      service: 'cloud_trace',
      title: 'Get Cloud Trace Detail',
      description:
        'Fetch one trace with its full span tree (names, timings, annotations), via the Cloud Trace v1 read API.',
      inputSchema: z.object({
        project: z.string().min(1),
        traceId: z.string().min(1).describe('32-hex-char trace id (from google_cloud_trace_list_traces).'),
      }),
      requiredScopes: [CLOUD_PLATFORM_RO],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
        const cloudtrace = cachedGoogleClient('cloudtrace_v1', 'v1', auth);
        const res = await cloudtrace.projects.traces.get(
          { projectId: input.project, traceId: input.traceId },
          { signal: ctx.abortSignal },
        );
        return res.data;
      },
    },
    {
      name: 'google_cloud_trace_write_spans',
      service: 'cloud_trace',
      title: 'Write Trace Spans (v2 batchWrite)',
      description:
        'Ingest custom spans (up to 100 per call — the schema maximum) into Cloud Trace via the v2 API — name, span id, parent span id, start/end timestamps (RFC3339 with nanoseconds) and attributes. When a span omits traceId, one trace id is generated for the whole batch so the spans land in a single trace.',
      inputSchema: z.object({
        project: z.string().min(1),
        spans: z
          .array(
            z.object({
              name: z.string().min(1).describe('Span name, e.g. /orders/checkout. When traceId is omitted, one trace id is generated for the batch.'),
              spanId: z.string().regex(/^[0-9a-f]{16}$/).optional().describe('16-hex-char span id; generated when omitted.'),
              parentSpanId: z.string().regex(/^[0-9a-f]{16}$/).optional(),
              traceId: z.string().regex(/^[0-9a-f]{32}$/).optional().describe('Shared 32-hex-char trace id for grouping spans into one trace.'),
              startTime: z.string().min(10).describe('RFC3339 timestamp with nanoseconds, e.g. 2026-12-20T12:34:56.789123456Z.'),
              endTime: z.string().min(10).optional(),
              displayName: z.string().min(1).optional().describe('Human-readable span label (defaults to name).'),
              attributes: z.record(z.string(), z.string()).optional(),
            }),
          )
          .min(1)
          .max(100),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const cloudtrace = cachedGoogleClient('cloudtrace_v2', 'v2', auth);
        // M-12: crypto-grade identifiers (the codebase uses node:crypto elsewhere).
        const randomHex = (length: number): string => randomBytes(length / 2).toString('hex');
        // M-12: one generated trace id per batch, so spans without an explicit
        // traceId form ONE trace instead of N single-span traces.
        const batchTraceId = randomHex(32);
        const spans = input.spans as Array<{
          name: string;
          spanId?: string;
          parentSpanId?: string;
          traceId?: string;
          startTime: string;
          endTime?: string;
          displayName?: string;
          attributes?: Record<string, string>;
        }>;
        await cloudtrace.projects.traces.batchWrite(
          {
            name: `projects/${input.project}`,
            requestBody: {
              spans: spans.map((span) => ({
                name: `projects/${input.project}/traces/${span.traceId ?? batchTraceId}/spans/${span.spanId ?? randomHex(16)}`,
                ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
                displayName: { value: span.displayName ?? span.name },
                startTime: span.startTime,
                ...(span.endTime ? { endTime: span.endTime } : {}),
                ...(span.attributes
                  ? { attributes: { attributeMap: Object.fromEntries(Object.entries(span.attributes).map(([k, v]) => [k, { stringValue: { value: v } }])) } }
                  : {}),
              })),
            },
          },
          { signal: ctx.abortSignal },
        );
        return { written: spans.length, project: input.project };
      },
    },
  ],
};
