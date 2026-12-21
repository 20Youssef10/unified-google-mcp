import { google } from 'googleapis';
import { z } from 'zod';
const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
/**
 * v0.4.0 Workspace Admin suite (read-heavy by design):
 * - Admin SDK Directory API: users, org units, groups (domain inventory)
 * - Admin SDK Reports API: audit activities and usage reports
 * - Google Vault API: matters and exports inventory
 * Read-only posture keeps PII exposure deliberate and auditable.
 */
export const workspaceAdminModule = {
    id: 'workspace:admin',
    category: 'workspace',
    displayName: 'Workspace Admin SDK (Directory, Reports) & Google Vault',
    mode: 'hybrid',
    requiredScopes: [
        'https://www.googleapis.com/auth/admin.directory.user.readonly',
        'https://www.googleapis.com/auth/admin.directory.orgunit.readonly',
        'https://www.googleapis.com/auth/admin.directory.group.readonly',
    ],
    tools: [
        // --- Admin SDK Directory ------------------------------------------------------
        {
            name: 'google_admin_list_users',
            service: 'admin_directory',
            title: 'List Domain Users (Admin)',
            description: 'List Workspace domain users (read-only, requires an admin-authorized account): names, suspended state, org unit.',
            inputSchema: z.object({
                domain: z.string().optional().describe('Primary domain; omit to use the customer of the authenticated admin.'),
                query: z.string().optional().describe('Directory query, e.g. isAdmin=true, orgUnitPath=/Engineering isSuspended=false.'),
                maxResults: z.number().int().min(1).max(500).default(50),
                pageToken: z.string().optional(),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/admin.directory.user.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/admin.directory.user.readonly']);
                const directory = google.admin({ version: 'directory_v1', auth: auth });
                const res = await directory.users.list({
                    ...(input.domain ? { domain: input.domain } : { customer: 'my_customer' }),
                    ...(input.query ? { query: input.query } : {}),
                    maxResults: input.maxResults,
                    pageToken: input.pageToken,
                    viewType: 'admin_view',
                }, { signal: ctx.abortSignal });
                return {
                    users: res.data.users ?? [],
                    nextPageToken: res.data.nextPageToken ?? undefined,
                };
            },
        },
        {
            name: 'google_admin_get_user',
            service: 'admin_directory',
            title: 'Get Domain User (Admin)',
            description: 'Fetch one domain user\u0027s directory profile (primary email, org unit, aliases).',
            inputSchema: z.object({
                userKey: z.string().min(3).describe('User primary email or immutable id.'),
                projection: z.enum(['basic', 'full']).default('basic'),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/admin.directory.user.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/admin.directory.user.readonly']);
                const directory = google.admin({ version: 'directory_v1', auth: auth });
                const res = await directory.users.get({ userKey: input.userKey, projection: input.projection }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_admin_list_org_units',
            service: 'admin_directory',
            title: 'List Org Units (Admin)',
            description: 'List the Workspace org unit hierarchy.',
            inputSchema: z.object({ orgUnitPath: z.string().default('/') }),
            requiredScopes: ['https://www.googleapis.com/auth/admin.directory.orgunit.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/admin.directory.orgunit.readonly']);
                const directory = google.admin({ version: 'directory_v1', auth: auth });
                const res = await directory.orgunits.list({ customerId: 'my_customer', orgUnitPath: input.orgUnitPath }, { signal: ctx.abortSignal });
                return { organizationUnits: res.data.organizationUnits ?? [] };
            },
        },
        {
            name: 'google_admin_list_groups',
            service: 'admin_directory',
            title: 'List Domain Groups (Admin)',
            description: 'List Workspace domain groups with member counts and admin-managed membership.',
            inputSchema: z.object({
                domain: z.string().optional(),
                query: z.string().optional().describe('Group query, e.g. name:engineering.'),
                maxResults: z.number().int().min(1).max(200).default(50),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/admin.directory.group.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/admin.directory.group.readonly']);
                const directory = google.admin({ version: 'directory_v1', auth: auth });
                const res = await directory.groups.list({
                    ...(input.domain ? { domain: input.domain } : { customer: 'my_customer' }),
                    ...(input.query ? { query: input.query } : {}),
                    maxResults: input.maxResults,
                }, { signal: ctx.abortSignal });
                return { groups: res.data.groups ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        // --- Admin SDK Reports -----------------------------------------------------------
        {
            name: 'google_admin_list_audit_activities',
            service: 'admin_reports',
            title: 'List Admin Audit Activities',
            description: 'List audit log activities (user actions: logins, Drive/Gmail/GCAL admin events) from the Admin Reports API.',
            inputSchema: z.object({
                applicationName: z
                    .enum(['admin', 'calendar', 'drive', 'login', 'groups', 'mobile', 'rules', 'saml', 'token', 'chat', 'meet'])
                    .default('admin'),
                userKey: z.string().default('all').describe('"all" for all users, or a user email.'),
                startTime: z.string().datetime().optional(),
                maxResults: z.number().int().min(1).max(1000).default(50),
                pageToken: z.string().optional(),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/admin.reports.audit.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/admin.reports.audit.readonly']);
                const reports = google.admin({ version: 'reports_v1', auth: auth });
                const res = await reports.activities.list({
                    userKey: input.userKey,
                    applicationName: input.applicationName,
                    maxResults: input.maxResults,
                    pageToken: input.pageToken,
                    ...(input.startTime ? { startTime: input.startTime } : {}),
                }, { signal: ctx.abortSignal });
                return { items: res.data.items ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_admin_get_customer_usage_report',
            service: 'admin_reports',
            title: 'Get Customer Usage Report',
            description: 'Fetch the domain usage report (per-user app usage counts) for a date.',
            inputSchema: z.object({
                date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Report date in yyyy-mm-dd (up to 180 days back).'),
                parameters: z.string().optional().describe('Comma-separated metrics, e.g. accounts:is_2sv_enrolled,gmail:num_emails_received.'),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/admin.reports.usage.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/admin.reports.usage.readonly']);
                const reports = google.admin({ version: 'reports_v1', auth: auth });
                const res = await reports.customerUsageReports.get({ date: input.date, parameters: input.parameters }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Google Vault ---------------------------------------------------------------------
        {
            name: 'google_vault_list_matters',
            service: 'google_vault',
            title: 'List Vault Matters',
            description: 'List Google Vault eDiscovery matters (name, state, description).',
            inputSchema: z.object({ pageSize: z.number().int().min(1).max(100).default(25) }),
            requiredScopes: ['https://www.googleapis.com/auth/ediscovery.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/ediscovery.readonly']);
                const vault = google.vault({ version: 'v1', auth: auth });
                const res = await vault.matters.list({ pageSize: input.pageSize, view: 'BASIC' }, { signal: ctx.abortSignal });
                return { matters: res.data.matters ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_vault_get_matter',
            service: 'google_vault',
            title: 'Get Vault Matter',
            description: 'Fetch one Vault matter detail (org info, matter state).',
            inputSchema: z.object({ matterId: z.string().min(1) }),
            requiredScopes: ['https://www.googleapis.com/auth/ediscovery.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/ediscovery.readonly']);
                const vault = google.vault({ version: 'v1', auth: auth });
                const res = await vault.matters.get({ matterId: input.matterId, view: 'BASIC' }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_vault_list_exports',
            service: 'google_vault',
            title: 'List Vault Exports',
            description: 'List exports under a Vault matter (status, export statistics, sinks).',
            inputSchema: z.object({ matterId: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(25) }),
            requiredScopes: ['https://www.googleapis.com/auth/ediscovery.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/ediscovery.readonly']);
                const vault = google.vault({ version: 'v1', auth: auth });
                const res = await vault.matters.exports.list({ matterId: input.matterId, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { exports: res.data.exports ?? [] };
            },
        },
    ],
};
/**
 * Google Classroom API (v1) — read-oriented course inventory for education
 * workflows. Requires an account with domain (faculty) access.
 */
export const classroomModule = {
    id: 'workspace:classroom',
    category: 'workspace',
    displayName: 'Google Classroom',
    mode: 'hybrid',
    requiredScopes: [
        'https://www.googleapis.com/auth/classroom.courses.readonly',
        'https://www.googleapis.com/auth/classroom.coursework.students.readonly',
    ],
    tools: [
        {
            name: 'google_classroom_list_courses',
            service: 'classroom',
            title: 'List Classroom Courses',
            description: 'List the Classroom courses visible to the account (name, section, state, teachers).',
            inputSchema: z.object({
                teacherId: z.string().optional().describe('Restrict to courses where this user teaches; "me" = the authenticated user.'),
                studentId: z.string().optional().describe('Restrict to courses where this user studies; "me" = the authenticated user.'),
                pageSize: z.number().int().min(1).max(100).default(25),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.courses.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.courses.readonly']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                const res = await classroom.courses.list({
                    pageSize: input.pageSize,
                    ...(input.teacherId ? { teacherId: input.teacherId } : {}),
                    ...(input.studentId ? { studentId: input.studentId } : {}),
                }, { signal: ctx.abortSignal });
                return { courses: res.data.courses ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_classroom_get_course',
            service: 'classroom',
            title: 'Get Classroom Course',
            description: 'Fetch one course detail (owner, calendar, enrollment code).',
            inputSchema: z.object({ courseId: z.string().min(1) }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.courses.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.courses.readonly']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                const res = await classroom.courses.get({ id: input.courseId }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_classroom_list_course_work',
            service: 'classroom',
            title: 'List Course Work',
            description: 'List assignments/questions in a course with due dates and max points.',
            inputSchema: z.object({ courseId: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(25) }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.coursework.students.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.coursework.students.readonly']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                const res = await classroom.courses.courseWork.list({ courseId: input.courseId, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { courseWork: res.data.courseWork ?? [] };
            },
        },
        {
            name: 'google_classroom_list_announcements',
            service: 'classroom',
            title: 'List Course Announcements',
            description: 'List announcements posted in a course. Untrusted content.',
            inputSchema: z.object({ courseId: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(25) }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.announcements.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.announcements.readonly']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                const res = await classroom.courses.announcements.list({ courseId: input.courseId, pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { announcements: res.data.announcements ?? [] };
            },
        },
    ],
};
void CLOUD_PLATFORM_RO;
//# sourceMappingURL=admin-suite.js.map