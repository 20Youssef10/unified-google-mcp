import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const PUBSUB_RO = 'https://www.googleapis.com/auth/pubsub.readonly';
/**
 * Broader Google Cloud platform module. All tools authenticate via the
 * configured account (OAuth or ADC) with cloud-platform scopes, which is
 * why they live behind the read/write policy gates.
 */
export const cloudPlatformModule = {
    id: 'cloud:platform',
    category: 'cloud',
    displayName: 'Google Cloud Platform (Run, Compute, Pub/Sub, IAM, Secrets, Firestore, SQL)',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_projects_get',
            service: 'cloud_projects',
            title: 'Get Cloud Project',
            description: 'Fetch project number, name, state and labels for a Google Cloud project ID.',
            inputSchema: z.object({
                projectId: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const crm = google.cloudresourcemanager({ version: 'v3', auth: auth });
                const res = await crm.projects.get({ name: `projects/${input.projectId}` }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_pubsub_list_topics',
            service: 'cloud_pubsub',
            title: 'List Pub/Sub Topics',
            description: 'List Pub/Sub topics in a Google Cloud project.',
            inputSchema: z.object({
                project: z.string().min(1).describe('GCP project id'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [PUBSUB_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([PUBSUB_RO]);
                const pubsub = google.pubsub({ version: 'v1', auth: auth });
                const res = await pubsub.projects.topics.list({ project: `projects/${input.project}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { topics: res.data.topics ?? [] };
            },
        },
        {
            name: 'google_cloud_pubsub_list_subscriptions',
            service: 'cloud_pubsub',
            title: 'List Pub/Sub Subscriptions',
            description: 'List Pub/Sub subscriptions in a Google Cloud project.',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [PUBSUB_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([PUBSUB_RO]);
                const pubsub = google.pubsub({ version: 'v1', auth: auth });
                const res = await pubsub.projects.subscriptions.list({ project: `projects/${input.project}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { subscriptions: res.data.subscriptions ?? [] };
            },
        },
        {
            name: 'google_cloud_pubsub_publish',
            service: 'cloud_pubsub',
            title: 'Publish Pub/Sub Message',
            description: 'Publish a JSON message to a Pub/Sub topic. External send operation; requires explicit confirmation.',
            inputSchema: z.object({
                topic: z.string().regex(/^projects\/[a-z0-9-]+\/topics\/[A-Za-z0-9._~%-]+$/).describe('Full topic name, e.g. projects/myproj/topics/mytopic'),
                messageJson: z.string().min(2).describe('JSON-serialised message payload to publish'),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/pubsub'],
            riskLevel: 'external_send',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/pubsub']);
                const pubsub = google.pubsub({ version: 'v1', auth: auth });
                const res = await pubsub.projects.topics.publish({
                    topic: input.topic,
                    requestBody: {
                        messages: [{ data: Buffer.from(input.messageJson, 'utf8').toString('base64') }],
                    },
                }, { signal: ctx.abortSignal });
                return { messageIds: res.data.messageIds ?? [] };
            },
        },
        {
            name: 'google_cloud_run_list_services',
            service: 'cloud_run',
            title: 'List Cloud Run Services',
            description: 'List Cloud Run services (name, URL, traffic, last revision) in a region.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1').describe('Region, e.g. us-central1, europe-west1'),
                pageSize: z.number().int().min(1).max(50).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const run = google.run({ version: 'v2', auth: auth });
                const res = await run.projects.locations.services.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { services: res.data.services ?? [] };
            },
        },
        {
            name: 'google_cloud_run_get_service',
            service: 'cloud_run',
            title: 'Get Cloud Run Service',
            description: 'Fetch a Cloud Run service’s current configuration: container, scaling, traffic and status.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                serviceId: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const run = google.run({ version: 'v2', auth: auth });
                const res = await run.projects.locations.services.get({ name: `projects/${input.project}/locations/${input.region}/services/${input.serviceId}` }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_compute_list_instances',
            service: 'cloud_compute',
            title: 'List Compute Engine Instances',
            description: 'List Compute Engine VM instances in a zone (aggregated across zones when zone is empty).',
            inputSchema: z.object({
                project: z.string().min(1),
                zone: z.string().optional().describe('Zone, e.g. us-central1-a; omit for aggregated listing'),
                maxResults: z.number().int().min(1).max(200).default(50),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const compute = google.compute({ version: 'v1', auth: auth });
                if (input.zone) {
                    const res = await compute.instances.list({ project: input.project, zone: input.zone, maxResults: input.maxResults }, { signal: ctx.abortSignal });
                    return { instances: res.data.items ?? [] };
                }
                const res = await compute.instances.aggregatedList({ project: input.project, maxResults: input.maxResults }, { signal: ctx.abortSignal });
                const items = [];
                for (const scopedList of Object.values(res.data.items ?? {})) {
                    const scoped = scopedList?.instances ?? [];
                    items.push(...scoped);
                }
                return { instances: items.slice(0, input.maxResults) };
            },
        },
        {
            name: 'google_cloud_iam_list_service_accounts',
            service: 'cloud_iam',
            title: 'List Service Accounts',
            description: 'List service accounts in a Google Cloud project (email, display name, disabled state).',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(100).default(50),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const iam = google.iam({ version: 'v1', auth: auth });
                const res = await iam.projects.serviceAccounts.list({ name: `projects/${input.project}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { accounts: res.data.accounts ?? [] };
            },
        },
        {
            name: 'google_cloud_secretmanager_list_secrets',
            service: 'cloud_secretmanager',
            title: 'List Secret Manager Secrets',
            description: 'List secret names in a Google Cloud project (metadata only, never payloads).',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(100).default(50),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const sm = google.secretmanager({ version: 'v1', auth: auth });
                const res = await sm.projects.secrets.list({ parent: `projects/${input.project}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { secrets: res.data.secrets ?? [] };
            },
        },
        {
            name: 'google_cloud_firestore_list_documents',
            service: 'cloud_firestore',
            title: 'List Firestore Documents',
            description: 'List documents in a Firestore collection. Either a top-level collection, or a sub-collection under a document path.',
            inputSchema: z.object({
                project: z.string().min(1),
                collectionId: z.string().min(1).describe('Collection name, e.g. users'),
                documentPath: z.string().optional().describe('Optional parent document path for sub-collections, relative to the database, e.g. users/alice'),
                databaseId: z.string().default('(default)'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const fs = google.firestore({ version: 'v1', auth: auth });
                const parent = `projects/${input.project}/databases/${input.databaseId}/documents` +
                    (input.documentPath ? `/${input.documentPath}` : '');
                const res = await fs.projects.databases.documents.list({ parent, collectionId: input.collectionId, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { documents: res.data.documents ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_cloud_monitoring_list_alert_policies',
            service: 'cloud_monitoring',
            title: 'List Monitoring Alert Policies',
            description: 'List Cloud Monitoring alerting policies with their conditions and enabled state.',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const monitoring = google.monitoring({ version: 'v3', auth: auth });
                const res = await monitoring.projects.alertPolicies.list({ name: `projects/${input.project}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { alertPolicies: res.data.alertPolicies ?? [] };
            },
        },
        {
            name: 'google_cloud_sqladmin_list_instances',
            service: 'cloud_sqladmin',
            title: 'List Cloud SQL Instances',
            description: 'List Cloud SQL instances (databaseVersion, state, region, tier).',
            inputSchema: z.object({
                project: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const sqladmin = google.sqladmin({ version: 'v1beta4', auth: auth });
                const res = await sqladmin.instances.list({ project: input.project }, { signal: ctx.abortSignal });
                return { instances: res.data.items ?? [] };
            },
        },
        {
            name: 'google_cloud_billing_get_project_billing_info',
            service: 'cloud_billing',
            title: 'Get Project Billing Info',
            description: 'Fetch billing account linkage for a Google Cloud project.',
            inputSchema: z.object({
                project: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const billing = google.cloudbilling({ version: 'v1', auth: auth });
                const res = await billing.projects.getBillingInfo({ name: `projects/${input.project}` }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_cloud_serviceusage_list_enabled_apis',
            service: 'cloud_serviceusage',
            title: 'List Enabled APIs',
            description: 'List which Google Cloud APIs are enabled for a project (from Service Usage).',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(200).default(100),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const su = google.serviceusage({ version: 'v1', auth: auth });
                const res = await su.services.list({
                    parent: `projects/${input.project}`,
                    filter: 'state:ENABLED',
                    pageSize: input.pageSize,
                }, { signal: ctx.abortSignal });
                return { services: res.data.services ?? [] };
            },
        },
        {
            name: 'google_cloud_billing_list_services_skus',
            service: 'cloud_billing',
            title: 'List Cloud Billing SKUs',
            description: 'List public billing SKUs for a Google Cloud service (pricing metadata; no auth required beyond API key/ADC).',
            inputSchema: z.object({
                parent: z.string().default('services/6F81-5844-456A').describe('Service resource, defaults to Compute Engine'),
                pageSize: z.number().int().min(1).max(200).default(50),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const billing = google.cloudbilling({ version: 'v1', auth: auth });
                const res = await billing.services.skus.list({ parent: input.parent, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { skus: res.data.skus ?? [] };
            },
        },
    ],
};
//# sourceMappingURL=gcp-extended.js.map