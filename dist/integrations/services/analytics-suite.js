import { google } from 'googleapis';
import { z } from 'zod';
/**
 * v0.4.0 Analytics & Web/Search measurement suite:
 * - Google Analytics (GA4) Data API run_report and Admin API account inventory
 * - Google Search Console: sites + search analytics query
 */
export const analyticsModule = {
    id: 'analytics:ga4',
    category: 'services',
    displayName: 'Google Analytics (GA4) & Search Console',
    mode: 'hybrid',
    requiredScopes: ['https://www.googleapis.com/auth/analytics.readonly'],
    tools: [
        {
            name: 'google_analytics_run_report',
            service: 'ga4',
            title: 'Run GA4 Report',
            description: 'Run a GA4 Data API report (dimensions, metrics, date range, up to 250 rows).',
            inputSchema: z.object({
                propertyId: z.string().min(3).describe('GA4 property id (digits only).'),
                dateRanges: z
                    .array(z.object({
                    startDate: z.string().min(4).describe('YYYY-MM-DD or "today"/"7daysAgo"/"yesterday".'),
                    endDate: z.string().min(4).describe('YYYY-MM-DD or "today".'),
                }))
                    .min(1)
                    .max(2),
                dimensions: z.array(z.string().min(1)).max(9).default(['date']).describe('Dimension names, e.g. date, country, sessionSource, pagePath.'),
                metrics: z.array(z.string().min(1)).max(10).default(['activeUsers', 'sessions']).describe('Metric names, e.g. activeUsers, sessions, screenPageViews.'),
                dimensionFilter: z
                    .object({
                    dimension: z.string(),
                    matchType: z.enum(['EXACT', 'BEGINS_WITH', 'CONTAINS']).default('EXACT'),
                    value: z.string(),
                })
                    .optional(),
                limit: z.number().int().min(1).max(250).default(50),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/analytics.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/analytics.readonly']);
                const dataApi = google.analyticsdata({ version: 'v1beta', auth: auth });
                const requestBody = {
                    dateRanges: input.dateRanges,
                    dimensions: input.dimensions.map((name) => ({ name })),
                    metrics: input.metrics.map((name) => ({ name })),
                    limit: input.limit,
                };
                if (input.dimensionFilter) {
                    requestBody.dimensionFilter = {
                        filter: {
                            fieldName: input.dimensionFilter.dimension,
                            stringFilter: {
                                matchType: input.dimensionFilter.matchType,
                                value: input.dimensionFilter.value,
                            },
                        },
                    };
                }
                const res = await dataApi.properties.runReport({ property: `properties/${input.propertyId}`, requestBody }, { signal: ctx.abortSignal });
                const rows = (res.data.rows ?? []).map((row) => {
                    const record = {};
                    (row.dimensionValues ?? []).forEach((v, i) => {
                        record[`d_${input.dimensions[i] ?? `dim${i}`}`] = v.value ?? '';
                    });
                    (row.metricValues ?? []).forEach((v, i) => {
                        record[`m_${input.metrics[i] ?? `met${i}`}`] = v.value ?? '';
                    });
                    return record;
                });
                return { rowCount: rows.length, dimensionHeaders: input.dimensions, metricHeaders: input.metrics, rows };
            },
        },
        {
            name: 'google_analytics_list_accounts',
            service: 'ga4',
            title: 'List GA4 Accounts',
            description: 'List Google Analytics admin accounts and their GA4 properties (the property inventory used for reports).',
            inputSchema: z.object({ pageSize: z.number().int().min(1).max(200).default(50) }),
            requiredScopes: ['https://www.googleapis.com/auth/analytics.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/analytics.readonly']);
                const adminApi = google.analyticsadmin({ version: 'v1beta', auth: auth });
                const res = await adminApi.accounts.list({ pageSize: input.pageSize, showDeleted: false }, { signal: ctx.abortSignal });
                return { accounts: res.data.accounts ?? [] };
            },
        },
        {
            name: 'google_analytics_list_properties',
            service: 'ga4',
            title: 'List GA4 Properties',
            description: 'List GA4 properties under a Google Analytics account.',
            inputSchema: z.object({ account: z.string().min(1).describe('Account id (digits only) or full accounts/123 resource name.') }),
            requiredScopes: ['https://www.googleapis.com/auth/analytics.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/analytics.readonly']);
                const adminApi = google.analyticsadmin({ version: 'v1beta', auth: auth });
                const parent = input.account.includes('/') ? input.account : `accounts/${input.account}`;
                const res = await adminApi.properties.list({ filter: `parent:${parent}`, pageSize: 200, showDeleted: false }, { signal: ctx.abortSignal });
                return { properties: res.data.properties ?? [] };
            },
        },
        // --- Search Console ------------------------------------------------------------------
        {
            name: 'google_searchconsole_list_sites',
            service: 'search_console',
            title: 'List Search Console Sites',
            description: 'List Search Console sites the account can query (permission level).',
            inputSchema: z.object({}),
            requiredScopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(_input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/webmasters.readonly']);
                const sc = google.searchconsole({ version: 'v1', auth: auth });
                const res = await sc.sites.list({}, { signal: ctx.abortSignal });
                return { siteEntry: res.data.siteEntry ?? [] };
            },
        },
        {
            name: 'google_searchconsole_query',
            service: 'search_console',
            title: 'Query Search Analytics',
            description: 'Query Search Console performance data: clicks, impressions, position by page/query/country/device.',
            inputSchema: z.object({
                siteUrl: z.string().min(4).describe('Site URL as registered in Search Console, e.g. sc-domain:example.com or https://example.com/.'),
                startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
                dimensions: z.array(z.enum(['query', 'page', 'country', 'device', 'date'])).min(1).max(3).default(['query', 'page']),
                rowLimit: z.number().int().min(1).max(5000).default(50),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/webmasters.readonly']);
                const sc = google.searchconsole({ version: 'v1', auth: auth });
                const res = await sc.searchanalytics.query({
                    siteUrl: input.siteUrl,
                    requestBody: {
                        startDate: input.startDate,
                        endDate: input.endDate,
                        dimensions: input.dimensions,
                        rowLimit: input.rowLimit,
                    },
                }, { signal: ctx.abortSignal });
                return { rows: res.data.rows ?? [] };
            },
        },
    ],
};
//# sourceMappingURL=analytics-suite.js.map