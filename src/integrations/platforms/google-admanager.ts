import { z } from 'zod';
import type { AnyToolDefinition } from '../types.js';
import { ADMANAGER_RO, oauthHeaders, requestJson, tool } from './platform-helpers.js';

/** Google Ad Manager REST v1 tools. */
export function createAdManagerTools(fetchImpl: typeof fetch): AnyToolDefinition[] {
  return [
      // ---------- Google Ad Manager API v1 (GA 2026-12-08; SOAP deprecated) ----------
      tool((f) => ({
        name: 'google_admanager_list_networks',
        service: 'admanager',
        title: 'List Google Ad Manager Networks',
        description: '[read] List Google Ad Manager networks the authenticated user can access via Ad Manager REST v1 (admanager.readonly scope; SOAP API is deprecated in favour of this REST API).',
        inputSchema: z.object({
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [ADMANAGER_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL('https://admanager.googleapis.com/v1/networks');
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [ADMANAGER_RO], 'google_admanager_list_networks') }, ctx, 'google_admanager_list_networks', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_admanager_list_orders',
        service: 'admanager',
        title: 'List Ad Manager Orders',
        description: '[read] List orders in an Ad Manager network (v1/networks/{networkCode}/orders, admanager.readonly scope).',
        inputSchema: z.object({
          parent: z.string().regex(/^networks\/\d+$/).describe('Network resource parent, e.g. "networks/12345678".'),
          filter: z.string().max(1000).optional().describe('Ad Manager filter expression.'),
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [ADMANAGER_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://admanager.googleapis.com/v1/${input.parent}/orders`);
          if (input.filter) url.searchParams.set('filter', input.filter);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [ADMANAGER_RO], 'google_admanager_list_orders') }, ctx, 'google_admanager_list_orders', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_admanager_list_line_items',
        service: 'admanager',
        title: 'List Ad Manager Line Items',
        description: '[read] List line items in an Ad Manager network (v1/networks/{networkCode}/lineItems, admanager.readonly scope).',
        inputSchema: z.object({
          parent: z.string().regex(/^networks\/\d+$/),
          filter: z.string().max(1000).optional(),
          pageSize: z.number().int().min(1).max(200).optional(),
          pageToken: z.string().optional(),
        }),
        requiredScopes: [ADMANAGER_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://admanager.googleapis.com/v1/${input.parent}/lineItems`);
          if (input.filter) url.searchParams.set('filter', input.filter);
          if (input.pageSize) url.searchParams.set('pageSize', String(input.pageSize));
          if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
          return requestJson(url, { method: 'GET', headers: await oauthHeaders(ctx, [ADMANAGER_RO], 'google_admanager_list_line_items') }, ctx, 'google_admanager_list_line_items', f);
        },
      }), fetchImpl),
      tool((f) => ({
        name: 'google_admanager_run_report',
        service: 'admanager',
        title: 'Run Ad Manager Interactive Report',
        description: '[read] Run an Ad Manager Interactive Report via POST /v1/{name}:run using the read-only admanager.readonly OAuth scope (readOnlyHint=true). Requires a saved report resource name networks/<networkCode>/reports/<reportId>.',
        inputSchema: z.object({
          name: z.string().regex(/^networks\/\d+\/reports\/\d+$/).describe('Report resource name, e.g. "networks/12345678/reports/987654".'),
        }),
        requiredScopes: [ADMANAGER_RO],
        riskLevel: 'read',
        readOnlyHint: true,
        tier: 'extended',
        async handler(input, ctx) {
          const url = new URL(`https://admanager.googleapis.com/v1/${input.name}:run`);
          return requestJson(
            url,
            { method: 'POST', headers: await oauthHeaders(ctx, [ADMANAGER_RO], 'google_admanager_run_report'), body: '{}' },
            ctx,
            'google_admanager_run_report',
            f,
          );
        },
      }), fetchImpl),
  ];
}
