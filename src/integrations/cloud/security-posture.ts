import { z } from 'zod';
import { bearerHeaders, queryUrl, resourcePath, restCall } from '../rest-helpers.js';
import type { IntegrationModule } from '../types.js';

/**
 * P1 #7 — Security posture APIs.
 *
 * Six APIs that answer "what is wrong / who can do what / what is happening":
 * Security Command Center findings, IAM Policy Troubleshooter, Org Policy,
 * Recommender, Cloud Asset Inventory and Service Health. Every request shape
 * was verified against live Discovery documents fetched 2026-12-21.
 *
 * Scope note: SCC (`securitycenter`), Policy Troubleshooter / Recommender /
 * Cloud Asset (`cloud-platform`) and Cloud Asset's `cloudasset` scope have NO
 * read-only variant in Discovery, so their query tools are classified `write`
 * (same rule as H-10 / P1 #5). Org Policy (`organizationpolicy.readonly`) and
 * Service Health (`servicehealth.readonly`) do expose read scopes and stay `read`.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const SECURITY_CENTER = 'https://www.googleapis.com/auth/securitycenter';
const ORG_POLICY_READ = 'https://www.googleapis.com/auth/organizationpolicy.readonly';
const CLOUD_ASSET = 'https://www.googleapis.com/auth/cloudasset';
const SERVICE_HEALTH_READ = 'https://www.googleapis.com/auth/servicehealth.readonly';

const SCC = 'https://securitycenter.googleapis.com/v1';
const TROUBLESHOOT = 'https://policytroubleshooter.googleapis.com/v1';
const ORGPOLICY = 'https://orgpolicy.googleapis.com/v2';
const RECOMMENDER = 'https://recommender.googleapis.com/v1';
const ASSET = 'https://cloudasset.googleapis.com/v1';
const SERVICEHEALTH = 'https://servicehealth.googleapis.com/v1beta';


export const securityPostureModule: IntegrationModule = {
  id: 'cloud:security-posture',
  category: 'cloud',
  displayName: 'Security Posture (SCC, Policy Troubleshooter, Org Policy, Recommender, Asset, Service Health)',
  mode: 'direct_rest',
  requiredScopes: [CLOUD_PLATFORM, SECURITY_CENTER, ORG_POLICY_READ, CLOUD_ASSET, SERVICE_HEALTH_READ],
  tools: [
    // --- Security Command Center ----------------------------------------------
    {
      name: 'google_securitycenter_list_sources',
      service: 'security_center',
      title: 'List SCC Sources',
      description: 'List Security Command Center sources under an organization (securitycenter.organizations.sources.list).',
      inputSchema: z.object({ parent: z.string().min(1).describe('organizations/{org}.'), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [SECURITY_CENTER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SECURITY_CENTER]);
        const url = queryUrl(SCC, `/${resourcePath(input.parent, 'parent')}/sources`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_securitycenter_list_sources', fetchFn);
      },
    },
    {
      name: 'google_securitycenter_list_findings',
      service: 'security_center',
      title: 'List SCC Findings',
      description: 'List security findings for an organization source (securitycenter.findings.list). Filter e.g. state="ACTIVE".',
      inputSchema: z.object({
        parent: z.string().min(1).describe('organizations/{org}/sources/{source}.'),
        filter: z.string().max(2000).optional(), orderBy: z.string().optional(),
        pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional(),
      }),
      requiredScopes: [SECURITY_CENTER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SECURITY_CENTER]);
        const url = queryUrl(SCC, `/${resourcePath(input.parent, 'parent')}/findings`, {
          filter: input.filter, orderBy: input.orderBy, pageSize: input.pageSize, pageToken: input.pageToken,
        });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_securitycenter_list_findings', fetchFn);
      },
    },
    {
      name: 'google_securitycenter_list_project_findings',
      service: 'security_center',
      title: 'List Project SCC Findings',
      description: 'List findings for a project source (securitycenter.projects.sources.findings.list).',
      inputSchema: z.object({
        parent: z.string().min(1).describe('projects/{project}/sources/{source}.'),
        filter: z.string().max(2000).optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional(),
      }),
      requiredScopes: [SECURITY_CENTER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SECURITY_CENTER]);
        const url = queryUrl(SCC, `/${resourcePath(input.parent, 'parent')}/findings`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_securitycenter_list_project_findings', fetchFn);
      },
    },
    {
      name: 'google_securitycenter_list_assets',
      service: 'security_center',
      title: 'List SCC Assets',
      description: 'List assets with security marks under an organization (securitycenter.organizations.assets.list).',
      inputSchema: z.object({ parent: z.string().min(1), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [SECURITY_CENTER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SECURITY_CENTER]);
        const url = queryUrl(SCC, `/${resourcePath(input.parent, 'parent')}/assets`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_securitycenter_list_assets', fetchFn);
      },
    },
    {
      name: 'google_securitycenter_set_finding_state',
      service: 'security_center',
      title: 'Set SCC Finding State',
      description: 'Change a finding state ACTIVE / INACTIVE (securitycenter.findings.setState).',
      inputSchema: z.object({
        name: z.string().min(1).describe('organizations/{org}/sources/{source}/findings/{id}.'),
        state: z.enum(['STATE_UNSPECIFIED', 'INACTIVE', 'ACTIVE']),
        startTime: z.string().optional().describe('RFC3339 time when the state takes effect.'),
      }),
      requiredScopes: [SECURITY_CENTER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SECURITY_CENTER]);
        const body = { state: input.state, ...(input.startTime ? { startTime: input.startTime } : {}) };
        return await restCall(
          `${SCC}/${resourcePath(input.name, 'name')}:setState`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_securitycenter_set_finding_state',
          fetchFn,
        );
      },
    },
    {
      name: 'google_securitycenter_set_finding_mute',
      service: 'security_center',
      title: 'Mute SCC Finding',
      description: 'Mute or unmute a finding (securitycenter.findings.setMute).',
      inputSchema: z.object({
        name: z.string().min(1),
        mute: z.enum(['UNDEFINED', 'MUTED', 'UNMUTED']),
      }),
      requiredScopes: [SECURITY_CENTER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SECURITY_CENTER]);
        return await restCall(
          `${SCC}/${resourcePath(input.name, 'name')}:setMute`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ mute: input.mute }) },
          ctx,
          'google_securitycenter_set_finding_mute',
          fetchFn,
        );
      },
    },
    // --- IAM Policy Troubleshooter --------------------------------------------
    {
      name: 'google_policy_troubleshooter_check_access',
      service: 'policy_troubleshooter',
      title: 'Check IAM Access',
      description: 'Answer "can this principal do X on Y?" (policytroubleshooter.iam.troubleshoot).',
      inputSchema: z.object({
        permissions: z.array(z.string().min(1)).min(1).max(20),
        fullResourceName: z.string().min(1).describe('//cloudresourcemanager.googleapis.com/projects/{id}.'),
        principalEmail: z.string().min(1),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = {
          accessTuple: { principal: input.principalEmail, fullResourceName: input.fullResourceName, permission: input.permissions },
        };
        return await restCall(
          `${TROUBLESHOOT}/iam:troubleshoot`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_policy_troubleshooter_check_access',
          fetchFn,
        );
      },
    },
    // --- Org Policy ------------------------------------------------------------
    {
      name: 'google_orgpolicy_list_policies',
      service: 'org_policy',
      title: 'List Org Policies',
      description: 'List organization policies on a resource (orgpolicy.policies.list).',
      inputSchema: z.object({ parent: z.string().min(1), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [ORG_POLICY_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ORG_POLICY_READ]);
        const url = queryUrl(ORGPOLICY, `/${resourcePath(input.parent, 'parent')}/policies`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_orgpolicy_list_policies', fetchFn);
      },
    },
    {
      name: 'google_orgpolicy_get_policy',
      service: 'org_policy',
      title: 'Get Org Policy',
      description: 'Fetch one organization policy (orgpolicy.policies.get).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [ORG_POLICY_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ORG_POLICY_READ]);
        return await restCall(`${ORGPOLICY}/${resourcePath(input.name, 'name')}`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_orgpolicy_get_policy', fetchFn);
      },
    },
    {
      name: 'google_orgpolicy_get_effective_policy',
      service: 'org_policy',
      title: 'Get Effective Org Policy',
      description: 'Resolve the effective org policy for a constraint on a resource (orgpolicy.policies.getEffectivePolicy).',
      inputSchema: z.object({ name: z.string().min(1).describe('projects/{p}/policies/{constraint}.') }),
      requiredScopes: [ORG_POLICY_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ORG_POLICY_READ]);
        return await restCall(
          `${ORGPOLICY}/${resourcePath(input.name, 'name')}:getEffectivePolicy`,
          { method: 'GET', headers: await bearerHeaders(auth) },
          ctx,
          'google_orgpolicy_get_effective_policy',
          fetchFn,
        );
      },
    },
    {
      name: 'google_orgpolicy_list_constraints',
      service: 'org_policy',
      title: 'List Org Constraints',
      description: 'List available organization constraints (orgpolicy.constraints.list).',
      inputSchema: z.object({ parent: z.string().min(1), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [ORG_POLICY_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ORG_POLICY_READ]);
        const url = queryUrl(ORGPOLICY, `/${resourcePath(input.parent, 'parent')}/constraints`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_orgpolicy_list_constraints', fetchFn);
      },
    },
    // --- Recommender -----------------------------------------------------------
    {
      name: 'google_recommender_list_recommendations',
      service: 'recommender',
      title: 'List Recommendations',
      description: 'List cost/security recommendations from a Recommender (recommender.recommendations.list).',
      inputSchema: z.object({
        parent: z.string().min(1).describe('projects/{p}/locations/{l}/recommenders/{id}.'),
        filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional(),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(RECOMMENDER, `/${resourcePath(input.parent, 'parent')}/recommendations`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_recommender_list_recommendations', fetchFn);
      },
    },
    {
      name: 'google_recommender_get_recommendation',
      service: 'recommender',
      title: 'Get Recommendation',
      description: 'Fetch one recommendation (recommender.recommendations.get).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${RECOMMENDER}/${resourcePath(input.name, 'name')}`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_recommender_get_recommendation', fetchFn);
      },
    },
    {
      name: 'google_recommender_list_insights',
      service: 'recommender',
      title: 'List Insights',
      description: 'List Recommender insights for an insight type (recommender.insights.list).',
      inputSchema: z.object({ parent: z.string().min(1), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(RECOMMENDER, `/${resourcePath(input.parent, 'parent')}/insights`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_recommender_list_insights', fetchFn);
      },
    },
    // --- Cloud Asset Inventory -------------------------------------------------
    {
      name: 'google_cloudasset_search_all_resources',
      service: 'cloud_asset',
      title: 'Search All Cloud Resources',
      description: 'Search resources across a scope (cloudasset.searchAllResources). The natural backend for asset auditing.',
      inputSchema: z.object({
        scope: z.string().min(1).describe('organizations/{org} or projects/{p}.'),
        query: z.string().optional(), assetTypes: z.array(z.string()).optional(),
        pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional(),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(ASSET, `/${resourcePath(input.scope, 'scope')}:searchAllResources`, {
          query: input.query, assetTypes: input.assetTypes?.join(','), pageSize: input.pageSize, pageToken: input.pageToken,
        });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_cloudasset_search_all_resources', fetchFn);
      },
    },
    {
      name: 'google_cloudasset_search_all_iam_policies',
      service: 'cloud_asset',
      title: 'Search All IAM Policies',
      description: 'Search IAM policies across a scope (cloudasset.searchAllIamPolicies).',
      inputSchema: z.object({
        scope: z.string().min(1), query: z.string().optional(),
        pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional(),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(ASSET, `/${resourcePath(input.scope, 'scope')}:searchAllIamPolicies`, { query: input.query, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_cloudasset_search_all_iam_policies', fetchFn);
      },
    },
    {
      name: 'google_cloudasset_analyze_iam_policy',
      service: 'cloud_asset',
      title: 'Analyze IAM Policy',
      description: 'Explain effective access for a principal on a resource (cloudasset.analyzeIamPolicy).',
      inputSchema: z.object({
        scope: z.string().min(1),
        identity: z.string().min(1).describe('Principal, e.g. user:alice@example.com.'),
        resource: z.string().min(1).describe('Full resource name to analyze.'),
        permissions: z.array(z.string()).optional(),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(ASSET, `/${resourcePath(input.scope, 'scope')}:analyzeIamPolicy`, {
          'analysisQuery.identitySelector.identity': input.identity,
          'analysisQuery.resourceSelector.fullResourceName': input.resource,
          'analysisQuery.accessSelector.permissions': input.permissions?.join(','),
        });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_cloudasset_analyze_iam_policy', fetchFn);
      },
    },
    // --- Service Health --------------------------------------------------------
    {
      name: 'google_servicehealth_list_events',
      service: 'service_health',
      title: 'List Service Health Events',
      description: 'List incidents/maintenance events for a project (servicehealth.projects.locations.events.list).',
      inputSchema: z.object({ parent: z.string().min(1).describe('projects/{p}/locations/global.'), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [SERVICE_HEALTH_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SERVICE_HEALTH_READ]);
        const url = queryUrl(SERVICEHEALTH, `/${resourcePath(input.parent, 'parent')}/events`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_servicehealth_list_events', fetchFn);
      },
    },
    {
      name: 'google_servicehealth_list_impacts',
      service: 'service_health',
      title: 'List Service Health Impacts',
      description: 'List the resources impacted by service health events (servicehealth.projects.locations.impacts.list).',
      inputSchema: z.object({ parent: z.string().min(1), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [SERVICE_HEALTH_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SERVICE_HEALTH_READ]);
        const url = queryUrl(SERVICEHEALTH, `/${resourcePath(input.parent, 'parent')}/impacts`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_servicehealth_list_impacts', fetchFn);
      },
    },
    {
      name: 'google_servicehealth_get_location_status',
      service: 'service_health',
      title: 'Get Service Health Status',
      description: 'Get the overall service health status for a project location (servicehealth.projects.locations.getStatus).',
      inputSchema: z.object({ name: z.string().min(1).describe('projects/{p}/locations/global.') }),
      requiredScopes: [SERVICE_HEALTH_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SERVICE_HEALTH_READ]);
        return await restCall(`${SERVICEHEALTH}/${resourcePath(input.name, 'name')}`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_servicehealth_get_location_status', fetchFn);
      },
    },
    {
      name: 'google_servicehealth_list_organization_events',
      service: 'service_health',
      title: 'List Org Service Health Events',
      description: 'List service health events across an organization (servicehealth.organizations.locations.organizationEvents.list).',
      inputSchema: z.object({ parent: z.string().min(1), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [SERVICE_HEALTH_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SERVICE_HEALTH_READ]);
        const url = queryUrl(SERVICEHEALTH, `/${resourcePath(input.parent, 'parent')}/organizationEvents`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_servicehealth_list_organization_events', fetchFn);
      },
    },
  ],
};
