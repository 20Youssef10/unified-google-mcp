import { z } from 'zod';
import { bearerHeaders, pathSegment, queryUrl, resourcePath, restCall } from '../rest-helpers.js';
import type { IntegrationModule } from '../types.js';

/**
 * P2 #13 — Cloud ops extras.
 *
 * Adds the operational write/query paths missing from the Cloud modules:
 * Monitoring notification channels, Logging entries.write + metric update,
 * Cloud Scheduler job CRUD, Cloud Tasks queues/tasks, Cloud Build triggers,
 * Artifact Registry versions, BigQuery load jobs + tabledata.list, and GCS
 * object metadata / compose / IAM policy. Shapes verified against live
 * Discovery documents fetched 2026-12-21 (8 APIs).
 *
 * All operations use cloud-platform OAuth; queries on APIs without read-only
 * scopes are `write`. Destructive operations are `destructive`.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const MON = 'https://monitoring.googleapis.com/v3';
const LOG = 'https://logging.googleapis.com/v2';
const SCHED = 'https://cloudscheduler.googleapis.com/v1';
const TASKS = 'https://cloudtasks.googleapis.com/v2';
const BUILD = 'https://cloudbuild.googleapis.com/v1';
const AR = 'https://artifactregistry.googleapis.com/v1';
const BQ = 'https://bigquery.googleapis.com/bigquery/v2';
const GCS = 'https://storage.googleapis.com/storage/v1';

export const cloudOpsExtrasModule: IntegrationModule = {
  id: 'cloud:ops-extras',
  category: 'cloud',
  displayName: 'Cloud Ops Extras (Monitoring, Logging, Scheduler, Tasks, Build, Artifact Registry, BigQuery, GCS)',
  mode: 'direct_rest',
  requiredScopes: [CLOUD_PLATFORM],
  tools: [
    // --- Monitoring notification channels ------------------------------------
    {
      name: 'google_cloud_monitoring_create_notification_channel',
      service: 'cloud_monitoring',
      title: 'Create Notification Channel',
      description: 'Create a Monitoring notification channel (monitoring.notificationChannels.create).',
      inputSchema: z.object({ project: z.string().min(1), type: z.string().min(1), displayName: z.string().min(1), labels: z.record(z.string(), z.string()).default({}) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { type: input.type, displayName: input.displayName, labels: input.labels };
        return await restCall(`${MON}/projects/${pathSegment(input.project, 'project')}/notificationChannels`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_monitoring_create_notification_channel', fetchFn);
      },
    },
    {
      name: 'google_cloud_monitoring_list_notification_channels',
      service: 'cloud_monitoring',
      title: 'List Notification Channels',
      description: 'List Monitoring notification channels (monitoring.notificationChannels.list).',
      inputSchema: z.object({ project: z.string().min(1), filter: z.string().optional(), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(MON, `/projects/${pathSegment(input.project, 'project')}/notificationChannels`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_monitoring_list_notification_channels', fetchFn);
      },
    },
    {
      name: 'google_cloud_monitoring_delete_notification_channel',
      service: 'cloud_monitoring',
      title: 'Delete Notification Channel',
      description: 'Delete a Monitoring notification channel (monitoring.notificationChannels.delete).',
      inputSchema: z.object({ name: z.string().min(1), force: z.boolean().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(MON, `/${resourcePath(input.name, 'name')}`, { force: input.force });
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_monitoring_delete_notification_channel', fetchFn);
        return { deleted: input.name };
      },
    },
    // --- Logging --------------------------------------------------------------
    {
      name: 'google_cloud_logging_write_entries',
      service: 'cloud_logging',
      title: 'Write Log Entries',
      description: 'Ingest structured log entries (logging.entries.write).',
      inputSchema: z.object({
        logName: z.string().min(1).describe('projects/{p}/logs/{log}.'),
        resource: z.object({ type: z.string().min(1), labels: z.record(z.string(), z.string()).default({}) }),
        entries: z.array(z.object({ jsonPayload: z.record(z.string(), z.unknown()).optional(), textPayload: z.string().optional(), severity: z.enum(['DEFAULT', 'DEBUG', 'INFO', 'NOTICE', 'WARNING', 'ERROR', 'CRITICAL']).optional() })).min(1).max(1000),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { logName: input.logName, resource: input.resource, entries: input.entries };
        return await restCall(`${LOG}/entries:write`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_logging_write_entries', fetchFn);
      },
    },
    {
      name: 'google_cloud_logging_update_metric',
      service: 'cloud_logging',
      title: 'Update Log-Based Metric',
      description: 'Update a log-based metric (logging.projects.metrics.update).',
      inputSchema: z.object({ metricName: z.string().min(1), filter: z.string().optional(), description: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body: Record<string, unknown> = {};
        if (input.filter !== undefined) body.filter = input.filter;
        if (input.description !== undefined) body.description = input.description;
        return await restCall(`${LOG}/${resourcePath(input.metricName, 'metricName')}`, { method: 'PUT', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_logging_update_metric', fetchFn);
      },
    },
    // --- Cloud Scheduler ------------------------------------------------------
    {
      name: 'google_cloud_scheduler_create_job',
      service: 'cloud_scheduler',
      title: 'Create Scheduler Job',
      description: 'Create a Cloud Scheduler job (cloudscheduler.jobs.create).',
      inputSchema: z.object({ project: z.string().min(1), region: z.string().default('us-central1'), name: z.string().min(1), schedule: z.string().min(1), timeZone: z.string().default('Etc/UTC'), httpTargetUri: z.string().url().refine((u) => u.startsWith('https://'), 'HTTPS target required.') }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { name: `projects/${input.project}/locations/${input.region}/jobs/${input.name}`, schedule: input.schedule, timeZone: input.timeZone, httpTarget: { uri: input.httpTargetUri, httpMethod: 'POST' } };
        const parent = `projects/${input.project}/locations/${input.region}`;
        return await restCall(`${SCHED}/${resourcePath(parent, 'parent')}/jobs`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_scheduler_create_job', fetchFn);
      },
    },
    {
      name: 'google_cloud_scheduler_delete_job',
      service: 'cloud_scheduler',
      title: 'Delete Scheduler Job',
      description: 'Delete a Cloud Scheduler job (cloudscheduler.jobs.delete).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        await restCall(`${SCHED}/${resourcePath(input.name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_scheduler_delete_job', fetchFn);
        return { deleted: input.name };
      },
    },
    {
      name: 'google_cloud_scheduler_pause_job',
      service: 'cloud_scheduler',
      title: 'Pause Scheduler Job',
      description: 'Pause a Cloud Scheduler job (cloudscheduler.jobs.pause).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${SCHED}/${resourcePath(input.name, 'name')}:pause`, { method: 'POST', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_cloud_scheduler_pause_job', fetchFn);
      },
    },
    {
      name: 'google_cloud_scheduler_resume_job',
      service: 'cloud_scheduler',
      title: 'Resume Scheduler Job',
      description: 'Resume a paused Cloud Scheduler job (cloudscheduler.jobs.resume).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${SCHED}/${resourcePath(input.name, 'name')}:resume`, { method: 'POST', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_cloud_scheduler_resume_job', fetchFn);
      },
    },
    // --- Cloud Tasks ----------------------------------------------------------
    {
      name: 'google_cloud_tasks_create_queue',
      service: 'cloud_tasks',
      title: 'Create Cloud Tasks Queue',
      description: 'Create a Cloud Tasks queue (cloudtasks.queues.create).',
      inputSchema: z.object({ project: z.string().min(1), region: z.string().default('us-central1'), queue: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const parent = `projects/${input.project}/locations/${input.region}`;
        const body = { name: `${parent}/queues/${input.queue}` };
        return await restCall(`${TASKS}/${resourcePath(parent, 'parent')}/queues`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_tasks_create_queue', fetchFn);
      },
    },
    {
      name: 'google_cloud_tasks_delete_queue',
      service: 'cloud_tasks',
      title: 'Delete Cloud Tasks Queue',
      description: 'Delete a Cloud Tasks queue (cloudtasks.queues.delete).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        await restCall(`${TASKS}/${resourcePath(input.name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_tasks_delete_queue', fetchFn);
        return { deleted: input.name };
      },
    },
    {
      name: 'google_cloud_tasks_list_tasks',
      service: 'cloud_tasks',
      title: 'List Queue Tasks',
      description: 'List tasks in a queue (cloudtasks.tasks.list).',
      inputSchema: z.object({ parent: z.string().min(1), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(TASKS, `/${resourcePath(input.parent, 'parent')}/tasks`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_tasks_list_tasks', fetchFn);
      },
    },
    {
      name: 'google_cloud_tasks_delete_task',
      service: 'cloud_tasks',
      title: 'Delete Queue Task',
      description: 'Delete a task from a queue (cloudtasks.tasks.delete).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        await restCall(`${TASKS}/${resourcePath(input.name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_tasks_delete_task', fetchFn);
        return { deleted: input.name };
      },
    },
    {
      name: 'google_cloud_tasks_run_task',
      service: 'cloud_tasks',
      title: 'Run Task Immediately',
      description: 'Force a task to run immediately (cloudtasks.tasks.run).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${TASKS}/${resourcePath(input.name, 'name')}:run`, { method: 'POST', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_cloud_tasks_run_task', fetchFn);
      },
    },
    // --- Cloud Build triggers -------------------------------------------------
    {
      name: 'google_cloud_build_list_triggers',
      service: 'cloud_build',
      title: 'List Build Triggers',
      description: 'List Cloud Build triggers (cloudbuild.triggers.list).',
      inputSchema: z.object({ project: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(BUILD, `/projects/${pathSegment(input.project, 'project')}/triggers`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_build_list_triggers', fetchFn);
      },
    },
    {
      name: 'google_cloud_build_create_trigger',
      service: 'cloud_build',
      title: 'Create Build Trigger',
      description: 'Create a Cloud Build trigger (cloudbuild.triggers.create).',
      inputSchema: z.object({ project: z.string().min(1), description: z.string().optional(), branch: z.string().optional(), repoName: z.string().optional(), filename: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body: Record<string, unknown> = {};
        if (input.description) body.description = input.description;
        if (input.filename) body.filename = input.filename;
        if (input.branch || input.repoName) {
          body.triggerTemplate = {
            ...(input.branch ? { branchName: input.branch } : {}),
            ...(input.repoName ? { repoName: input.repoName } : {}),
          };
        }
        return await restCall(`${BUILD}/projects/${pathSegment(input.project, 'project')}/triggers`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_build_create_trigger', fetchFn);
      },
    },
    {
      name: 'google_cloud_build_delete_trigger',
      service: 'cloud_build',
      title: 'Delete Build Trigger',
      description: 'Delete a Cloud Build trigger (cloudbuild.triggers.delete).',
      inputSchema: z.object({ project: z.string().min(1), triggerId: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = `${BUILD}/projects/${pathSegment(input.project, 'project')}/triggers/${pathSegment(input.triggerId, 'triggerId')}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_build_delete_trigger', fetchFn);
        return { deleted: input.triggerId };
      },
    },
    {
      name: 'google_cloud_build_run_trigger',
      service: 'cloud_build',
      title: 'Run Build Trigger',
      description: 'Run a Cloud Build trigger (cloudbuild.triggers.run).',
      inputSchema: z.object({ project: z.string().min(1), triggerId: z.string().min(1), branchName: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = input.branchName ? { branchName: input.branchName } : {};
        const url = `${BUILD}/projects/${pathSegment(input.project, 'project')}/triggers/${pathSegment(input.triggerId, 'triggerId')}:run`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_build_run_trigger', fetchFn);
      },
    },
    // --- Artifact Registry ----------------------------------------------------
    {
      name: 'google_artifactregistry_list_versions',
      service: 'artifact_registry',
      title: 'List Artifact Versions',
      description: 'List package versions in an Artifact Registry repository (artifactregistry.versions.list).',
      inputSchema: z.object({ parent: z.string().min(1), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(AR, `/${resourcePath(input.parent, 'parent')}/versions`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_artifactregistry_list_versions', fetchFn);
      },
    },
    // --- BigQuery -------------------------------------------------------------
    {
      name: 'google_bigquery_insert_load_job',
      service: 'bigquery',
      title: 'Start BigQuery Load Job',
      description: 'Submit an asynchronous BigQuery load job from Cloud Storage (bigquery.jobs.insert).',
      inputSchema: z.object({
        projectId: z.string().min(1), datasetId: z.string().min(1), tableId: z.string().min(1),
        sourceUri: z.string().min(1).describe('gs:// URI of the source file(s).'),
        sourceFormat: z.enum(['CSV', 'JSON', 'AVRO', 'PARQUET', 'ORC']).default('CSV'),
        writeDisposition: z.enum(['WRITE_TRUNCATE', 'WRITE_APPEND', 'WRITE_EMPTY']).default('WRITE_APPEND'),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      billable: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = {
          configuration: {
            load: {
              sourceUris: [input.sourceUri], sourceFormat: input.sourceFormat, writeDisposition: input.writeDisposition,
              destinationTable: { projectId: input.projectId, datasetId: input.datasetId, tableId: input.tableId },
              ...(input.sourceFormat === 'CSV' ? { autodetect: true, skipLeadingRows: 1 } : {}),
            },
          },
        };
        return await restCall(`${BQ}/projects/${pathSegment(input.projectId, 'projectId')}/jobs`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_bigquery_insert_load_job', fetchFn);
      },
    },
    {
      name: 'google_bigquery_list_table_rows',
      service: 'bigquery',
      title: 'List BigQuery Table Rows',
      description: 'Read rows from a table via tabledata.list (bounded streaming read).',
      inputSchema: z.object({ projectId: z.string().min(1), datasetId: z.string().min(1), tableId: z.string().min(1), maxResults: z.number().int().min(1).max(10000).default(100), startIndex: z.number().int().min(0).optional(), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(BQ, `/projects/${pathSegment(input.projectId, 'projectId')}/datasets/${pathSegment(input.datasetId, 'datasetId')}/tables/${pathSegment(input.tableId, 'tableId')}/data`, {
          maxResults: input.maxResults, startIndex: input.startIndex, pageToken: input.pageToken,
        });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_bigquery_list_table_rows', fetchFn);
      },
    },
    // --- GCS ------------------------------------------------------------------
    {
      name: 'google_cloud_storage_update_object_metadata',
      service: 'cloud_storage',
      title: 'Update GCS Object Metadata',
      description: 'Patch metadata of a GCS object (storage.objects.patch).',
      inputSchema: z.object({ bucket: z.string().min(1), object: z.string().min(1), metadata: z.record(z.string(), z.string()).refine((v) => Object.keys(v).length > 0, 'At least one entry is required.'), contentType: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body: Record<string, unknown> = { metadata: input.metadata };
        if (input.contentType) body.contentType = input.contentType;
        const url = `${GCS}/b/${pathSegment(input.bucket, 'bucket')}/o/${encodeURIComponent(input.object)}`;
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_storage_update_object_metadata', fetchFn);
      },
    },
    {
      name: 'google_cloud_storage_compose_objects',
      service: 'cloud_storage',
      title: 'Compose GCS Objects',
      description: 'Concatenate up to 32 source objects into one (storage.objects.compose).',
      inputSchema: z.object({
        destinationBucket: z.string().min(1), destinationObject: z.string().min(1),
        sourceObjects: z.array(z.object({ name: z.string().min(1), generation: z.number().optional() })).min(1).max(32),
        contentType: z.string().optional(),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { sourceObjects: input.sourceObjects, ...(input.contentType ? { contentType: input.contentType } : {}) };
        const url = `${GCS}/b/${pathSegment(input.destinationBucket, 'destinationBucket')}/o/${encodeURIComponent(input.destinationObject)}/compose`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_storage_compose_objects', fetchFn);
      },
    },
    {
      name: 'google_cloud_storage_get_object_iam_policy',
      service: 'cloud_storage',
      title: 'Get GCS Object IAM Policy',
      description: 'Get the IAM policy of a GCS object (storage.objects.getIamPolicy).',
      inputSchema: z.object({ bucket: z.string().min(1), object: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = `${GCS}/b/${pathSegment(input.bucket, 'bucket')}/o/${encodeURIComponent(input.object)}/iam`;
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_storage_get_object_iam_policy', fetchFn);
      },
    },
  ],
};
