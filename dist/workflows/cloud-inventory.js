import { z } from 'zod';
import { runSteps } from './workspace-report.js';
/**
 * Cross-service GCP inventory workflow: sweeps a project across the
 * cloud:* modules through the ExecutionEngine (policy, scopes, retries
 * and audit logging never bypassed). Partial failures are reported cleanly.
 */
export function createCloudInventoryWorkflowModule(getEngine) {
    return {
        id: 'workflow:cloud',
        category: 'workflow',
        displayName: 'Cloud Cross-Service Workflows',
        mode: 'hybrid',
        requiredScopes: [],
        tools: [
            {
                name: 'google_cloud_project_inventory',
                service: 'workflow',
                title: 'Cloud Project Inventory',
                description: 'Sweep a Google Cloud project across services: project info, enabled APIs, billing, Storage, BigQuery, Cloud Run, GKE, Spanner and Bigtable. Reports partial failures cleanly.',
                inputSchema: z.object({
                    project: z.string().min(1),
                    region: z.string().default('us-central1'),
                    maxItemsPerService: z.number().int().min(1).max(50).default(10),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const outcome = await runSteps(getEngine(), ctx.accountId, ctx.requestId, [
                        { step: 'project', tool: 'google_cloud_projects_get', args: { projectId: input.project } },
                        {
                            step: 'enabled_apis',
                            tool: 'google_cloud_serviceusage_list_enabled_apis',
                            args: { project: input.project, pageSize: 100 },
                        },
                        {
                            step: 'billing',
                            tool: 'google_cloud_billing_get_project_billing_info',
                            args: { project: input.project },
                        },
                        {
                            step: 'storage',
                            tool: 'google_cloud_storage_list_buckets',
                            args: { project: input.project, maxResults: input.maxItemsPerService },
                        },
                        {
                            step: 'bigquery',
                            tool: 'google_bigquery_list_datasets',
                            args: { projectId: input.project, maxResults: input.maxItemsPerService },
                        },
                        {
                            step: 'cloud_run',
                            tool: 'google_cloud_run_list_services',
                            args: { project: input.project, region: input.region, pageSize: input.maxItemsPerService },
                        },
                        { step: 'gke', tool: 'google_cloud_gke_list_clusters', args: { project: input.project } },
                        {
                            step: 'spanner',
                            tool: 'google_cloud_spanner_list_instances',
                            args: { project: input.project, pageSize: input.maxItemsPerService },
                        },
                        { step: 'bigtable', tool: 'google_cloud_bigtable_list_instances', args: { project: input.project } },
                    ]);
                    return { project: input.project, region: input.region, ...outcome };
                },
            },
        ],
    };
}
//# sourceMappingURL=cloud-inventory.js.map