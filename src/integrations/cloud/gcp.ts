import { google } from 'googleapis';
import { z } from 'zod';
import type { IntegrationModule } from '../types.js';

export const cloudStorageModule: IntegrationModule = {
  id: 'cloud:storage',
  category: 'cloud',
  displayName: 'Google Cloud Storage',
  mode: 'hybrid',
  requiredScopes: ['https://www.googleapis.com/auth/devstorage.read_only'],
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
      requiredScopes: ['https://www.googleapis.com/auth/devstorage.read_only'],
      riskLevel: 'read',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/devstorage.read_only']);
        const storage = google.storage({ version: 'v1', auth: auth as any });
        const res = await storage.buckets.list(
          { project: input.project, maxResults: input.maxResults, pageToken: input.pageToken },
          { signal: ctx.abortSignal },
        );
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
      requiredScopes: ['https://www.googleapis.com/auth/devstorage.read_only'],
      riskLevel: 'read',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/devstorage.read_only']);
        const storage = google.storage({ version: 'v1', auth: auth as any });
        const res = await storage.objects.list(
          { bucket: input.bucket, prefix: input.prefix, maxResults: input.maxResults, pageToken: input.pageToken },
          { signal: ctx.abortSignal },
        );
        return { items: res.data.items ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },
  ],
};

export const bigqueryModule: IntegrationModule = {
  id: 'cloud:bigquery',
  category: 'cloud',
  displayName: 'Google BigQuery',
  mode: 'hybrid',
  requiredScopes: ['https://www.googleapis.com/auth/bigquery.readonly'],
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
      requiredScopes: ['https://www.googleapis.com/auth/bigquery.readonly'],
      riskLevel: 'read',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/bigquery.readonly']);
        const bq = google.bigquery({ version: 'v2', auth: auth as any });
        const res = await bq.datasets.list(
          { projectId: input.projectId, maxResults: input.maxResults, pageToken: input.pageToken },
          { signal: ctx.abortSignal },
        );
        return { datasets: res.data.datasets ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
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
      requiredScopes: ['https://www.googleapis.com/auth/bigquery.readonly'],
      riskLevel: 'read',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/bigquery.readonly']);
        const bq = google.bigquery({ version: 'v2', auth: auth as any });
        const res = await bq.jobs.query(
          {
            projectId: input.projectId,
            requestBody: {
              query: input.query,
              useLegacySql: false,
              dryRun: input.dryRun,
              maximumBytesBilled: input.maximumBytesBilled,
              maxResults: input.maxResults,
            },
          },
          { signal: ctx.abortSignal },
        );
        return {
          totalBytesProcessed: res.data.totalBytesProcessed,
          jobComplete: res.data.jobComplete,
          rows: res.data.rows ?? [],
          schema: res.data.schema,
        };
      },
    },
  ],
};

export const cloudLoggingModule: IntegrationModule = {
  id: 'cloud:logging',
  category: 'cloud',
  displayName: 'Google Cloud Logging',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/logging.read'],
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
      requiredScopes: ['https://www.googleapis.com/auth/logging.read'],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/logging.read']);
        const logging = google.logging({ version: 'v2', auth: auth as any });
        const res = await logging.entries.list(
          {
            requestBody: {
              resourceNames: input.resourceNames,
              filter: input.filter,
              pageSize: input.pageSize,
              pageToken: input.pageToken,
              orderBy: 'timestamp desc',
            },
          },
          { signal: ctx.abortSignal },
        );
        return { entries: res.data.entries ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },
  ],
};
