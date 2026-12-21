import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
/**
 * v0.3.0 Google Cloud Platform expansion. Every module below authenticates
 * through the configured account (OAuth or ADC) with read-only
 * cloud-platform scopes, mirroring the cloud:platform posture.
 */
export const cloudFunctionsModule = {
    id: 'cloud:functions',
    category: 'cloud',
    displayName: 'Google Cloud Functions',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_functions_list_functions',
            service: 'cloud_functions',
            title: 'List Cloud Functions',
            description: 'List Cloud Functions (2nd gen) in a region: runtime, state, URLs, last deployment.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const functions = google.cloudfunctions({ version: 'v2', auth: auth });
                const res = await functions.projects.locations.functions.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { functions: res.data.functions ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_cloud_functions_get_function',
            service: 'cloud_functions',
            title: 'Get Cloud Function',
            description: 'Fetch one Cloud Function configuration: build, service, scaling, and traffic settings.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                functionId: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const functions = google.cloudfunctions({ version: 'v2', auth: auth });
                const res = await functions.projects.locations.functions.get({ name: `projects/${input.project}/locations/${input.region}/functions/${input.functionId}` }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
    ],
};
export const cloudSchedulerModule = {
    id: 'cloud:scheduler',
    category: 'cloud',
    displayName: 'Google Cloud Scheduler',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_scheduler_list_jobs',
            service: 'cloud_scheduler',
            title: 'List Cloud Scheduler Jobs',
            description: 'List Cloud Scheduler jobs (cron schedules, targets, state) in a region.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const scheduler = google.cloudscheduler({ version: 'v1', auth: auth });
                const res = await scheduler.projects.locations.jobs.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { jobs: res.data.jobs ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_cloud_scheduler_get_job',
            service: 'cloud_scheduler',
            title: 'Get Cloud Scheduler Job',
            description: 'Fetch a Cloud Scheduler job schedule, HTTP target and retry config.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                jobId: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const scheduler = google.cloudscheduler({ version: 'v1', auth: auth });
                const res = await scheduler.projects.locations.jobs.get({ name: `projects/${input.project}/locations/${input.region}/jobs/${input.jobId}` }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
    ],
};
export const cloudTasksModule = {
    id: 'cloud:tasks',
    category: 'cloud',
    displayName: 'Google Cloud Tasks',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_tasks_list_queues',
            service: 'cloud_tasks',
            title: 'List Cloud Tasks Queues',
            description: 'List Cloud Tasks queues in a region with rate limits and routing state.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const tasks = google.cloudtasks({ version: 'v2', auth: auth });
                const res = await tasks.projects.locations.queues.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { queues: res.data.queues ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
export const cloudKmsModule = {
    id: 'cloud:kms',
    category: 'cloud',
    displayName: 'Google Cloud Key Management Service',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_kms_list_keyrings',
            service: 'cloud_kms',
            title: 'List Cloud KMS Key Rings',
            description: 'List Cloud KMS key rings in a project region. Metadata only, never key material.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('global'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const kms = google.cloudkms({ version: 'v1', auth: auth });
                const res = await kms.projects.locations.keyRings.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { keyRings: res.data.keyRings ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_cloud_kms_list_crypto_keys',
            service: 'cloud_kms',
            title: 'List Cloud KMS Crypto Keys',
            description: 'List crypto keys inside a key ring (purpose, rotation, state). Metadata only, never key material.',
            inputSchema: z.object({
                keyRing: z
                    .string()
                    .regex(/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/keyRings\/[A-Za-z0-9_-]+$/)
                    .describe('Full key ring name, e.g. projects/myproj/locations/global/keyRings/myring'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const kms = google.cloudkms({ version: 'v1', auth: auth });
                const res = await kms.projects.locations.keyRings.cryptoKeys.list({ parent: input.keyRing, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { cryptoKeys: res.data.cryptoKeys ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
export const gkeModule = {
    id: 'cloud:gke',
    category: 'cloud',
    displayName: 'Google Kubernetes Engine',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_gke_list_clusters',
            service: 'cloud_gke',
            title: 'List GKE Clusters',
            description: 'List GKE clusters across all zones/regions of a project (aggregated).',
            inputSchema: z.object({
                project: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const container = google.container({ version: 'v1', auth: auth });
                const res = await container.projects.locations.clusters.list({ parent: `projects/${input.project}/locations/-` }, { signal: ctx.abortSignal });
                return { clusters: res.data.clusters ?? [], missingZones: res.data.missingZones ?? [] };
            },
        },
        {
            name: 'google_cloud_gke_get_cluster',
            service: 'cloud_gke',
            title: 'Get GKE Cluster',
            description: 'Fetch one GKE cluster configuration: node pools, networking, release channel.',
            inputSchema: z.object({
                project: z.string().min(1),
                location: z.string().min(1).describe('Zone or region, e.g. us-central1-a or us-central1 (regional)'),
                clusterId: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const container = google.container({ version: 'v1', auth: auth });
                const res = await container.projects.locations.clusters.get({ name: `projects/${input.project}/locations/${input.location}/clusters/${input.clusterId}` }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
    ],
};
export const artifactRegistryModule = {
    id: 'cloud:artifactregistry',
    category: 'cloud',
    displayName: 'Google Artifact Registry',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_artifactregistry_list_repositories',
            service: 'cloud_artifactregistry',
            title: 'List Artifact Registry Repositories',
            description: 'List Artifact Registry repositories (format, size, labels) in a region.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const ar = google.artifactregistry({ version: 'v1', auth: auth });
                const res = await ar.projects.locations.repositories.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { repositories: res.data.repositories ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
export const cloudBuildModule = {
    id: 'cloud:build',
    category: 'cloud',
    displayName: 'Google Cloud Build',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_build_list_builds',
            service: 'cloud_build',
            title: 'List Cloud Builds',
            description: 'List recent Cloud Build runs with status, trigger and timing.',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(100).default(25),
                filter: z.string().optional().describe('Filter, e.g. status=SUCCESS or triggerId=abc'),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const build = google.cloudbuild({ version: 'v1', auth: auth });
                const res = await build.projects.builds.list({ projectId: input.project, pageSize: input.pageSize, filter: input.filter }, { signal: ctx.abortSignal });
                return { builds: res.data.builds ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
export const cloudDnsModule = {
    id: 'cloud:dns',
    category: 'cloud',
    displayName: 'Google Cloud DNS',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_dns_list_zones',
            service: 'cloud_dns',
            title: 'List Cloud DNS Zones',
            description: 'List managed DNS zones (DNS name, visibility, record counts) for a project.',
            inputSchema: z.object({
                project: z.string().min(1),
                maxResults: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const dns = google.dns({ version: 'v2', auth: auth });
                const res = await dns.managedZones.list({ project: input.project, maxResults: input.maxResults }, { signal: ctx.abortSignal });
                return { managedZones: res.data.managedZones ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
export const spannerModule = {
    id: 'cloud:spanner',
    category: 'cloud',
    displayName: 'Google Cloud Spanner',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_spanner_list_instances',
            service: 'cloud_spanner',
            title: 'List Cloud Spanner Instances',
            description: 'List Cloud Spanner instances (config, nodes, processing units, state).',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const spanner = google.spanner({ version: 'v1', auth: auth });
                const res = await spanner.projects.instances.list({ parent: `projects/${input.project}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { instances: res.data.instances ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
export const bigtableModule = {
    id: 'cloud:bigtable',
    category: 'cloud',
    displayName: 'Google Cloud Bigtable',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_cloud_bigtable_list_instances',
            service: 'cloud_bigtable',
            title: 'List Cloud Bigtable Instances',
            description: 'List Cloud Bigtable instances with clusters, storage and serving state.',
            inputSchema: z.object({
                project: z.string().min(1),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const bigtable = google.bigtableadmin({ version: 'v2', auth: auth });
                const res = await bigtable.projects.instances.list({ parent: `projects/${input.project}` }, { signal: ctx.abortSignal });
                return { instances: res.data.instances ?? [], failedLocations: res.data.failedLocations ?? [] };
            },
        },
    ],
};
export const vertexAiModule = {
    id: 'cloud:vertex',
    category: 'cloud',
    displayName: 'Google Vertex AI',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        {
            name: 'google_vertex_generate_content',
            service: 'cloud_vertex',
            title: 'Generate Content on Vertex AI',
            description: 'Run a Gemini model on Vertex AI (publishers/google/models/{model}) with a prompt, optional system instruction and temperature. Prompts and responses are untrusted external input.',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                model: z.string().default('gemini-2.0-flash').describe('Publisher model id, e.g. gemini-2.0-flash'),
                prompt: z.string().min(1).max(200_000),
                systemInstruction: z.string().max(20_000).optional(),
                temperature: z.number().min(0).max(2).optional(),
                maxOutputTokens: z.number().int().min(1).max(32_768).optional(),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                const contents = [{ role: 'user', parts: [{ text: input.prompt }] }];
                const generationConfig = {
                    temperature: input.temperature,
                    maxOutputTokens: input.maxOutputTokens,
                };
                const requestBody = { contents, generationConfig };
                if (input.systemInstruction !== undefined) {
                    requestBody.systemInstruction = { parts: [{ text: input.systemInstruction }] };
                }
                const res = await aiplatform.projects.locations.endpoints.generateContent({
                    model: `projects/${input.project}/locations/${input.region}/publishers/google/models/${input.model}`,
                    requestBody,
                }, { signal: ctx.abortSignal });
                const candidates = res.data.candidates ?? [];
                const text = candidates
                    .flatMap((c) => (c.content?.parts ?? []).map((p) => p.text ?? ''))
                    .join('');
                return {
                    model: input.model,
                    text,
                    finishReason: candidates[0]?.finishReason ?? undefined,
                    usageMetadata: res.data.usageMetadata ?? undefined,
                };
            },
        },
        {
            name: 'google_vertex_list_endpoints',
            service: 'cloud_vertex',
            title: 'List Vertex AI Endpoints',
            description: 'List deployed Vertex AI endpoints in a region (display name, models, machine type).',
            inputSchema: z.object({
                project: z.string().min(1),
                region: z.string().default('us-central1'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const aiplatform = google.aiplatform({ version: 'v1', auth: auth });
                const res = await aiplatform.projects.locations.endpoints.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { endpoints: res.data.endpoints ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
    ],
};
//# sourceMappingURL=gcp-suite.js.map