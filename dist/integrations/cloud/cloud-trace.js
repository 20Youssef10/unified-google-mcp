import { google } from 'googleapis';
import { z } from 'zod';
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
export const cloudTraceModule = {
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
            description: 'Query recent traces with filters (service/operation/span duration/annotations) and a time window, via the Cloud Trace v1 read API (deprecated but the only span-query REST surface). Returns trace ids, spans counts, start times and latencies.',
            inputSchema: z.object({
                project: z.string().min(1),
                startTime: z.string().optional().describe('RFC3339 lower bound for start times, e.g. 2026-12-20T00:00:00Z.'),
                endTime: z.string().optional().describe('RFC3339 upper bound for start times (defaults to now).'),
                filter: z
                    .string()
                    .max(2000)
                    .optional()
                    .describe('Trace filter, e.g. "service:frontend span:200ms" or "+span:0.5s" or "annotation:http.status_code=500".'),
                latencyOption: z.enum(['ROOT_AND_ALL', 'ROOT_AND_MIN_LATENCY', 'ROOT_AND_MAX_LATENCY', 'ROOT_ONLY']).optional(),
                minStartTime: z.string().optional().describe('Optional secondary start-time constraint (min).'),
                maxStartTime: z.string().optional().describe('Optional secondary start-time constraint (max).'),
                pageSize: z.number().int().min(1).max(1000).default(25),
                pageToken: z.string().optional(),
                view: z.enum(['MINIMAL', 'COMPLETE', 'ROOTTRACE', 'SPANTRACE', 'LATENCY_TRACE']).optional().describe('Amount of detail returned per trace (MINIMAL default).'),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const cloudtrace = google.cloudtrace({ version: 'v1', auth: auth });
                const res = await cloudtrace.projects.traces.list({
                    projectId: input.project,
                    ...(input.startTime ? { startTime: input.startTime } : {}),
                    ...(input.endTime ? { endTime: input.endTime } : {}),
                    ...(input.filter ? { filter: input.filter } : {}),
                    ...(input.latencyOption ? { latencyOption: input.latencyOption } : {}),
                    ...(input.minStartTime ? { minStartTime: input.minStartTime } : {}),
                    ...(input.maxStartTime ? { maxStartTime: input.maxStartTime } : {}),
                    ...(input.view ? { view: input.view } : {}),
                    pageSize: input.pageSize,
                    pageToken: input.pageToken,
                }, { signal: ctx.abortSignal });
                return {
                    traces: res.data.traces ?? [],
                    nextPageToken: res.data.nextPageToken ?? undefined,
                    note: 'Span queries use the deprecated-but-functional Cloud Trace API v1 read surface (v2 has no read endpoints).',
                };
            },
        },
        {
            name: 'google_cloud_trace_get_trace',
            service: 'cloud_trace',
            title: 'Get Cloud Trace Detail',
            description: 'Fetch one trace with its full span tree (names, timings, annotations), via the Cloud Trace v1 read API.',
            inputSchema: z.object({
                project: z.string().min(1),
                traceId: z.string().min(1).describe('32-hex-char trace id (from google_cloud_trace_list_traces).'),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const cloudtrace = google.cloudtrace({ version: 'v1', auth: auth });
                const res = await cloudtrace.projects.traces.get({ projectId: input.project, traceId: input.traceId }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_trace_write_spans',
            service: 'cloud_trace',
            title: 'Write Trace Spans (v2 batchWrite)',
            description: 'Ingest custom spans (up to 2000 per call) into Cloud Trace via the v2 API — name, span id, parent span id, start/end timestamps (RFC3339 with nanoseconds) and attributes.',
            inputSchema: z.object({
                project: z.string().min(1),
                spans: z
                    .array(z.object({
                    name: z.string().min(1).describe('Span name, e.g. /orders/checkout. Trace id is generated server-side per unique parent.'),
                    spanId: z.string().regex(/^[0-9a-f]{16}$/).optional().describe('16-hex-char span id; generated when omitted.'),
                    parentSpanId: z.string().regex(/^[0-9a-f]{16}$/).optional(),
                    traceId: z.string().regex(/^[0-9a-f]{32}$/).optional().describe('Shared 32-hex-char trace id for grouping spans into one trace.'),
                    startTime: z.string().min(10).describe('RFC3339 timestamp with nanoseconds, e.g. 2026-12-20T12:34:56.789123456Z.'),
                    endTime: z.string().min(10).optional(),
                    displayName: z.string().min(1).optional().describe('Human-readable span label (defaults to name).'),
                    attributes: z.record(z.string(), z.string()).optional(),
                }))
                    .min(1)
                    .max(100),
            }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                const cloudtrace = google.cloudtrace({ version: 'v2', auth: auth });
                const randomHex = (length) => Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join('');
                const spans = input.spans;
                await cloudtrace.projects.traces.batchWrite({
                    name: `projects/${input.project}`,
                    requestBody: {
                        spans: spans.map((span) => ({
                            name: `projects/${input.project}/traces/${span.traceId ?? randomHex(32)}/spans/${span.spanId ?? randomHex(16)}`,
                            ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
                            displayName: { value: span.displayName ?? span.name },
                            startTime: span.startTime,
                            ...(span.endTime ? { endTime: span.endTime } : {}),
                            ...(span.attributes
                                ? { attributes: { attributeMap: Object.fromEntries(Object.entries(span.attributes).map(([k, v]) => [k, { stringValue: { value: v } }])) } }
                                : {}),
                        })),
                    },
                }, { signal: ctx.abortSignal });
                return { written: spans.length, project: input.project };
            },
        },
    ],
};
//# sourceMappingURL=cloud-trace.js.map