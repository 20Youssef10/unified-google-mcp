import type { IntegrationModule } from '../types.js';
/**
 * v0.5.0 Cloud Trace module.
 *
 * Span *queries* are served by the Cloud Trace API v1 read surface
 * (traces.list / traces.get) — Cloud Trace API v2 exposes only span-write
 * endpoints (traces.batchWrite), which this module exposes for span
 * ingestion; the v1 read surface is deprecated but remains the only
 * query-capable REST API for trace data.
 */
export declare const cloudTraceModule: IntegrationModule;
