import { google } from 'googleapis';
import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
const GCS_READ = 'https://www.googleapis.com/auth/devstorage.read_only';
const GCS_WRITE = 'https://www.googleapis.com/auth/devstorage.read_write';
const BQ_READ = 'https://www.googleapis.com/auth/bigquery.readonly';
const BQ_INSERT = 'https://www.googleapis.com/auth/bigquery.insertdata';
const LOGGING_READ = 'https://www.googleapis.com/auth/logging.read';
const MAX_INLINE_BYTES = 4 * 1024 * 1024; // 4 MB inline cap for object downloads
export const cloudStorageModule = {
    id: 'cloud:storage',
    category: 'cloud',
    displayName: 'Google Cloud Storage',
    mode: 'hybrid',
    requiredScopes: [GCS_READ],
    tools: [
        {
            name: 'google_cloud_storage_list_buckets',
            service: 'cloud_storage',
            title: 'List Cloud Storage Buckets',
            description: 'List Cloud Storage buckets inside a Google Cloud project.',
            inputSchema: z.object({
                project: z.string().min(1),
                maxResults: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [GCS_READ],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_READ]);
                const storage = google.storage({ version: 'v1', auth: auth });
                const res = await storage.buckets.list({ project: input.project, maxResults: input.maxResults, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { items: res.data.items ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_cloud_storage_list_objects',
            service: 'cloud_storage',
            title: 'List Cloud Storage Objects',
            description: 'List objects in a Google Cloud Storage bucket.',
            inputSchema: z.object({
                bucket: z.string().min(1),
                prefix: z.string().optional(),
                maxResults: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [GCS_READ],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_READ]);
                const storage = google.storage({ version: 'v1', auth: auth });
                const res = await storage.objects.list({ bucket: input.bucket, prefix: input.prefix, maxResults: input.maxResults, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { items: res.data.items ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_cloud_storage_get_object_metadata',
            service: 'cloud_storage',
            title: 'Get Object Metadata',
            description: 'Fetch metadata (size, contentType, storageClass, customMetadata, updated) of a GCS object.',
            inputSchema: z.object({
                bucket: z.string().min(1),
                object: z.string().min(1).describe('Object name (may contain / path separators)'),
            }),
            requiredScopes: [GCS_READ],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_READ]);
                const storage = google.storage({ version: 'v1', auth: auth });
                const res = await storage.objects.get({ bucket: input.bucket, object: input.object }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_storage_download_object',
            service: 'cloud_storage',
            title: 'Download GCS Object',
            description: 'Download a GCS object as UTF-8 text (max ~4 MB). Binary objects report metadata only.',
            inputSchema: z.object({
                bucket: z.string().min(1),
                object: z.string().min(1),
            }),
            requiredScopes: [GCS_READ],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_READ]);
                const storage = google.storage({ version: 'v1', auth: auth });
                const meta = await storage.objects.get({ bucket: input.bucket, object: input.object }, { signal: ctx.abortSignal });
                const size = Number(meta.data.size ?? 0);
                if (size > MAX_INLINE_BYTES) {
                    throw new McpPlatformError('INVALID_ARGUMENT', `Object too large to inline (${size} bytes > 4 MB).`);
                }
                const res = await storage.objects.get({ bucket: input.bucket, object: input.object, alt: 'media' }, { signal: ctx.abortSignal, responseType: 'arraybuffer' });
                const buf = Buffer.isBuffer(res.data) ? res.data : Buffer.from(String(res.data), 'utf8');
                const contentType = String(meta.data.contentType ?? '');
                const isText = contentType.startsWith('text/') ||
                    contentType === 'application/json' ||
                    contentType === 'application/xml' ||
                    contentType === 'application/javascript' ||
                    contentType === 'text/plain' || contentType === '';
                if (!isText) {
                    return {
                        bucket: input.bucket,
                        object: input.object,
                        size: buf.length,
                        contentType,
                        note: 'Binary content not inlined.',
                    };
                }
                return { bucket: input.bucket, object: input.object, size: buf.length, contentType, content: buf.toString('utf8') };
            },
        },
        {
            name: 'google_cloud_storage_upload_object',
            service: 'cloud_storage',
            title: 'Upload GCS Object',
            description: 'Upload UTF-8 text content to a Google Cloud Storage object (max ~4 MB).',
            inputSchema: z.object({
                bucket: z.string().min(1),
                object: z.string().min(1),
                content: z.string().min(1).max(4 * 1024 * 1024),
                contentType: z.string().default('text/plain'),
            }),
            requiredScopes: [GCS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_WRITE]);
                const storage = google.storage({ version: 'v1', auth: auth });
                const res = await storage.objects.insert({
                    bucket: input.bucket,
                    name: input.object,
                    uploadType: 'media',
                    media: { mimeType: input.contentType, body: input.content },
                }, { signal: ctx.abortSignal });
                return { name: res.data.name, size: res.data.size, contentType: res.data.contentType, generation: res.data.generation };
            },
        },
        {
            name: 'google_cloud_storage_delete_object',
            service: 'cloud_storage',
            title: 'Delete GCS Object',
            description: 'Permanently delete a Cloud Storage object. Destructive; requires explicit confirmation.',
            inputSchema: z.object({
                bucket: z.string().min(1),
                object: z.string().min(1),
            }),
            requiredScopes: [GCS_WRITE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_WRITE]);
                const storage = google.storage({ version: 'v1', auth: auth });
                await storage.objects.delete({ bucket: input.bucket, object: input.object }, { signal: ctx.abortSignal });
                return { deleted: true, bucket: input.bucket, object: input.object };
            },
        },
    ],
};
export const bigqueryModule = {
    id: 'cloud:bigquery',
    category: 'cloud',
    displayName: 'Google BigQuery',
    mode: 'hybrid',
    requiredScopes: [BQ_READ],
    tools: [
        {
            name: 'google_bigquery_list_datasets',
            service: 'bigquery',
            title: 'List BigQuery Datasets',
            description: 'List BigQuery datasets in a Google Cloud project.',
            inputSchema: z.object({
                projectId: z.string().min(1),
                maxResults: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [BQ_READ],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_READ]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                const res = await bq.datasets.list({ projectId: input.projectId, maxResults: input.maxResults, pageToken: input.pageToken }, { signal: ctx.abortSignal });
                return { datasets: res.data.datasets ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_bigquery_list_tables',
            service: 'bigquery',
            title: 'List BigQuery Tables',
            description: 'List tables and views inside a BigQuery dataset.',
            inputSchema: z.object({
                projectId: z.string().min(1),
                datasetId: z.string().min(1),
                maxResults: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [BQ_READ],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_READ]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                const res = await bq.tables.list({ projectId: input.projectId, datasetId: input.datasetId, maxResults: input.maxResults }, { signal: ctx.abortSignal });
                return { tables: res.data.tables ?? [] };
            },
        },
        {
            name: 'google_bigquery_get_table',
            service: 'bigquery',
            title: 'Get BigQuery Table Schema',
            description: 'Fetch a BigQuery table’s schema, row count, size and creation time.',
            inputSchema: z.object({
                projectId: z.string().min(1),
                datasetId: z.string().min(1),
                tableId: z.string().min(1),
            }),
            requiredScopes: [BQ_READ],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_READ]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                const res = await bq.tables.get({ projectId: input.projectId, datasetId: input.datasetId, tableId: input.tableId }, { signal: ctx.abortSignal });
                return {
                    tableReference: res.data.tableReference,
                    numRows: res.data.numRows,
                    numBytes: res.data.numBytes,
                    schema: res.data.schema,
                    description: res.data.description,
                    creationTime: res.data.creationTime,
                    timePartitioning: res.data.timePartitioning,
                };
            },
        },
        {
            name: 'google_bigquery_query',
            service: 'bigquery',
            title: 'Run BigQuery SQL Query',
            description: 'Execute a read-only Standard SQL query in BigQuery (supports dryRun cost estimation).',
            inputSchema: z.object({
                projectId: z.string().min(1),
                query: z.string().min(1),
                dryRun: z.boolean().default(false),
                maximumBytesBilled: z.string().regex(/^\d+$/).default('1073741824'),
                maxResults: z.number().int().min(1).max(500).default(50),
            }),
            requiredScopes: [BQ_READ],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_READ]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                const res = await bq.jobs.query({
                    projectId: input.projectId,
                    requestBody: {
                        query: input.query,
                        useLegacySql: false,
                        dryRun: input.dryRun,
                        maximumBytesBilled: input.maximumBytesBilled,
                        maxResults: input.maxResults,
                    },
                }, { signal: ctx.abortSignal });
                return {
                    totalBytesProcessed: res.data.totalBytesProcessed,
                    jobComplete: res.data.jobComplete,
                    rows: res.data.rows ?? [],
                    schema: res.data.schema,
                };
            },
        },
        {
            name: 'google_bigquery_insert_rows',
            service: 'bigquery',
            title: 'Insert BigQuery Rows',
            description: 'Insert JSON rows into a BigQuery table using the streaming insertdata API (append-only).',
            inputSchema: z.object({
                projectId: z.string().min(1),
                datasetId: z.string().min(1),
                tableId: z.string().min(1),
                rows: z.array(z.record(z.string(), z.unknown())).min(1).max(500),
            }),
            requiredScopes: [BQ_INSERT],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_INSERT]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                await bq.tabledata.insertAll({
                    projectId: input.projectId,
                    datasetId: input.datasetId,
                    tableId: input.tableId,
                    requestBody: {
                        rows: input.rows.map((r) => ({ json: r })),
                    },
                }, { signal: ctx.abortSignal });
                return { inserted: input.rows.length };
            },
        },
    ],
};
export const cloudLoggingModule = {
    id: 'cloud:logging',
    category: 'cloud',
    displayName: 'Google Cloud Logging',
    mode: 'direct_rest',
    requiredScopes: [LOGGING_READ],
    tools: [
        {
            name: 'google_cloud_logging_list_entries',
            service: 'cloud_logging',
            title: 'List Cloud Log Entries',
            description: 'Query Cloud Logging entries across specified resource names.',
            inputSchema: z.object({
                resourceNames: z.array(z.string().min(1)).min(1),
                filter: z.string().optional(),
                pageSize: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [LOGGING_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([LOGGING_READ]);
                const logging = google.logging({ version: 'v2', auth: auth });
                const res = await logging.entries.list({
                    requestBody: {
                        resourceNames: input.resourceNames,
                        filter: input.filter,
                        pageSize: input.pageSize,
                        pageToken: input.pageToken,
                        orderBy: 'timestamp desc',
                    },
                }, { signal: ctx.abortSignal });
                return { entries: res.data.entries ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
//# sourceMappingURL=gcp.js.map