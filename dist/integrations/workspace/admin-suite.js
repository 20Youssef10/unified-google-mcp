import { google } from 'googleapis';
import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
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
 * Google Classroom API (v1) — course inventory plus the coursework and
 * student-submission write paths (create/update coursework, list/get/grade/
 * return submissions). Requires an account with domain (faculty) access.
 */
export const classroomModule = {
    id: 'workspace:classroom',
    category: 'workspace',
    displayName: 'Google Classroom',
    mode: 'hybrid',
    requiredScopes: [
        'https://www.googleapis.com/auth/classroom.courses.readonly',
        'https://www.googleapis.com/auth/classroom.coursework.students.readonly',
        'https://www.googleapis.com/auth/classroom.coursework.me',
        'https://www.googleapis.com/auth/classroom.coursework.students',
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
        {
            name: 'google_classroom_create_course_work',
            service: 'classroom',
            title: 'Create Course Work',
            description: 'Create an assignment, short-answer or multiple-choice question in a course (title, description, due date, max points).',
            inputSchema: z.object({
                courseId: z.string().min(1),
                title: z.string().min(1).max(1000),
                description: z.string().max(2000).optional(),
                workType: z.enum(['ASSIGNMENT', 'SHORT_ANSWER_QUESTION', 'MULTIPLE_CHOICE_QUESTION']).default('ASSIGNMENT'),
                state: z.enum(['PUBLISHED', 'DRAFT']).default('PUBLISHED'),
                maxPoints: z.number().int().min(0).max(1000).optional(),
                dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Due date, e.g. 2026-12-25.'),
                dueTimeHour: z.number().int().min(0).max(23).optional().describe('Due hour 0-23 UTC.'),
                dueTimeMinute: z.number().int().min(0).max(59).optional().describe('Due minute 0-59 UTC.'),
                assigneeMode: z.enum(['ALL_STUDENTS', 'INDIVIDUAL_STUDENTS']).optional(),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.coursework.me'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.coursework.me']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                const [dueYear, dueMonth, dueDay] = input.dueDate ? input.dueDate.split('-').map(Number) : undefined;
                const res = await classroom.courses.courseWork.create({
                    courseId: input.courseId,
                    requestBody: {
                        title: input.title,
                        ...(input.description ? { description: input.description } : {}),
                        workType: input.workType,
                        state: input.state,
                        ...(input.maxPoints !== undefined ? { maxPoints: input.maxPoints } : {}),
                        ...(input.dueDate
                            ? {
                                dueDate: { year: dueYear, month: dueMonth, day: dueDay },
                                ...(input.dueTimeHour !== undefined || input.dueTimeMinute !== undefined
                                    ? { dueTime: { hours: input.dueTimeHour ?? 0, minutes: input.dueTimeMinute ?? 0 } }
                                    : {}),
                            }
                            : {}),
                        ...(input.assigneeMode ? { assigneeMode: input.assigneeMode } : {}),
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_classroom_update_course_work',
            service: 'classroom',
            title: 'Update Course Work',
            description: 'Patch coursework fields (title, description, due date, state, points) with an explicit update mask.',
            inputSchema: z.object({
                courseId: z.string().min(1),
                courseWorkId: z.string().min(1),
                updateMask: z
                    .string()
                    .min(1)
                    .describe('Comma-separated fields to update, e.g. title,state,dueDate,maxPoints.'),
                title: z.string().min(1).max(1000).optional(),
                description: z.string().max(2000).optional(),
                state: z.enum(['PUBLISHED', 'DRAFT', 'DELETED']).optional(),
                maxPoints: z.number().int().min(0).max(1000).optional(),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.coursework.me'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.coursework.me']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                const res = await classroom.courses.courseWork.patch({
                    courseId: input.courseId,
                    id: input.courseWorkId,
                    updateMask: input.updateMask,
                    requestBody: {
                        ...(input.title ? { title: input.title } : {}),
                        ...(input.description ? { description: input.description } : {}),
                        ...(input.state ? { state: input.state } : {}),
                        ...(input.maxPoints !== undefined ? { maxPoints: input.maxPoints } : {}),
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_classroom_list_student_submissions',
            service: 'classroom',
            title: 'List Student Submissions',
            description: 'List student submissions for one coursework item (state, assigned/draft grade, late flag, attached Drive docs).',
            inputSchema: z.object({
                courseId: z.string().min(1),
                courseWorkId: z.string().min(1),
                userId: z.string().optional().describe('Filter to one student; omit for all submissions.'),
                pageSize: z.number().int().min(1).max(100).default(25),
                pageToken: z.string().optional(),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.coursework.students.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.coursework.students.readonly']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                const res = await classroom.courses.courseWork.studentSubmissions.list({
                    courseId: input.courseId,
                    courseWorkId: input.courseWorkId,
                    pageSize: input.pageSize,
                    ...(input.userId ? { userId: input.userId } : {}),
                    pageToken: input.pageToken,
                }, { signal: ctx.abortSignal });
                return { studentSubmissions: res.data.studentSubmissions ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
            },
        },
        {
            name: 'google_classroom_get_student_submission',
            service: 'classroom',
            title: 'Get Student Submission',
            description: 'Fetch one student submission detail (state history, grades, attachments).',
            inputSchema: z.object({
                courseId: z.string().min(1),
                courseWorkId: z.string().min(1),
                submissionId: z.string().min(1),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.coursework.students.readonly'],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.coursework.students.readonly']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                const res = await classroom.courses.courseWork.studentSubmissions.get({ courseId: input.courseId, courseWorkId: input.courseWorkId, id: input.submissionId }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_classroom_grade_submission',
            service: 'classroom',
            title: 'Grade Student Submission',
            description: 'Set the assigned grade (returned to the student) and/or draft grade (visible only to teachers) on a student submission.',
            inputSchema: z.object({
                courseId: z.string().min(1),
                courseWorkId: z.string().min(1),
                submissionId: z.string().min(1),
                assignedGrade: z.number().min(0).optional().describe('Final grade visible to the student.'),
                draftGrade: z.number().min(0).optional().describe('Draft grade visible to teachers only.'),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.coursework.students'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                if (input.assignedGrade === undefined && input.draftGrade === undefined) {
                    throw new McpPlatformError('INVALID_ARGUMENT', 'Provide assignedGrade and/or draftGrade.');
                }
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.coursework.students']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                const updateMask = [input.draftGrade !== undefined ? 'draftGrade' : null, input.assignedGrade !== undefined ? 'assignedGrade' : null]
                    .filter(Boolean)
                    .join(',');
                const res = await classroom.courses.courseWork.studentSubmissions.patch({
                    courseId: input.courseId,
                    courseWorkId: input.courseWorkId,
                    id: input.submissionId,
                    updateMask,
                    requestBody: {
                        ...(input.assignedGrade !== undefined ? { assignedGrade: input.assignedGrade } : {}),
                        ...(input.draftGrade !== undefined ? { draftGrade: input.draftGrade } : {}),
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_classroom_return_submission',
            service: 'classroom',
            title: 'Return Student Submission',
            description: 'Return a graded submission to its student (makes the assigned grade and attachments visible to them).',
            inputSchema: z.object({
                courseId: z.string().min(1),
                courseWorkId: z.string().min(1),
                submissionId: z.string().min(1),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/classroom.coursework.students'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/classroom.coursework.students']);
                const classroom = google.classroom({ version: 'v1', auth: auth });
                await classroom.courses.courseWork.studentSubmissions.return({ courseId: input.courseId, courseWorkId: input.courseWorkId, id: input.submissionId }, { signal: ctx.abortSignal });
                return { returned: true, submissionId: input.submissionId };
            },
        },
    ],
};
void CLOUD_PLATFORM_RO;
//# sourceMappingURL=admin-suite.js.map