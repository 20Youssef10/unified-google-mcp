import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const BQ_READ = 'https://www.googleapis.com/auth/bigquery.readonly';
const BQ_WRITE = 'https://www.googleapis.com/auth/bigquery';
const GCS_WRITE = 'https://www.googleapis.com/auth/devstorage.read_write';
const GCS_READ = 'https://www.googleapis.com/auth/devstorage.read_only';
const LOGGING_ADMIN = 'https://www.googleapis.com/auth/logging.write';
const MON_READ = 'https://www.googleapis.com/auth/monitoring.read';
const MON_WRITE = 'https://www.googleapis.com/auth/monitoring.write';
const COMPUTE = 'https://www.googleapis.com/auth/compute';
const RUN_ADMIN = 'https://www.googleapis.com/auth/run.admin';
const BQ_JOBS = 'https://www.googleapis.com/auth/bigquery.jobs.create';
/**
 * v0.4.0 GCP management expansion: dataset/bucket/table lifecycle, BigQuery
 * job control, log sinks, monitoring time-series and alert policies, IAM
 * policy read/set, compute instance start/stop, Cloud Run scaling, Cloud
 * Scheduler/Task triggering, Cloud Build, GKE node pools and DNS changes.
 */
export const cloudOpsModule = {
    id: 'cloud:ops',
    category: 'cloud',
    displayName: 'Google Cloud Management (BigQuery, Storage, Logging, Monitoring, IAM, Compute, Run, Build, DNS)',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM],
    tools: [
        // --- BigQuery -------------------------------------------------------------
        {
            name: 'google_bigquery_create_dataset',
            service: 'bigquery',
            title: 'Create BigQuery Dataset',
            description: 'Create a dataset in a location (EU/US/regional).',
            inputSchema: z.object({
                project: z.string().min(1),
                datasetId: z.string().min(1).max(1024),
                location: z.string().default('US').describe('Dataset location, e.g. US, EU, europe-west1.'),
                description: z.string().optional(),
            }),
            requiredScopes: [BQ_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_WRITE]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                const res = await bq.datasets.insert({
                    projectId: input.project,
                    requestBody: {
                        datasetReference: { datasetId: input.datasetId, projectId: input.project },
                        location: input.location,
                        description: input.description,
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_bigquery_delete_dataset',
            service: 'bigquery',
            title: 'Delete BigQuery Dataset',
            description: 'Delete a dataset, optionally including all its tables. [destructive]',
            inputSchema: z.object({
                project: z.string().min(1),
                datasetId: z.string().min(1),
                deleteContents: z.boolean().default(true).describe('Also delete tables/views inside the dataset.'),
            }),
            requiredScopes: [BQ_WRITE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_WRITE]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                await bq.datasets.delete({ projectId: input.project, datasetId: input.datasetId, deleteContents: input.deleteContents }, { signal: ctx.abortSignal });
                return { deleted: true, datasetId: input.datasetId };
            },
        },
        {
            name: 'google_bigquery_create_table',
            service: 'bigquery',
            title: 'Create BigQuery Table',
            description: 'Create a table with a column schema (name/type/mode) or an empty table to load into.',
            inputSchema: z.object({
                project: z.string().min(1),
                datasetId: z.string().min(1),
                tableId: z.string().min(1),
                columns: z
                    .array(z.object({
                    name: z.string().min(1),
                    type: z.string().min(1).describe('BigQuery type: STRING, INT64, NUMERIC, TIMESTAMP, BOOL, JSON, GEOGRAPHY...'),
                    mode: z.enum(['NULLABLE', 'REQUIRED', 'REPEATED']).default('NULLABLE'),
                    description: z.string().optional(),
                }))
                    .min(1)
                    .max(300),
                description: z.string().optional(),
            }),
            requiredScopes: [BQ_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_WRITE]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                const res = await bq.tables.insert({
                    projectId: input.project,
                    datasetId: input.datasetId,
                    requestBody: {
                        tableReference: { projectId: input.project, datasetId: input.datasetId, tableId: input.tableId },
                        schema: { fields: input.columns },
                        description: input.description,
                    },
                }, { signal: ctx.abortSignal });
                return { tableId: res.data.id };
            },
        },
        {
            name: 'google_bigquery_delete_table',
            service: 'bigquery',
            title: 'Delete BigQuery Table',
            description: 'Delete a table or view. [destructive]',
            inputSchema: z.object({ project: z.string().min(1), datasetId: z.string().min(1), tableId: z.string().min(1) }),
            requiredScopes: [BQ_WRITE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_WRITE]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                await bq.tables.delete({ projectId: input.project, datasetId: input.datasetId, tableId: input.tableId }, { signal: ctx.abortSignal });
                return { deleted: true, tableId: input.tableId };
            },
        },
        {
            name: 'google_bigquery_cancel_job',
            service: 'bigquery',
            title: 'Cancel BigQuery Job',
            description: 'Request cancellation of a running job (queries, loads, exports).',
            inputSchema: z.object({
                project: z.string().min(1),
                jobId: z.string().min(1),
                location: z.string().optional().describe('Job location; recommended for non-US/EU regions.'),
            }),
            requiredScopes: [BQ_JOBS],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_JOBS]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                const res = await bq.jobs.cancel({ projectId: input.project, jobId: input.jobId, location: input.location }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_bigquery_get_job',
            service: 'bigquery',
            title: 'Get BigQuery Job',
            description: 'Check the state/statistics of a job (running, done, error details, bytes processed).',
            inputSchema: z.object({
                project: z.string().min(1),
                jobId: z.string().min(1),
                location: z.string().optional(),
            }),
            requiredScopes: [BQ_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([BQ_READ]);
                const bq = google.bigquery({ version: 'v2', auth: auth });
                const res = await bq.jobs.get({ projectId: input.project, jobId: input.jobId, location: input.location }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Cloud Storage -------------------------------------------------------------
        {
            name: 'google_cloud_storage_create_bucket',
            service: 'cloud_storage',
            title: 'Create Storage Bucket',
            description: 'Create a bucket with location/class; storage class defaults to STANDARD.',
            inputSchema: z.object({
                project: z.string().min(1),
                bucket: z.string().min(3).max(222).regex(/^[a-z0-9][a-z0-9._-]*[a-z0-9]$/),
                location: z.string().default('US').describe('Multi-region (US, EU, ASIA) or region (e.g. europe-west1) or dual-region name.'),
                storageClass: z.enum(['STANDARD', 'NEARLINE', 'COLDLINE', 'ARCHIVE', 'MULTI_REGIONAL', 'REGIONAL']).default('STANDARD'),
            }),
            requiredScopes: [GCS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_WRITE]);
                const storage = google.storage({ version: 'v1', auth: auth });
                const res = await storage.buckets.insert({
                    project: input.project,
                    requestBody: {
                        name: input.bucket,
                        location: input.location,
                        storageClass: input.storageClass,
                    },
                }, { signal: ctx.abortSignal });
                return { bucket: res.data.name, location: res.data.location, storageClass: res.data.storageClass };
            },
        },
        {
            name: 'google_cloud_storage_delete_bucket',
            service: 'cloud_storage',
            title: 'Delete Storage Bucket',
            description: 'Delete an empty bucket. Fails if it still contains objects. [destructive]',
            inputSchema: z.object({ bucket: z.string().min(1) }),
            requiredScopes: [GCS_WRITE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_WRITE]);
                const storage = google.storage({ version: 'v1', auth: auth });
                await storage.buckets.delete({ bucket: input.bucket }, { signal: ctx.abortSignal });
                return { deleted: true, bucket: input.bucket };
            },
        },
        {
            name: 'google_cloud_storage_copy_object',
            service: 'cloud_storage',
            title: 'Copy GCS Object',
            description: 'Copy an object (optionally across buckets) to a new name.',
            inputSchema: z.object({
                sourceBucket: z.string().min(1),
                sourceObject: z.string().min(1),
                destinationBucket: z.string().min(1),
                destinationObject: z.string().min(1),
            }),
            requiredScopes: [GCS_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_WRITE]);
                const storage = google.storage({ version: 'v1', auth: auth });
                const res = await storage.objects.copy({
                    destinationBucket: input.destinationBucket,
                    destinationObject: input.destinationObject,
                    sourceBucket: input.sourceBucket,
                    sourceObject: input.sourceObject,
                }, { signal: ctx.abortSignal });
                return { copied: true, destination: res.data.name ?? `${input.destinationBucket}/${input.destinationObject}` };
            },
        },
        {
            name: 'google_cloud_storage_get_bucket_iam_policy',
            service: 'cloud_storage',
            title: 'Get Bucket IAM Policy',
            description: 'Read the IAM policy of a bucket (bindings incl. public-access flags).',
            inputSchema: z.object({ bucket: z.string().min(1) }),
            requiredScopes: [GCS_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GCS_READ]);
                const storage = google.storage({ version: 'v1', auth: auth });
                const res = await storage.buckets.getIamPolicy({ bucket: input.bucket }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Cloud Logging ---------------------------------------------------------------
        {
            name: 'google_cloud_logging_list_sinks',
            service: 'cloud_logging',
            title: 'List Log Sinks',
            description: 'List log sinks (filters, destinations like BigQuery/PubSub/Storage).',
            inputSchema: z.object({ project: z.string().min(1) }),
            requiredScopes: ['https://www.googleapis.com/auth/logging.read'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/logging.read']);
                const logging = google.logging({ version: 'v2', auth: auth });
                const res = await logging.projects.sinks.list({ parent: `projects/${input.project}` }, { signal: ctx.abortSignal });
                return { sinks: res.data.sinks ?? [] };
            },
        },
        {
            name: 'google_cloud_logging_create_sink',
            service: 'cloud_logging',
            title: 'Create Log Sink',
            description: 'Create a log sink routing entries matching a filter to a destination.',
            inputSchema: z.object({
                project: z.string().min(1),
                sinkName: z.string().min(1).max(100),
                destination: z
                    .string()
                    .min(1)
                    .describe('Destination resource, e.g. storage.googleapis.com/BUCKET, bigquery.googleapis.com/projects/p/datasets/d, pubsub.googleapis.com/projects/p/topics/t.'),
                filter: z.string().default('').describe('Advanced logs query; empty matches everything.'),
                description: z.string().optional(),
            }),
            requiredScopes: [LOGGING_ADMIN],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([LOGGING_ADMIN]);
                const logging = google.logging({ version: 'v2', auth: auth });
                const res = await logging.projects.sinks.create({
                    parent: `projects/${input.project}`,
                    requestBody: {
                        name: input.sinkName,
                        destination: input.destination,
                        filter: input.filter,
                        description: input.description,
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_logging_delete_sink',
            service: 'cloud_logging',
            title: 'Delete Log Sink',
            description: 'Delete a log sink (routed logs stop flowing). [destructive]',
            inputSchema: z.object({ project: z.string().min(1), sinkName: z.string().min(1) }),
            requiredScopes: [LOGGING_ADMIN],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([LOGGING_ADMIN]);
                const logging = google.logging({ version: 'v2', auth: auth });
                await logging.projects.sinks.delete({ sinkName: `${input.project}/${input.sinkName}` }, { signal: ctx.abortSignal });
                return { deleted: true, sinkName: input.sinkName };
            },
        },
        {
            name: 'google_cloud_logging_create_metric',
            service: 'cloud_logging',
            title: 'Create Log-Based Metric',
            description: 'Create a logs-based metric (counter or distribution) from a filter.',
            inputSchema: z.object({
                project: z.string().min(1),
                metricName: z.string().min(1).max(100).regex(/^[A-Za-z][A-Za-z0-9_]*$/),
                filter: z.string().min(1).describe('Advanced logs query that the metric counts.'),
                description: z.string().optional(),
            }),
            requiredScopes: [MON_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([MON_WRITE]);
                const logging = google.logging({ version: 'v2', auth: auth });
                const res = await logging.projects.metrics.create({
                    parent: `projects/${input.project}`,
                    requestBody: {
                        name: input.metricName,
                        description: input.description,
                        filter: input.filter,
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Cloud Monitoring ---------------------------------------------------------------
        {
            name: 'google_cloud_monitoring_list_timeseries',
            service: 'cloud_monitoring',
            title: 'List Monitoring Time Series',
            description: 'Query recent time series points for a metric filter within a time window.',
            inputSchema: z.object({
                project: z.string().min(1),
                filter: z
                    .string()
                    .min(1)
                    .default('metric.type="compute.googleapis.com/instance/cpu/utilization"')
                    .describe('Monitoring filter, e.g. metric.type="serviceruntime.googleapis.com/api/request_count".'),
                minutes: z.number().int().min(1).max(1440).default(60).describe('Look-back window in minutes.'),
                alignmentPeriod: z.string().default('60s').describe('Alignment period, e.g. 60s, 300s.'),
            }),
            requiredScopes: [MON_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([MON_READ]);
                const monitoring = google.monitoring({ version: 'v3', auth: auth });
                const endMs = Date.now();
                const startMs = endMs - input.minutes * 60_000;
                const res = await monitoring.projects.timeSeries.list({
                    name: `projects/${input.project}`,
                    filter: input.filter,
                    'interval.startTime': new Date(startMs).toISOString(),
                    'interval.endTime': new Date(endMs).toISOString(),
                    'aggregation.alignmentPeriod': input.alignmentPeriod,
                    'aggregation.crossSeriesReducer': 'REDUCE_NONE',
                    'aggregation.perSeriesAligner': 'ALIGN_MEAN',
                }, { signal: ctx.abortSignal });
                return { timeSeries: (res.data.timeSeries ?? []).slice(0, 25), nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_cloud_monitoring_create_alert_policy',
            service: 'cloud_monitoring',
            title: 'Create Alert Policy',
            description: 'Create an alerting policy for a metric filter threshold with a notification channel.',
            inputSchema: z.object({
                project: z.string().min(1),
                displayName: z.string().min(1).max(120),
                metricFilter: z.string().min(1),
                comparison: z.enum(['COMPARISON_GT', 'COMPARISON_LT']).default('COMPARISON_GT'),
                thresholdValue: z.number(),
                duration: z.string().default('60s').describe('For how long the condition must hold before firing.'),
                notificationChannelIds: z.array(z.string().min(1)).max(10).default([]),
            }),
            requiredScopes: [MON_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([MON_WRITE]);
                const monitoring = google.monitoring({ version: 'v3', auth: auth });
                const res = await monitoring.projects.alertPolicies.create({
                    name: `projects/${input.project}`,
                    requestBody: {
                        displayName: input.displayName,
                        combiner: 'OR',
                        conditions: [
                            {
                                displayName: `${input.displayName} threshold`,
                                conditionThreshold: {
                                    filter: input.metricFilter,
                                    comparison: input.comparison,
                                    thresholdValue: input.thresholdValue,
                                    duration: input.duration,
                                    aggregations: [{ alignmentPeriod: '60s', perSeriesAligner: 'ALIGN_MEAN' }],
                                },
                            },
                        ],
                        notificationChannels: input.notificationChannelIds.map((id) => `projects/${input.project}/notificationChannels/${id}`),
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_monitoring_delete_alert_policy',
            service: 'cloud_monitoring',
            title: 'Delete Alert Policy',
            description: 'Delete an alerting policy by id. [destructive]',
            inputSchema: z.object({ alertPolicyId: z.string().regex(/^projects\/[a-z0-9-]+\/alertPolicies\/[a-zA-Z0-9_-]+$/, 'Full policy resource name: projects/<project>/alertPolicies/<id>.') }),
            requiredScopes: [MON_WRITE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([MON_WRITE]);
                const monitoring = google.monitoring({ version: 'v3', auth: auth });
                await monitoring.projects.alertPolicies.delete({ name: input.alertPolicyId }, { signal: ctx.abortSignal });
                return { deleted: true, policy: input.alertPolicyId };
            },
        },
        // --- IAM --------------------------------------------------------------------
        {
            name: 'google_cloud_get_project_iam_policy',
            service: 'cloud_platform',
            title: 'Get Project IAM Policy',
            description: 'Read the IAM bindings of a Cloud project.',
            inputSchema: z.object({ project: z.string().min(1) }),
            requiredScopes: [CLOUD_PLATFORM_RO, 'https://www.googleapis.com/auth/cloudresourcemanager.read-only'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const crm = google.cloudresourcemanager({ version: 'v3', auth: auth });
                const res = await crm.projects.getIamPolicy({ resource: `projects/${input.project}`, requestBody: { options: { requestedPolicyVersion: 3 } } }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_set_project_iam_policy',
            service: 'cloud_platform',
            title: 'Set Project IAM Policy',
            description: 'Replace the IAM bindings of a Cloud project. Extremely sensitive — pass the full binding set you want in effect. [destructive]',
            inputSchema: z.object({
                project: z.string().min(1),
                bindings: z
                    .array(z.object({
                    role: z.string().min(1).describe('Role, e.g. roles/viewer or roles/bigquery.dataViewer.'),
                    members: z.array(z.string().min(1)).min(1).describe('Principals: user:x@y.com, serviceAccount:sa@p.iam.gserviceaccount.com, group:g@googlegroups.com, allUsers.'),
                    condition: z.object({ title: z.string(), expression: z.string() }).optional(),
                }))
                    .min(1)
                    .max(300),
                etag: z.string().min(1).describe('Concurrency etag from google_cloud_get_project_iam_policy.'),
            }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                const crm = google.cloudresourcemanager({ version: 'v3', auth: auth });
                const res = await crm.projects.setIamPolicy({
                    resource: `projects/${input.project}`,
                    requestBody: { policy: { version: 3, bindings: input.bindings, etag: input.etag } },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Compute Engine ---------------------------------------------------------------
        {
            name: 'google_cloud_compute_stop_instance',
            service: 'compute',
            title: 'Stop Compute Instance',
            description: 'Stop a running VM instance (ACPI shutdown). [destructive]',
            inputSchema: z.object({
                project: z.string().min(1),
                zone: z.string().min(1),
                instance: z.string().min(1),
            }),
            requiredScopes: [COMPUTE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([COMPUTE]);
                const compute = google.compute({ version: 'v1', auth: auth });
                const res = await compute.instances.stop({ project: input.project, zone: input.zone, instance: input.instance }, { signal: ctx.abortSignal });
                return { operation: res.data.name, status: res.data.status };
            },
        },
        {
            name: 'google_cloud_compute_start_instance',
            service: 'compute',
            title: 'Start Compute Instance',
            description: 'Start a stopped VM instance.',
            inputSchema: z.object({
                project: z.string().min(1),
                zone: z.string().min(1),
                instance: z.string().min(1),
            }),
            requiredScopes: [COMPUTE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([COMPUTE]);
                const compute = google.compute({ version: 'v1', auth: auth });
                const res = await compute.instances.start({ project: input.project, zone: input.zone, instance: input.instance }, { signal: ctx.abortSignal });
                return { operation: res.data.name, status: res.data.status };
            },
        },
        // --- Cloud Run ---------------------------------------------------------------------
        {
            name: 'google_cloud_run_scale_service',
            service: 'cloud_run',
            title: 'Scale Cloud Run Service',
            description: 'Patch a Cloud Run service revision template with concurrency and instance limits.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                service: z.string().min(1),
                containerConcurrency: z.number().int().min(0).max(1000).optional().describe('Requests per instance; 0 = off.'),
                minInstances: z.number().int().min(0).max(100).optional(),
                maxInstances: z.number().int().min(1).max(1000).optional(),
            }),
            requiredScopes: [RUN_ADMIN],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([RUN_ADMIN]);
                const run = google.run({ version: 'v2', auth: auth });
                const mask = [];
                if (input.containerConcurrency !== undefined)
                    mask.push('template.spec.containerConcurrency');
                const template = {};
                const spec = {};
                if (input.containerConcurrency !== undefined)
                    spec.containerConcurrency = input.containerConcurrency;
                if (input.minInstances !== undefined || input.maxInstances !== undefined) {
                    spec.autoscaling = {
                        minInstanceCount: input.minInstances ?? 0,
                        maxInstanceCount: input.maxInstances ?? 100,
                    };
                    mask.push('template.spec.autoscaling');
                }
                template.spec = spec;
                const res = await run.projects.locations.services.patch({
                    name: `projects/${input.project}/locations/${input.region}/services/${input.service}`,
                    updateMask: mask.join(','),
                    requestBody: { template },
                }, { signal: ctx.abortSignal });
                return { service: res.data.name, updatedMask: mask.join(',') };
            },
        },
        // --- Cloud Scheduler / Tasks / Build ----------------------------------------------------
        {
            name: 'google_cloud_scheduler_run_job',
            service: 'cloud_scheduler',
            title: 'Trigger Cloud Scheduler Job',
            description: 'Run a Cloud Scheduler job immediately, outside its cron schedule.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                jobId: z.string().min(1),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/cloud-platform'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-platform']);
                const scheduler = google.cloudscheduler({ version: 'v1', auth: auth });
                const res = await scheduler.projects.locations.jobs.run({ name: `projects/${input.project}/locations/${input.region}/jobs/${input.jobId}` }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_tasks_create_task',
            service: 'cloud_tasks',
            title: 'Enqueue Cloud Task',
            description: 'Create a task in a Cloud Tasks queue (HTTP target with optional JSON body, schedule, or idempotency key).',
            inputSchema: z.object({
                queue: z.string().regex(/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/queues\/[A-Za-z0-9_-]+$/),
                url: z.string().url().refine((u) => u.startsWith('https://') || u.startsWith('http://localhost') || u.startsWith('http://127.0.0.1'), 'Task HTTP targets must use https (or loopback for dev).'),
                httpMethod: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('POST'),
                bodyJson: z.record(z.string(), z.unknown()).optional().describe('JSON body payload for POST/PUT/PATCH.'),
                scheduleDelaySeconds: z.number().int().min(0).max(3600 * 24 * 30).optional(),
                idempotencyKey: z.string().optional(),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/cloud-tasks'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-tasks']);
                const tasks = google.cloudtasks({ version: 'v2', auth: auth });
                const task = {
                    httpRequest: {
                        url: input.url,
                        httpMethod: input.httpMethod,
                        ...(input.bodyJson !== undefined
                            ? { body: Buffer.from(JSON.stringify(input.bodyJson)).toString('base64'), headers: { 'Content-Type': 'application/json' } }
                            : {}),
                        ...(input.idempotencyKey ? { headers: { 'X-Idempotency-Key': input.idempotencyKey } } : {}),
                    },
                };
                if (input.scheduleDelaySeconds) {
                    task.scheduleTime = new Date(Date.now() + input.scheduleDelaySeconds * 1000).toISOString();
                }
                const res = await tasks.projects.locations.queues.tasks.create({ parent: input.queue, requestBody: { task } }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_build_trigger_build',
            service: 'cloud_build',
            title: 'Trigger Cloud Build',
            description: 'Submit a Cloud Build from GCS source archive (tar.gz) with a build spec and image tags.',
            inputSchema: z.object({
                project: z.string().min(1),
                sourceBucket: z.string().min(1),
                sourceObject: z.string().min(1).describe('Path to source archive (tar.gz) in the bucket.'),
                images: z.array(z.string().min(1)).min(1).max(20).describe('Image tags to push, e.g. gcr.io/project/app:latest.'),
                steps: z
                    .array(z.object({ name: z.string().min(1), args: z.array(z.string()).default([]) }))
                    .min(1)
                    .max(50)
                    .optional()
                    .describe('Build steps; omit to build images with Dockerfile from source root.'),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/cloud-build'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-build']);
                const cb = google.cloudbuild({ version: 'v1', auth: auth });
                const res = await cb.projects.builds.create({
                    projectId: input.project,
                    requestBody: {
                        source: {
                            storageSource: {
                                bucket: input.sourceBucket,
                                object: input.sourceObject,
                            },
                        },
                        ...(input.steps ? { steps: input.steps } : {}),
                        images: input.images,
                        options: { logging: 'CLOUD_LOGGING_ONLY' },
                    },
                }, { signal: ctx.abortSignal });
                const metadata = res.data.metadata ?? {};
                return { operation: res.data.name, buildId: metadata.build?.id, status: metadata.build?.status, logUrl: metadata.build?.logUrl };
            },
        },
        // --- GKE node pools -----------------------------------------------------------------
        {
            name: 'google_cloud_gke_list_node_pools',
            service: 'gke',
            title: 'List GKE Node Pools',
            description: 'List node pools of a GKE cluster with instance types, sizes and autoscaling.',
            inputSchema: z.object({
                project: z.string().min(1),
                location: z.string().min(1).describe('Cluster location/region, e.g. us-central1 or us-central1-a.'),
                cluster: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const container = google.container({ version: 'v1', auth: auth });
                const res = await container.projects.locations.clusters.nodePools.list({ parent: `projects/${input.project}/locations/${input.location}/clusters/${input.cluster}` }, { signal: ctx.abortSignal });
                return { nodePools: res.data.nodePools ?? [] };
            },
        },
        {
            name: 'google_cloud_gke_resize_node_pool',
            service: 'gke',
            title: 'Resize GKE Node Pool',
            description: 'Change the node count of a node pool. [destructive] (nodes beyond the new count are drained and removed).',
            inputSchema: z.object({
                project: z.string().min(1),
                location: z.string().min(1),
                cluster: z.string().min(1),
                nodePool: z.string().min(1),
                nodeCount: z.number().int().min(0).max(1000),
            }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
                const container = google.container({ version: 'v1', auth: auth });
                const res = await container.projects.locations.clusters.nodePools.setSize({
                    name: `projects/${input.project}/locations/${input.location}/clusters/${input.cluster}/nodePools/${input.nodePool}`,
                    requestBody: { nodeCount: input.nodeCount },
                }, { signal: ctx.abortSignal });
                return { operation: res.data.name };
            },
        },
        // --- Cloud DNS -----------------------------------------------------------------------
        {
            name: 'google_cloud_dns_create_change',
            service: 'cloud_dns',
            title: 'Apply DNS Record Change',
            description: 'Add and/or delete DNS records (A, AAAA, CNAME, TXT, MX, SRV...) in a managed zone atomically.',
            inputSchema: z.object({
                project: z.string().min(1),
                managedZone: z.string().min(1).describe('Managed zone name or id.'),
                additions: z
                    .array(z.object({
                    name: z.string().min(1).describe('Fully-qualified record name, e.g. api.example.com.'),
                    type: z.string().min(1),
                    ttl: z.number().int().min(0).max(2_147_483_647),
                    rrdatas: z.array(z.string().min(1)).min(1),
                }))
                    .default([]),
                deletions: z
                    .array(z.object({
                    name: z.string().min(1),
                    type: z.string().min(1),
                    ttl: z.number().int().min(0),
                    rrdatas: z.array(z.string().min(1)).min(1),
                }))
                    .default([]),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/ndev.clouddns.readwrite'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                if (input.additions.length === 0 && input.deletions.length === 0) {
                    return { changed: 0, note: 'Empty change: no additions or deletions.' };
                }
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/ndev.clouddns.readwrite']);
                const dns = google.dns({ version: 'v1', auth: auth });
                const res = await dns.changes.create({
                    project: input.project,
                    managedZone: input.managedZone,
                    requestBody: { additions: input.additions, deletions: input.deletions },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_dns_list_records',
            service: 'cloud_dns',
            title: 'List DNS Records',
            description: 'List resource record sets in a managed zone.',
            inputSchema: z.object({
                project: z.string().min(1),
                managedZone: z.string().min(1),
                maxResults: z.number().int().min(1).max(500).default(100),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const dns = google.dns({ version: 'v1', auth: auth });
                const res = await dns.resourceRecordSets.list({ project: input.project, managedZone: input.managedZone, maxResults: input.maxResults }, { signal: ctx.abortSignal });
                return { rrsets: res.data?.rrsets ?? [] };
            },
        },
    ],
};
//# sourceMappingURL=gcp-ops.js.map