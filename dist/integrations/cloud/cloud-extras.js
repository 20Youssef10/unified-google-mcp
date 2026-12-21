import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
/**
 * v0.4.0 Cloud operations/databases/networking/analytics inventory:
 * Cloud Error Reporting, Cloud Profiler, AlloyDB, Memorystore (Redis),
 * VPC networking inventory (networks, subnets, firewall rules, forwarding
 * rules, Cloud Armor policies) and Dataflow/Dataproc/Composer pipelines.
 */
export const cloudExtrasModule = {
    id: 'cloud:ops-extras',
    category: 'cloud',
    displayName: 'Cloud Ops & Data (Error Reporting, Profiler, AlloyDB, Memorystore, VPC, Dataflow, Dataproc, Composer)',
    mode: 'hybrid',
    requiredScopes: [CLOUD_PLATFORM_RO],
    tools: [
        // --- Error Reporting ---------------------------------------------------------
        {
            name: 'google_cloud_errorreporting_list_events',
            service: 'cloud_errorreporting',
            title: 'List Error Events',
            description: 'List recent error events for a project (from Cloud Error Reporting).',
            inputSchema: z.object({
                project: z.string().min(1),
                serviceFilter: z.string().optional().describe('Filter by service, e.g. metadata.user_supplied.service:myservice.'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const er = google.clouderrorreporting({ version: 'v1beta1', auth: auth });
                const res = await er.projects.events.list({
                    projectName: `projects/${input.project}`,
                    pageSize: input.pageSize,
                    ...(input.serviceFilter ? { filter: input.serviceFilter } : {}),
                }, { signal: ctx.abortSignal });
                return { errorEvents: res.data.errorEvents ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_cloud_errorreporting_list_groups',
            service: 'cloud_errorreporting',
            title: 'List Error Groups',
            description: 'List error groups (deduplicated error signatures) with occurrence counts and first/last seen times.',
            inputSchema: z.object({ project: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(25) }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const er = google.clouderrorreporting({ version: 'v1beta1', auth: auth });
                const res = await er.projects.groupStats.list({ projectName: `projects/${input.project}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { errorGroups: res.data.errorGroupStats ?? [] };
            },
        },
        // --- Cloud Profiler ---------------------------------------------------------------
        {
            name: 'google_cloud_profiler_list_profiles',
            service: 'cloud_profiler',
            title: 'List Profiles',
            description: 'List Cloud Profiler CPU/heap profiles collected recently (service, type, start time).',
            inputSchema: z.object({
                project: z.string().min(1),
                pageSize: z.number().int().min(1).max(1000).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const profiler = google.cloudprofiler({ version: 'v2', auth: auth });
                const res = await profiler.projects.profiles.list({ parent: `projects/${input.project}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { profiles: res.data.profiles ?? [] };
            },
        },
        // --- AlloyDB --------------------------------------------------------------------------
        {
            name: 'google_cloud_alloydb_list_clusters',
            service: 'cloud_alloydb',
            title: 'List AlloyDB Clusters',
            description: 'List AlloyDB clusters in a region (PostgreSQL-compatible, HA flags, node counts).',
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
                const alloydb = google.alloydb({ version: 'v1', auth: auth });
                const res = await alloydb.projects.locations.clusters.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { clusters: res.data.clusters ?? [] };
            },
        },
        {
            name: 'google_cloud_alloydb_list_instances',
            service: 'cloud_alloydb',
            title: 'List AlloyDB Instances',
            description: 'List instances in an AlloyDB cluster (machine shape, state, connections).',
            inputSchema: z.object({
                cluster: z.string().regex(/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/clusters\/[A-Za-z0-9_-]+$/),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const alloydb = google.alloydb({ version: 'v1', auth: auth });
                const res = await alloydb.projects.locations.clusters.instances.list({ parent: input.cluster, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { instances: res.data.instances ?? [] };
            },
        },
        // --- Memorystore -------------------------------------------------------------------------
        {
            name: 'google_cloud_memorystore_list_instances',
            service: 'cloud_memorystore',
            title: 'List Memorystore Instances',
            description: 'List Memorystore for Redis instances in a region (capacity, tier, endpoints).',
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
                const redis = google.redis({ version: 'v1', auth: auth });
                const res = await redis.projects.locations.instances.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { instances: res.data.instances ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        // --- VPC networking ------------------------------------------------------------------------
        {
            name: 'google_cloud_list_networks',
            service: 'cloud_network',
            title: 'List VPC Networks',
            description: 'List VPC networks (subnet creation mode, routing mode, MTU).',
            inputSchema: z.object({ project: z.string().min(1) }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const compute = google.compute({ version: 'v1', auth: auth });
                const res = await compute.networks.list({ project: input.project }, { signal: ctx.abortSignal });
                return { networks: res.data.items ?? [] };
            },
        },
        {
            name: 'google_cloud_list_subnetworks',
            service: 'cloud_network',
            title: 'List VPC Subnetworks',
            description: 'List subnetworks aggregated across all regions of a project.',
            inputSchema: z.object({ project: z.string().min(1) }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const compute = google.compute({ version: 'v1', auth: auth });
                const res = await compute.subnetworks.aggregatedList({ project: input.project, filter: 'creationTimestamp != null' }, { signal: ctx.abortSignal });
                const subnets = [];
                for (const scope of Object.values(res.data.items ?? {})) {
                    for (const subnet of scope.subnetworks ?? [])
                        subnets.push(subnet);
                }
                return { subnetworks: subnets.slice(0, 200) };
            },
        },
        {
            name: 'google_cloud_list_firewall_rules',
            service: 'cloud_network',
            title: 'List VPC Firewall Rules',
            description: 'List firewall rules with source/target and allowed ports — flags open ingress (0.0.0.0/0).',
            inputSchema: z.object({ project: z.string().min(1) }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const compute = google.compute({ version: 'v1', auth: auth });
                const res = await compute.firewalls.list({ project: input.project }, { signal: ctx.abortSignal });
                const rules = res.data.items ?? [];
                const openIngress = rules.filter((r) => r.direction === 'INGRESS' &&
                    (r.sourceRanges ?? []).includes('0.0.0.0/0'));
                return { firewallRules: rules, openIngressCount: openIngress.length, openIngressNames: openIngress.map((r) => r.name) };
            },
        },
        {
            name: 'google_cloud_list_forwarding_rules',
            service: 'cloud_network',
            title: 'List Load Balancer Forwarding Rules',
            description: 'List forwarding rules (IP, port range, target pool/backend service) across regions.',
            inputSchema: z.object({ project: z.string().min(1) }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const compute = google.compute({ version: 'v1', auth: auth });
                const res = await compute.forwardingRules.aggregatedList({ project: input.project }, { signal: ctx.abortSignal });
                const rules = [];
                for (const scope of Object.values(res.data.items ?? {})) {
                    for (const rule of scope.forwardingRules ?? [])
                        rules.push(rule);
                }
                return { forwardingRules: rules.slice(0, 200) };
            },
        },
        {
            name: 'google_cloud_list_security_policies',
            service: 'cloud_network',
            title: 'List Cloud Armor Policies',
            description: 'List Cloud Armor security policies (DDoS protection, WAF rules count).',
            inputSchema: z.object({ project: z.string().min(1) }),
            requiredScopes: [CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const compute = google.compute({ version: 'v1', auth: auth });
                const res = await compute.securityPolicies.list({ project: input.project }, { signal: ctx.abortSignal });
                return { securityPolicies: res.data.items ?? [] };
            },
        },
        // --- Dataflow / Dataproc / Composer ------------------------------------------------------------
        {
            name: 'google_cloud_dataflow_list_jobs',
            service: 'cloud_dataflow',
            title: 'List Dataflow Jobs',
            description: 'List Dataflow batch/streaming jobs with state, type and timestamps.',
            inputSchema: z.object({ project: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(25) }),
            requiredScopes: ['https://www.googleapis.com/auth/datastore', CLOUD_PLATFORM_RO],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_PLATFORM_RO]);
                const dataflow = google.dataflow({ version: 'v1b3', auth: auth });
                const res = await dataflow.projects.jobs.aggregated({ projectId: input.project, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { jobs: res.data.jobs ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_cloud_dataproc_list_clusters',
            service: 'cloud_dataproc',
            title: 'List Dataproc Clusters',
            description: 'List Dataproc clusters (Spark/Hadoop) with machine shapes and state.',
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
                const dataproc = google.dataproc({ version: 'v1', auth: auth });
                const res = await dataproc.projects.regions.clusters.list({ projectId: input.project, region: input.region, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { clusters: res.data.clusters ?? [] };
            },
        },
        {
            name: 'google_cloud_composer_list_environments',
            service: 'cloud_composer',
            title: 'List Composer Environments',
            description: 'List Cloud Composer (Airflow) environments with node counts and versions.',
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
                const composer = google.composer({ version: 'v1', auth: auth });
                const res = await composer.projects.locations.environments.list({ parent: `projects/${input.project}/locations/${input.region}`, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { environments: res.data.environments ?? [] };
            },
        },
    ],
};
//# sourceMappingURL=cloud-extras.js.map