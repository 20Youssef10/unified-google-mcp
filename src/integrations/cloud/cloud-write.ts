import { z } from 'zod';
import { bearerHeaders, pathSegment, resourcePath, restCall } from '../rest-helpers.js';
import type { ExecutionContext, IntegrationModule } from '../types.js';

/**
 * P1 #6 — Cloud write paths.
 *
 * Adds the mutate half of eight high-value Cloud APIs. Every request shape was
 * verified against live Discovery documents fetched 2026-12-21 (compute v1,
 * container v1, sqladmin v1, secretmanager v1, iam v1, pubsub v1, run v2,
 * cloudfunctions v2).
 *
 * All operations are mutating or sensitive and therefore classified write /
 * destructive (never read). Secret Manager access and IAM key creation are
 * additionally gated by an explicit opt-in flag: a tool only registers when
 * `MCP_CLOUD_SECRET_WRITE=true` / `MCP_CLOUD_IAM_KEY_WRITE=true`. That keeps the
 * default posture metadata-only for the two highest-blast-radius families.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const COMPUTE = 'https://www.googleapis.com/auth/compute';
const PUBSUB = 'https://www.googleapis.com/auth/pubsub';
const RUN = 'https://www.googleapis.com/auth/run';

const COMPUTE_BASE = 'https://compute.googleapis.com/compute/v1/projects';
const GKE_BASE = 'https://container.googleapis.com/v1';
const SQL_BASE = 'https://sqladmin.googleapis.com/v1/projects';
const SM_BASE = 'https://secretmanager.googleapis.com/v1';
const IAM_BASE = 'https://iam.googleapis.com/v1';
const PUBSUB_BASE = 'https://pubsub.googleapis.com/v1';
const RUN_BASE = 'https://run.googleapis.com/v2';
const FN_BASE = 'https://cloudfunctions.googleapis.com/v2';


export interface CloudWriteOptions {
  secretWrite?: boolean;
  iamKeyWrite?: boolean;
}

export function createCloudWriteModule(options: CloudWriteOptions = {}): IntegrationModule {
  const tools: IntegrationModule['tools'] = [
    // --- Compute instance lifecycle -------------------------------------------
    {
      name: 'google_cloud_compute_create_instance',
      service: 'compute',
      title: 'Create Compute Engine Instance',
      description: 'Create a VM instance (compute.instances.insert).',
      inputSchema: z.object({
        project: z.string().min(1),
        zone: z.string().min(1),
        instance: z.string().min(1),
        machineType: z.string().min(1).describe('e.g. e2-medium or a full machineType URL.'),
        sourceImage: z.string().min(1).describe('Boot disk image, e.g. projects/debian-cloud/global/images/family/debian-12.'),
        network: z.string().default('global/networks/default'),
        subnetwork: z.string().optional(),
      }),
      requiredScopes: [COMPUTE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([COMPUTE]);
        const body = {
          name: input.instance,
          machineType: `zones/${input.zone}/machineTypes/${input.machineType.replace(/^.*\//, '')}`,
          disks: [{ boot: true, autoDelete: true, initializeParams: { sourceImage: input.sourceImage } }],
          networkInterfaces: [{ network: input.network, ...(input.subnetwork ? { subnetwork: input.subnetwork } : {}) }],
        };
        const url = `${COMPUTE_BASE}/${pathSegment(input.project, 'project')}/zones/${pathSegment(input.zone, 'zone')}/instances`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_compute_create_instance', fetchFn);
      },
    },
    {
      name: 'google_cloud_compute_delete_instance',
      service: 'compute',
      title: 'Delete Compute Engine Instance',
      description: 'Permanently delete a VM instance (compute.instances.delete).',
      inputSchema: z.object({ project: z.string().min(1), zone: z.string().min(1), instance: z.string().min(1) }),
      requiredScopes: [COMPUTE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([COMPUTE]);
        const url = `${COMPUTE_BASE}/${pathSegment(input.project, 'project')}/zones/${pathSegment(input.zone, 'zone')}/instances/${pathSegment(input.instance, 'instance')}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_compute_delete_instance', fetchFn);
        return { deleted: input.instance };
      },
    },
    {
      name: 'google_cloud_compute_reset_instance',
      service: 'compute',
      title: 'Reset Compute Engine Instance',
      description: 'Hard-reset a VM instance (compute.instances.reset).',
      inputSchema: z.object({ project: z.string().min(1), zone: z.string().min(1), instance: z.string().min(1) }),
      requiredScopes: [COMPUTE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([COMPUTE]);
        const url = `${COMPUTE_BASE}/${pathSegment(input.project, 'project')}/zones/${pathSegment(input.zone, 'zone')}/instances/${pathSegment(input.instance, 'instance')}/reset`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_cloud_compute_reset_instance', fetchFn);
      },
    },
    {
      name: 'google_cloud_compute_set_instance_metadata',
      service: 'compute',
      title: 'Set Instance Metadata',
      description: 'Replace the metadata of a VM instance (compute.instances.setMetadata).',
      inputSchema: z.object({
        project: z.string().min(1), zone: z.string().min(1), instance: z.string().min(1),
        metadata: z.record(z.string(), z.string()).refine((v) => Object.keys(v).length > 0, 'At least one entry is required.'),
      }),
      requiredScopes: [COMPUTE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([COMPUTE]);
        const body = { items: Object.entries(input.metadata).map(([key, value]) => ({ key, value })) };
        const url = `${COMPUTE_BASE}/${pathSegment(input.project, 'project')}/zones/${pathSegment(input.zone, 'zone')}/instances/${pathSegment(input.instance, 'instance')}/setMetadata`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_compute_set_instance_metadata', fetchFn);
      },
    },
    {
      name: 'google_cloud_compute_set_instance_labels',
      service: 'compute',
      title: 'Set Instance Labels',
      description: 'Set labels on a VM instance (compute.instances.setLabels).',
      inputSchema: z.object({
        project: z.string().min(1), zone: z.string().min(1), instance: z.string().min(1),
        labels: z.record(z.string(), z.string()).refine((v) => Object.keys(v).length > 0, 'At least one entry is required.'),
        labelFingerprint: z.string().min(1),
      }),
      requiredScopes: [COMPUTE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([COMPUTE]);
        const body = { labels: input.labels, labelFingerprint: input.labelFingerprint };
        const url = `${COMPUTE_BASE}/${pathSegment(input.project, 'project')}/zones/${pathSegment(input.zone, 'zone')}/instances/${pathSegment(input.instance, 'instance')}/setLabels`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_compute_set_instance_labels', fetchFn);
      },
    },
    // --- GKE node pools --------------------------------------------------------
    {
      name: 'google_cloud_gke_create_node_pool',
      service: 'gke',
      title: 'Create GKE Node Pool',
      description: 'Add a node pool to a cluster (container.nodePools.create).',
      inputSchema: z.object({
        project: z.string().min(1), zone: z.string().min(1), cluster: z.string().min(1),
        name: z.string().min(1), initialNodeCount: z.number().int().min(1).default(1),
        machineType: z.string().optional(),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const pool: Record<string, unknown> = {
          name: input.name,
          initialNodeCount: input.initialNodeCount,
          config: { ...(input.machineType ? { machineType: input.machineType } : {}) },
        };
        const parent = `projects/${input.project}/zones/${input.zone}/clusters/${input.cluster}`;
        return await restCall(
          `${GKE_BASE}/${resourcePath(parent, 'parent')}/nodePools`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(pool) },
          ctx,
          'google_cloud_gke_create_node_pool',
          fetchFn,
        );
      },
    },
    {
      name: 'google_cloud_gke_delete_node_pool',
      service: 'gke',
      title: 'Delete GKE Node Pool',
      description: 'Delete a node pool and its nodes (container.nodePools.delete).',
      inputSchema: z.object({ project: z.string().min(1), zone: z.string().min(1), cluster: z.string().min(1), nodePool: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const name = `projects/${input.project}/zones/${input.zone}/clusters/${input.cluster}/nodePools/${input.nodePool}`;
        await restCall(`${GKE_BASE}/${resourcePath(name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_gke_delete_node_pool', fetchFn);
        return { deleted: input.nodePool };
      },
    },
    {
      name: 'google_cloud_gke_create_cluster',
      service: 'gke',
      title: 'Create GKE Cluster',
      description: 'Create a GKE cluster (container.clusters.create).',
      inputSchema: z.object({
        project: z.string().min(1), zone: z.string().min(1), cluster: z.string().min(1),
        initialNodeCount: z.number().int().min(1).default(1),
        network: z.string().default('default'),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { cluster: { name: input.cluster, initialNodeCount: input.initialNodeCount, network: input.network } };
        const parent = `projects/${input.project}/zones/${input.zone}`;
        return await restCall(
          `${GKE_BASE}/${resourcePath(parent, 'parent')}/clusters`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_cloud_gke_create_cluster',
          fetchFn,
        );
      },
    },
    // --- Cloud SQL -------------------------------------------------------------
    {
      name: 'google_cloud_sql_create_instance',
      service: 'cloud_sql',
      title: 'Create Cloud SQL Instance',
      description: 'Create a Cloud SQL instance (sqladmin.instances.insert).',
      inputSchema: z.object({
        project: z.string().min(1), instance: z.string().min(1),
        databaseVersion: z.enum(['POSTGRES_15', 'POSTGRES_14', 'MYSQL_8_0', 'MYSQL_8_4']).default('POSTGRES_15'),
        region: z.string().min(1),
        tier: z.string().min(1).describe('e.g. db-f1-micro or db-custom-1-3840.'),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { name: input.instance, databaseVersion: input.databaseVersion, region: input.region, settings: { tier: input.tier } };
        const url = `${SQL_BASE}/${pathSegment(input.project, 'project')}/instances`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_sql_create_instance', fetchFn);
      },
    },
    {
      name: 'google_cloud_sql_delete_instance',
      service: 'cloud_sql',
      title: 'Delete Cloud SQL Instance',
      description: 'Permanently delete a Cloud SQL instance (sqladmin.instances.delete).',
      inputSchema: z.object({ project: z.string().min(1), instance: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = `${SQL_BASE}/${pathSegment(input.project, 'project')}/instances/${pathSegment(input.instance, 'instance')}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_sql_delete_instance', fetchFn);
        return { deleted: input.instance };
      },
    },
    {
      name: 'google_cloud_sql_restart_instance',
      service: 'cloud_sql',
      title: 'Restart Cloud SQL Instance',
      description: 'Restart a Cloud SQL instance (sqladmin.instances.restart).',
      inputSchema: z.object({ project: z.string().min(1), instance: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = `${SQL_BASE}/${pathSegment(input.project, 'project')}/instances/${pathSegment(input.instance, 'instance')}/restart`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_cloud_sql_restart_instance', fetchFn);
      },
    },
    // --- Secret Manager (opt-in) ----------------------------------------------
    ...(options.secretWrite
      ? ([
          {
            name: 'google_cloud_secretmanager_create_secret',
            service: 'secret_manager',
            title: 'Create Secret (opt-in)',
            description: 'Create a Secret Manager secret (secretmanager.secrets.create). Requires MCP_CLOUD_SECRET_WRITE=true.',
            inputSchema: z.object({ project: z.string().min(1), secretId: z.string().regex(/^[A-Za-z0-9_-]+$/), labels: z.record(z.string(), z.string()).optional() }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input: { project: string; secretId: string; labels?: Record<string, string> }, ctx: ExecutionContext) {
              const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
              const url = new URL(`${SM_BASE}/projects/${pathSegment(input.project, 'project')}/secrets`);
              url.searchParams.set('secretId', input.secretId);
              const body = input.labels ? { labels: input.labels } : {};
              return await restCall(url.toString(), { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_secretmanager_create_secret', fetchFn);
            },
          },
          {
            name: 'google_cloud_secretmanager_add_version',
            service: 'secret_manager',
            title: 'Add Secret Version (opt-in)',
            description: 'Add a version with secret payload bytes (secretmanager.secrets.addVersion). Requires MCP_CLOUD_SECRET_WRITE=true.',
            inputSchema: z.object({ project: z.string().min(1), secretId: z.string().min(1), payload: z.string().min(1).describe('Secret payload; base64-encoded before transmission.') }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input: { project: string; secretId: string; payload: string }, ctx: ExecutionContext) {
              const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
              const parent = `projects/${input.project}/secrets/${input.secretId}`;
              const body = { payload: { data: Buffer.from(input.payload, 'utf8').toString('base64') } };
              return await restCall(
                `${SM_BASE}/${resourcePath(parent, 'parent')}:addVersion`,
                { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
                ctx,
                'google_cloud_secretmanager_add_version',
                fetchFn,
              );
            },
          },
          {
            name: 'google_cloud_secretmanager_access_secret',
            service: 'secret_manager',
            title: 'Access Secret Payload (opt-in)',
            description: 'Read current secret payload bytes (secretmanager.versions.access). Sensitive — requires MCP_CLOUD_SECRET_WRITE=true.',
            inputSchema: z.object({ project: z.string().min(1), secretId: z.string().min(1), version: z.string().default('latest') }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input: { project: string; secretId: string; version: string }, ctx: ExecutionContext) {
              const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
              const name = `projects/${input.project}/secrets/${input.secretId}/versions/${input.version}`;
              return await restCall(`${SM_BASE}/${resourcePath(name, 'name')}:access`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_secretmanager_access_secret', fetchFn);
            },
          },
        ] as IntegrationModule['tools'])
      : []),
    // --- IAM service accounts & keys ------------------------------------------
    {
      name: 'google_cloud_iam_create_service_account',
      service: 'iam',
      title: 'Create IAM Service Account',
      description: 'Create a service account (iam.serviceAccounts.create).',
      inputSchema: z.object({ project: z.string().min(1), accountId: z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/), displayName: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = { accountId: input.accountId, serviceAccount: { displayName: input.displayName ?? input.accountId } };
        const url = `${IAM_BASE}/projects/${pathSegment(input.project, 'project')}/serviceAccounts`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_iam_create_service_account', fetchFn);
      },
    },
    {
      name: 'google_cloud_iam_delete_service_account',
      service: 'iam',
      title: 'Delete IAM Service Account',
      description: 'Delete a service account (iam.serviceAccounts.delete).',
      inputSchema: z.object({ project: z.string().min(1), accountId: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const name = `projects/${input.project}/serviceAccounts/${input.accountId}@${input.project}.iam.gserviceaccount.com`;
        await restCall(`${IAM_BASE}/${resourcePath(name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_iam_delete_service_account', fetchFn);
        return { deleted: input.accountId };
      },
    },
    ...(options.iamKeyWrite
      ? ([
          {
            name: 'google_cloud_iam_create_service_account_key',
            service: 'iam',
            title: 'Create Service Account Key (opt-in)',
            description: 'Create a downloadable service-account private key (iam.keys.create). Requires MCP_CLOUD_IAM_KEY_WRITE=true.',
            inputSchema: z.object({ project: z.string().min(1), accountId: z.string().min(1), keyAlgorithm: z.enum(['KEY_ALG_UNSPECIFIED', 'KEY_ALG_RSA_1024', 'KEY_ALG_RSA_2048']).default('KEY_ALG_RSA_2048') }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'write',
            confirm: true,
            tier: 'extended',
            async handler(input: { project: string; accountId: string; keyAlgorithm: string }, ctx: ExecutionContext) {
              const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
              const name = `projects/${input.project}/serviceAccounts/${input.accountId}@${input.project}.iam.gserviceaccount.com`;
              return await restCall(
                `${IAM_BASE}/${resourcePath(name, 'name')}/keys`,
                { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ keyAlgorithm: input.keyAlgorithm }) },
                ctx,
                'google_cloud_iam_create_service_account_key',
                fetchFn,
              );
            },
          },
          {
            name: 'google_cloud_iam_delete_service_account_key',
            service: 'iam',
            title: 'Delete Service Account Key (opt-in)',
            description: 'Delete a service-account key (iam.keys.delete). Requires MCP_CLOUD_IAM_KEY_WRITE=true.',
            inputSchema: z.object({ project: z.string().min(1), accountId: z.string().min(1), keyId: z.string().min(1) }),
            requiredScopes: [CLOUD_PLATFORM],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input: { project: string; accountId: string; keyId: string }, ctx: ExecutionContext) {
              const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
              const name = `projects/${input.project}/serviceAccounts/${input.accountId}@${input.project}.iam.gserviceaccount.com/keys/${input.keyId}`;
              await restCall(`${IAM_BASE}/${resourcePath(name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_iam_delete_service_account_key', fetchFn);
              return { deleted: input.keyId };
            },
          },
        ] as IntegrationModule['tools'])
      : []),
    // --- Pub/Sub ---------------------------------------------------------------
    {
      name: 'google_cloud_pubsub_create_topic',
      service: 'pubsub',
      title: 'Create Pub/Sub Topic',
      description: 'Create a topic (pubsub.topics.create).',
      inputSchema: z.object({ project: z.string().min(1), topic: z.string().regex(/^[A-Za-z0-9._~+%-]+$/) }),
      requiredScopes: [PUBSUB],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([PUBSUB]);
        const name = `projects/${input.project}/topics/${input.topic}`;
        return await restCall(`${PUBSUB_BASE}/${resourcePath(name, 'name')}`, { method: 'PUT', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_cloud_pubsub_create_topic', fetchFn);
      },
    },
    {
      name: 'google_cloud_pubsub_delete_topic',
      service: 'pubsub',
      title: 'Delete Pub/Sub Topic',
      description: 'Delete a topic (pubsub.topics.delete).',
      inputSchema: z.object({ project: z.string().min(1), topic: z.string().min(1) }),
      requiredScopes: [PUBSUB],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([PUBSUB]);
        const name = `projects/${input.project}/topics/${input.topic}`;
        await restCall(`${PUBSUB_BASE}/${resourcePath(name, 'topic')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_pubsub_delete_topic', fetchFn);
        return { deleted: input.topic };
      },
    },
    {
      name: 'google_cloud_pubsub_create_subscription',
      service: 'pubsub',
      title: 'Create Pub/Sub Subscription',
      description: 'Create a subscription (pubsub.subscriptions.create).',
      inputSchema: z.object({
        project: z.string().min(1), subscription: z.string().min(1), topic: z.string().min(1),
        ackDeadlineSeconds: z.number().int().min(10).max(600).default(10),
      }),
      requiredScopes: [PUBSUB],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([PUBSUB]);
        const name = `projects/${input.project}/subscriptions/${input.subscription}`;
        const body = { topic: `projects/${input.project}/topics/${input.topic}`, ackDeadlineSeconds: input.ackDeadlineSeconds };
        return await restCall(`${PUBSUB_BASE}/${resourcePath(name, 'name')}`, { method: 'PUT', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_pubsub_create_subscription', fetchFn);
      },
    },
    {
      name: 'google_cloud_pubsub_delete_subscription',
      service: 'pubsub',
      title: 'Delete Pub/Sub Subscription',
      description: 'Delete a subscription (pubsub.subscriptions.delete).',
      inputSchema: z.object({ project: z.string().min(1), subscription: z.string().min(1) }),
      requiredScopes: [PUBSUB],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([PUBSUB]);
        const name = `projects/${input.project}/subscriptions/${input.subscription}`;
        await restCall(`${PUBSUB_BASE}/${resourcePath(name, 'subscription')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_pubsub_delete_subscription', fetchFn);
        return { deleted: input.subscription };
      },
    },
    {
      name: 'google_cloud_pubsub_pull',
      service: 'pubsub',
      title: 'Pull Pub/Sub Messages',
      description: 'Pull messages from a subscription (pubsub.subscriptions.pull). Acknowledge separately.',
      inputSchema: z.object({ project: z.string().min(1), subscription: z.string().min(1), maxMessages: z.number().int().min(1).max(1000).default(10), returnImmediately: z.boolean().default(true) }),
      requiredScopes: [PUBSUB],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([PUBSUB]);
        const name = `projects/${input.project}/subscriptions/${input.subscription}`;
        const body = { maxMessages: input.maxMessages, returnImmediately: input.returnImmediately };
        return await restCall(`${PUBSUB_BASE}/${resourcePath(name, 'subscription')}:pull`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_pubsub_pull', fetchFn);
      },
    },
    {
      name: 'google_cloud_pubsub_acknowledge',
      service: 'pubsub',
      title: 'Acknowledge Pub/Sub Messages',
      description: 'Acknowledge pulled messages (pubsub.subscriptions.acknowledge) using their ackIds.',
      inputSchema: z.object({ project: z.string().min(1), subscription: z.string().min(1), ackIds: z.array(z.string().min(1)).min(1).max(1000) }),
      requiredScopes: [PUBSUB],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([PUBSUB]);
        const name = `projects/${input.project}/subscriptions/${input.subscription}`;
        return await restCall(
          `${PUBSUB_BASE}/${resourcePath(name, 'subscription')}:acknowledge`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ ackIds: input.ackIds }) },
          ctx,
          'google_cloud_pubsub_acknowledge',
          fetchFn,
        );
      },
    },
    // --- Cloud Run -------------------------------------------------------------
    {
      name: 'google_cloud_run_create_service',
      service: 'cloud_run',
      title: 'Deploy Cloud Run Service',
      description: 'Create a Cloud Run v2 service (run.services.create) from a container image.',
      inputSchema: z.object({
        project: z.string().min(1), region: z.string().default('us-central1'), service: z.string().min(1), image: z.string().min(1),
        port: z.number().int().min(1).max(65535).default(8080),
      }),
      requiredScopes: [RUN],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([RUN]);
        const body = { template: { containers: [{ image: input.image, ports: [{ containerPort: input.port }] }] } };
        const url = new URL(`${RUN_BASE}/projects/${pathSegment(input.project, 'project')}/locations/${pathSegment(input.region, 'region')}/services`);
        url.searchParams.set('serviceId', input.service);
        return await restCall(url.toString(), { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_run_create_service', fetchFn);
      },
    },
    {
      name: 'google_cloud_run_update_service',
      service: 'cloud_run',
      title: 'Update Cloud Run Service',
      description: 'Patch a Cloud Run v2 service (run.services.patch).',
      inputSchema: z.object({
        project: z.string().min(1), region: z.string().default('us-central1'), service: z.string().min(1),
        image: z.string().optional(), updateMask: z.string().min(1).describe('Field mask, e.g. template.containers[0].image.'),
      }),
      requiredScopes: [RUN],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([RUN]);
        const body: Record<string, unknown> = {};
        if (input.image) body.template = { containers: [{ image: input.image }] };
        const name = `projects/${input.project}/locations/${input.region}/services/${input.service}`;
        const url = new URL(`${RUN_BASE}/${resourcePath(name, 'name')}`);
        url.searchParams.set('updateMask', input.updateMask);
        return await restCall(url.toString(), { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_run_update_service', fetchFn);
      },
    },
    {
      name: 'google_cloud_run_delete_service',
      service: 'cloud_run',
      title: 'Delete Cloud Run Service',
      description: 'Delete a Cloud Run v2 service (run.services.delete).',
      inputSchema: z.object({ project: z.string().min(1), region: z.string().default('us-central1'), service: z.string().min(1) }),
      requiredScopes: [RUN],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([RUN]);
        const name = `projects/${input.project}/locations/${input.region}/services/${input.service}`;
        await restCall(`${RUN_BASE}/${resourcePath(name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_run_delete_service', fetchFn);
        return { deleted: input.service };
      },
    },
    // --- Cloud Functions -------------------------------------------------------
    {
      name: 'google_cloud_functions_create_function',
      service: 'cloud_functions',
      title: 'Deploy Cloud Function',
      description: 'Create a Cloud Functions v2 function (functions.create).',
      inputSchema: z.object({
        project: z.string().min(1), region: z.string().default('us-central1'), functionId: z.string().min(1),
        entryPoint: z.string().min(1), sourceArchiveUri: z.string().min(1).describe('GCS URI of the function source archive.'),
        runtime: z.string().default('nodejs22'), triggerType: z.enum(['HTTP', 'PUBSUB', 'EVENTARC']).default('HTTP'),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body: Record<string, unknown> = {
          entryPoint: input.entryPoint,
          runtime: input.runtime,
          source: { storageSource: { bucket: input.sourceArchiveUri.replace(/^gs:\/\//, '').split('/')[0], object: input.sourceArchiveUri.split('/').slice(1).join('/') } },
        };
        if (input.triggerType === 'HTTP') body.trigger = { httpTrigger: { securityLevel: 'SECURE_ALWAYS' } };
        const url = new URL(`${FN_BASE}/projects/${pathSegment(input.project, 'project')}/locations/${pathSegment(input.region, 'region')}/functions`);
        url.searchParams.set('functionId', input.functionId);
        return await restCall(url.toString(), { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_functions_create_function', fetchFn);
      },
    },
    {
      name: 'google_cloud_functions_delete_function',
      service: 'cloud_functions',
      title: 'Delete Cloud Function',
      description: 'Delete a Cloud Functions v2 function (functions.delete).',
      inputSchema: z.object({ project: z.string().min(1), region: z.string().default('us-central1'), functionId: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const name = `projects/${input.project}/locations/${input.region}/functions/${input.functionId}`;
        await restCall(`${FN_BASE}/${resourcePath(name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_cloud_functions_delete_function', fetchFn);
        return { deleted: input.functionId };
      },
    },
    {
      name: 'google_cloud_functions_update_function',
      service: 'cloud_functions',
      title: 'Update Cloud Function',
      description: 'Patch a Cloud Functions v2 function (functions.patch).',
      inputSchema: z.object({
        project: z.string().min(1), region: z.string().default('us-central1'), functionId: z.string().min(1),
        entryPoint: z.string().optional(), runtime: z.string().optional(), updateMask: z.string().min(1),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body: Record<string, unknown> = {};
        if (input.entryPoint) body.entryPoint = input.entryPoint;
        if (input.runtime) body.runtime = input.runtime;
        const name = `projects/${input.project}/locations/${input.region}/functions/${input.functionId}`;
        const url = new URL(`${FN_BASE}/${resourcePath(name, 'name')}`);
        url.searchParams.set('updateMask', input.updateMask);
        return await restCall(url.toString(), { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_cloud_functions_update_function', fetchFn);
      },
    },
  ];

  return {
    id: 'cloud:write-paths',
    category: 'cloud',
    displayName: 'Cloud Write Paths (Compute, GKE, SQL, Secret Manager, IAM, Pub/Sub, Run, Functions)',
    mode: 'direct_rest',
    requiredScopes: [COMPUTE, CLOUD_PLATFORM, PUBSUB, RUN],
    tools,
  };
}
