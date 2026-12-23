import { z } from 'zod';
import { bearerHeaders, queryUrl, resourcePath, restCall } from '../rest-helpers.js';
import type { IntegrationModule } from '../types.js';

/**
 * P1 #10 — Analytics & marketing breadth.
 *
 * YouTube Analytics reports, GA4 Admin CRUD, Search Console sitemap/URL
 * inspection management and Gmail Postmaster Tools domain reputation. All
 * shapes verified against live Discovery documents fetched 2026-12-21
 * (youtubeAnalytics v2, analyticsadmin v1beta, searchconsole v1,
 * gmailpostmastertools v2).
 *
 * Scope note: every API here accepts write-capable scopes (e.g. `webmasters`,
 * `analytics.edit`, `postmaster`) even for queries, so read-shaped tools are
 * classified `write` where no read-only variant is accepted by the method.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const YT_ANALYTICS_READ = 'https://www.googleapis.com/auth/yt-analytics.readonly';
const ANALYTICS_READ = 'https://www.googleapis.com/auth/analytics.readonly';
const ANALYTICS_EDIT = 'https://www.googleapis.com/auth/analytics.edit';
const WEBMASTERS = 'https://www.googleapis.com/auth/webmasters';
const WEBMASTERS_READ = 'https://www.googleapis.com/auth/webmasters.readonly';
const POSTMASTER = 'https://www.googleapis.com/auth/postmaster';
const POSTMASTER_TRAFFIC_READ = 'https://www.googleapis.com/auth/postmaster.traffic.readonly';

const YT = 'https://youtubeanalytics.googleapis.com/v2';
const GA4 = 'https://analyticsadmin.googleapis.com/v1beta';
const SC = 'https://searchconsole.googleapis.com';
const PM = 'https://gmailpostmastertools.googleapis.com/v2';

export const analyticsBreadthModule: IntegrationModule = {
  id: 'services:analytics-breadth',
  category: 'services',
  displayName: 'Analytics & Marketing Breadth (YT Analytics, GA4 Admin, Search Console, Postmaster)',
  mode: 'direct_rest',
  requiredScopes: [CLOUD_PLATFORM, YT_ANALYTICS_READ, ANALYTICS_READ, ANALYTICS_EDIT, WEBMASTERS, WEBMASTERS_READ, POSTMASTER, POSTMASTER_TRAFFIC_READ],
  tools: [
    // --- YouTube Analytics ----------------------------------------------------
    {
      name: 'google_youtube_analytics_query',
      service: 'youtube_analytics',
      title: 'Query YouTube Analytics',
      description: 'Query views / watch time / revenue per video (youtubeAnalytics.reports.query).',
      inputSchema: z.object({
        ids: z.string().min(1).describe('Channel id, e.g. channel://UC....'),
        metrics: z.string().min(1).describe('Comma-separated metrics, e.g. views,estimatedMinutesWatched.'),
        startDate: z.string().min(1), endDate: z.string().min(1),
        dimensions: z.string().optional(), filters: z.string().optional(), sort: z.string().optional(),
        maxResults: z.number().int().min(1).max(1000).default(100),
      }),
      requiredScopes: [YT_ANALYTICS_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([YT_ANALYTICS_READ]);
        const url = queryUrl(YT, '/reports', {
          ids: input.ids, metrics: input.metrics, startDate: input.startDate, endDate: input.endDate,
          dimensions: input.dimensions, filters: input.filters, sort: input.sort, maxResults: input.maxResults,
        });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_youtube_analytics_query', fetchFn);
      },
    },
    // --- GA4 Admin ------------------------------------------------------------
    {
      name: 'google_analytics_create_property',
      service: 'analytics_admin',
      title: 'Create GA4 Property',
      description: 'Create a GA4 property (analyticsadmin.properties.create).',
      inputSchema: z.object({ account: z.string().min(1).describe('accounts/{id}.'), displayName: z.string().min(1), timeZone: z.string().default('Etc/UTC'), currencyCode: z.string().default('USD') }),
      requiredScopes: [ANALYTICS_EDIT],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ANALYTICS_EDIT]);
        const body = { displayName: input.displayName, timeZone: input.timeZone, currencyCode: input.currencyCode };
        return await restCall(`${GA4}/properties`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_analytics_create_property', fetchFn);
      },
    },
    {
      name: 'google_analytics_get_property',
      service: 'analytics_admin',
      title: 'Get GA4 Property',
      description: 'Fetch a GA4 property (analyticsadmin.properties.get).',
      inputSchema: z.object({ name: z.string().min(1).describe('properties/{id}.') }),
      requiredScopes: [ANALYTICS_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ANALYTICS_READ]);
        return await restCall(`${GA4}/${resourcePath(input.name, 'name')}`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_analytics_get_property', fetchFn);
      },
    },
    {
      name: 'google_analytics_update_property',
      service: 'analytics_admin',
      title: 'Update GA4 Property',
      description: 'Patch a GA4 property (analyticsadmin.properties.patch).',
      inputSchema: z.object({ name: z.string().min(1), updateMask: z.string().min(1), displayName: z.string().optional(), timeZone: z.string().optional() }),
      requiredScopes: [ANALYTICS_EDIT],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ANALYTICS_EDIT]);
        const url = queryUrl(GA4, `/${resourcePath(input.name, 'name')}`, { updateMask: input.updateMask });
        const body: Record<string, unknown> = {};
        if (input.displayName) body.displayName = input.displayName;
        if (input.timeZone) body.timeZone = input.timeZone;
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_analytics_update_property', fetchFn);
      },
    },
    {
      name: 'google_analytics_list_data_streams',
      service: 'analytics_admin',
      title: 'List GA4 Data Streams',
      description: 'List data streams for a property (analyticsadmin.dataStreams.list).',
      inputSchema: z.object({ parent: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [ANALYTICS_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ANALYTICS_READ]);
        const url = queryUrl(GA4, `/${resourcePath(input.parent, 'parent')}/dataStreams`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_analytics_list_data_streams', fetchFn);
      },
    },
    {
      name: 'google_analytics_list_custom_dimensions',
      service: 'analytics_admin',
      title: 'List GA4 Custom Dimensions',
      description: 'List custom dimensions for a property (analyticsadmin.customDimensions.list).',
      inputSchema: z.object({ parent: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [ANALYTICS_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ANALYTICS_READ]);
        const url = queryUrl(GA4, `/${resourcePath(input.parent, 'parent')}/customDimensions`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_analytics_list_custom_dimensions', fetchFn);
      },
    },
    {
      name: 'google_analytics_list_conversion_events',
      service: 'analytics_admin',
      title: 'List GA4 Conversion Events',
      description: 'List conversion events for a property (analyticsadmin.conversionEvents.list).',
      inputSchema: z.object({ parent: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [ANALYTICS_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ANALYTICS_READ]);
        const url = queryUrl(GA4, `/${resourcePath(input.parent, 'parent')}/conversionEvents`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_analytics_list_conversion_events', fetchFn);
      },
    },
    // --- Search Console -------------------------------------------------------
    {
      name: 'google_searchconsole_add_site',
      service: 'search_console',
      title: 'Add Search Console Site',
      description: 'Add a site property (searchconsole.sites.add).',
      inputSchema: z.object({ siteUrl: z.string().min(1).describe('e.g. https://example.com/ or sc-domain:example.com.') }),
      requiredScopes: [WEBMASTERS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([WEBMASTERS]);
        return await restCall(`${SC}/webmasters/v3/sites/${encodeURIComponent(input.siteUrl)}`, { method: 'PUT', headers: await bearerHeaders(auth) }, ctx, 'google_searchconsole_add_site', fetchFn);
      },
    },
    {
      name: 'google_searchconsole_delete_site',
      service: 'search_console',
      title: 'Delete Search Console Site',
      description: 'Remove a site property (searchconsole.sites.delete).',
      inputSchema: z.object({ siteUrl: z.string().min(1) }),
      requiredScopes: [WEBMASTERS],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([WEBMASTERS]);
        await restCall(`${SC}/webmasters/v3/sites/${encodeURIComponent(input.siteUrl)}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_searchconsole_delete_site', fetchFn);
        return { deleted: input.siteUrl };
      },
    },
    {
      name: 'google_searchconsole_list_sitemaps',
      service: 'search_console',
      title: 'List Search Console Sitemaps',
      description: 'List submitted sitemaps (searchconsole.sitemaps.list).',
      inputSchema: z.object({ siteUrl: z.string().min(1), sitemapIndex: z.string().optional() }),
      requiredScopes: [WEBMASTERS_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([WEBMASTERS_READ]);
        const url = queryUrl(SC, `/webmasters/v3/sites/${encodeURIComponent(input.siteUrl)}/sitemaps`, { sitemapIndex: input.sitemapIndex });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_searchconsole_list_sitemaps', fetchFn);
      },
    },
    {
      name: 'google_searchconsole_submit_sitemap',
      service: 'search_console',
      title: 'Submit Sitemap',
      description: 'Submit a sitemap (searchconsole.sitemaps.submit).',
      inputSchema: z.object({ siteUrl: z.string().min(1), feedpath: z.string().min(1).describe('Sitemap URL, e.g. https://example.com/sitemap.xml.') }),
      requiredScopes: [WEBMASTERS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([WEBMASTERS]);
        const url = `${SC}/webmasters/v3/sites/${encodeURIComponent(input.siteUrl)}/sitemaps/${encodeURIComponent(input.feedpath)}`;
        return await restCall(url, { method: 'PUT', headers: await bearerHeaders(auth) }, ctx, 'google_searchconsole_submit_sitemap', fetchFn);
      },
    },
    {
      name: 'google_searchconsole_delete_sitemap',
      service: 'search_console',
      title: 'Delete Sitemap',
      description: 'Delete a submitted sitemap (searchconsole.sitemaps.delete).',
      inputSchema: z.object({ siteUrl: z.string().min(1), feedpath: z.string().min(1) }),
      requiredScopes: [WEBMASTERS],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([WEBMASTERS]);
        const url = `${SC}/webmasters/v3/sites/${encodeURIComponent(input.siteUrl)}/sitemaps/${encodeURIComponent(input.feedpath)}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_searchconsole_delete_sitemap', fetchFn);
        return { deleted: input.feedpath };
      },
    },
    {
      name: 'google_searchconsole_inspect_url',
      service: 'search_console',
      title: 'Inspect URL Indexing',
      description: 'Inspect a URL\'s index status (searchconsole.urlInspection.index.inspect).',
      inputSchema: z.object({ siteUrl: z.string().min(1), inspectionUrl: z.string().url(), languageCode: z.string().default('en-US') }),
      requiredScopes: [WEBMASTERS_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([WEBMASTERS_READ]);
        const body = { siteUrl: input.siteUrl, inspectionUrl: input.inspectionUrl, languageCode: input.languageCode };
        return await restCall(`${SC}/v1/urlInspection/index:inspect`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_searchconsole_inspect_url', fetchFn);
      },
    },
    // --- Postmaster Tools -----------------------------------------------------
    {
      name: 'google_postmaster_list_domains',
      service: 'postmaster',
      title: 'List Postmaster Domains',
      description: 'List domains registered in Gmail Postmaster Tools (postmaster.domains.list).',
      inputSchema: z.object({ pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [POSTMASTER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([POSTMASTER]);
        const url = queryUrl(PM, '/domains', { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_postmaster_list_domains', fetchFn);
      },
    },
    {
      name: 'google_postmaster_query_domain_stats',
      service: 'postmaster',
      title: 'Query Domain Reputation Stats',
      description: 'Query delivery / spam-rate stats for a domain (postmaster.domains.domainStats.query).',
      inputSchema: z.object({
        domain: z.string().min(1).describe('domains/{domain}.'),
        startTime: z.string().min(1).describe('RFC3339 start.'), endTime: z.string().min(1).describe('RFC3339 end.'),
      }),
      requiredScopes: [POSTMASTER_TRAFFIC_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([POSTMASTER_TRAFFIC_READ]);
        const body = { startTime: input.startTime, endTime: input.endTime };
        return await restCall(
          `${PM}/${resourcePath(input.domain, 'domain')}/domainStats:query`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_postmaster_query_domain_stats',
          fetchFn,
        );
      },
    },
    {
      name: 'google_postmaster_get_compliance_status',
      service: 'postmaster',
      title: 'Get Domain Compliance Status',
      description: 'Check a domain\'s Gmail sender compliance (postmaster.domains.getComplianceStatus).',
      inputSchema: z.object({ domain: z.string().min(1) }),
      requiredScopes: [POSTMASTER_TRAFFIC_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([POSTMASTER_TRAFFIC_READ]);
        return await restCall(`${PM}/${resourcePath(input.domain, 'domain')}/getComplianceStatus`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_postmaster_get_compliance_status', fetchFn);
      },
    },
  ],
};
