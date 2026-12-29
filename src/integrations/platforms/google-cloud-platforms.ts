import { z } from 'zod';
import type { AnyToolDefinition } from '../types.js';
import { CLOUD_PLATFORM, CLOUD_PLATFORM_RO, modelArmorLocation, oauthHeaders, projectId, requestJson, tool } from './platform-helpers.js';

/** Google Cloud non-Discovery tools: Model Armor and Cloud Quotas. */
export function createCloudPlatformTools(fetchImpl: typeof fetch): AnyToolDefinition[] {
  return [
      // ---------- Cloud: Model Armor ----------
      tool((f) => ({
        name: 'google_model_armor_list_templates',
        service: 'model_armor',
        title: 'List Model Armor Templates',
        description: '[read] List Model Armor safety screening templates in a Google Cloud project/location.',
        inputSchema: z.object({
          project: z.string().min(1),
          location: z.string().min(1).default('us-central1').describe('Model Armor location (regional .rep.googleapis.com endpoint is required).'),
          pageSize: z.number().int().min(1).max(100).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [CLOUD_PLATFORM_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://modelarmor.${modelArmorLocation(input.location)}.rep.googleapis.com/v1/projects/${encodeURIComponent(projectId(input.project))}/locations/${encodeURIComponent(modelArmorLocation(input.location))}/templates`);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM_RO], 'google_model_armor_list_templates') }, ctx, 'google_model_armor_list_templates', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_model_armor_sanitize_user_prompt',
        service: 'model_armor',
        title: 'Sanitise User Prompt with Model Armor',
        description: '[write] Screen a user prompt for prompt injection and sensitive data via modelarmor.<location>.rep.googleapis.com/v1/...:sanitizeUserPrompt (POST; requires cloud-platform scope and the regional Model Armor endpoint — the global host does not support sanitisation).',
        inputSchema: z.object({
          project: z.string().min(1),
          location: z.string().min(1).default('us-central1'),
          template: z.string().min(1),
          prompt: z.string().min(1).max(32_000),
        }),
        requiredScopes: [CLOUD_PLATFORM],
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(
            `https://modelarmor.${modelArmorLocation(input.location)}.rep.googleapis.com/v1/projects/${encodeURIComponent(projectId(input.project))}/locations/${encodeURIComponent(modelArmorLocation(input.location))}/templates/${encodeURIComponent(input.template)}:sanitizeUserPrompt`,
          );
          return requestJson(
            url,
            { method: 'POST', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM], 'google_model_armor_sanitize_user_prompt'), body: JSON.stringify({ userPrompt: { text: input.prompt } }) },
            ctx,
            'google_model_armor_sanitize_user_prompt',
            f,
          );
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_model_armor_sanitize_model_response',
        service: 'model_armor',
        title: 'Sanitise Model Response with Model Armor',
        description: '[write] Screen a model response for unsafe content and data leakage via modelarmor.<location>.rep.googleapis.com/v1/...:sanitizeModelResponse (POST; requires cloud-platform scope and the regional Model Armor endpoint).',
        inputSchema: z.object({
          project: z.string().min(1),
          location: z.string().min(1).default('us-central1'),
          template: z.string().min(1),
          response: z.string().min(1).max(32_000),
        }),
        requiredScopes: [CLOUD_PLATFORM],
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(
            `https://modelarmor.${modelArmorLocation(input.location)}.rep.googleapis.com/v1/projects/${encodeURIComponent(projectId(input.project))}/locations/${encodeURIComponent(modelArmorLocation(input.location))}/templates/${encodeURIComponent(input.template)}:sanitizeModelResponse`,
          );
          return requestJson(
            url,
            { method: 'POST', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM], 'google_model_armor_sanitize_model_response'), body: JSON.stringify({ modelResponse: { text: input.response } }) },
            ctx,
            'google_model_armor_sanitize_model_response',
            f,
          );
        },
      }), fetchImpl),

      // ---------- Cloud: Cloud Quotas ----------
      tool((f) => ({
        name: 'google_cloud_quotas_list_quota_infos',
        service: 'cloud_quotas',
        title: 'List Cloud Quota Infos',
        description: '[read] List quota metadata and current status for a Google Cloud service via cloudquotas.googleapis.com.',
        inputSchema: z.object({
          parent: z.string().regex(/^(projects|folders|organizations)\/[a-zA-Z0-9_-]+\/locations\/[a-z0-9-]+\/services\/[a-z0-9.-]+$/).describe('Full service parent, e.g. "projects/my-project/locations/global/services/compute.googleapis.com".'),
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [CLOUD_PLATFORM_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://cloudquotas.googleapis.com/v1/${input.parent}/quotaInfos`);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM_RO], 'google_cloud_quotas_list_quota_infos') }, ctx, 'google_cloud_quotas_list_quota_infos', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_cloud_quotas_list_quota_preferences',
        service: 'cloud_quotas',
        title: 'List Cloud Quota Preferences',
        description: '[read] List requested quota preferences (adjustment requests and their status) for a project, folder or organisation.',
        inputSchema: z.object({
          parent: z.string().regex(/^(projects|folders|organizations)\/[a-zA-Z0-9_-]+\/locations\/[a-z0-9-]+$/).describe('Full parent, e.g. "projects/my-project/locations/global".'),
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [CLOUD_PLATFORM_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://cloudquotas.googleapis.com/v1/${input.parent}/quotaPreferences`);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [CLOUD_PLATFORM_RO], 'google_cloud_quotas_list_quota_preferences') }, ctx, 'google_cloud_quotas_list_quota_preferences', f);
        },
      }), fetchImpl),
  ];
}
