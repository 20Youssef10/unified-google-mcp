import { z } from 'zod';
import type { AnyToolDefinition } from '../types.js';
import { ADWORDS, customerId, oauthHeaders, requestJson, tool } from './platform-helpers.js';

/** Google Ads API v26 GAQL reporting tool. */
export function createGoogleAdsTools(fetchImpl: typeof fetch): AnyToolDefinition[] {
  return [
      // ---------- Google Ads API v26 ----------
      tool((f) => ({
        name: 'google_ads_search',
        service: 'google_ads',
        title: 'Search Google Ads (GAQL)',
        description: '[write] Run a Google Ads Query Language (GAQL) report via googleads.googleapis.com/v26/customers/{customerId}/googleAds:search. Requires the adwords OAuth scope and, when accessing through a manager account, loginCustomerId. Developer tokens were sunset on 2026-09-09 and are ignored by the API. Billable/quota-consuming POST classified write so READ_ONLY never incurs spend.',
        inputSchema: z.object({
          customerId: z.string().min(10).max(12).describe('10–12 digit customer ID without hyphens.'),
          query: z.string().min(1).max(32_000).describe('GAQL SELECT query.'),
          loginCustomerId: z.string().min(10).max(12).optional().describe('Manager customer ID without hyphens (sets login-customer-id header).'),
          pageToken: z.string().optional(),
          pageSize: z.number().int().min(1).max(10_000).optional(),
          validateOnly: z.boolean().optional(),
        }),
        requiredScopes: [ADWORDS],
        riskLevel: 'write',
        billable: true,
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const id = customerId(input.customerId);
          const headers = await oauthHeaders(ctx, [ADWORDS], 'google_ads_search', input.loginCustomerId ? { 'login-customer-id': customerId(input.loginCustomerId) } : {});
          return requestJson(
            `https://googleads.googleapis.com/v26/customers/${id}/googleAds:search`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                query: input.query,
                ...(input.pageToken ? { pageToken: input.pageToken } : {}),
                ...(input.pageSize ? { pageSize: input.pageSize } : {}),
                ...(input.validateOnly ? { validateOnly: true } : {}),
              }),
            },
            ctx,
            'google_ads_search',
            f,
          );
        },
      }), fetchImpl),
  ];
}
