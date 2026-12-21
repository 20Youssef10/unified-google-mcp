import { z } from 'zod';
export async function runSteps(engine, accountId, requestId, steps) {
    const results = await Promise.all(steps.map(async (s) => {
        try {
            const res = await engine.execute({
                toolName: s.tool,
                rawArgs: s.args,
                accountId,
                requestId: `${requestId}:${s.step}`,
            });
            return { step: s.step, tool: s.tool, ok: true, data: res.data };
        }
        catch (err) {
            const e = err;
            return {
                step: s.step,
                tool: s.tool,
                ok: false,
                error: {
                    code: e.code ?? 'UPSTREAM_ERROR',
                    message: e.message ?? String(err),
                },
            };
        }
    }));
    const succeeded = results.filter((r) => r.ok).length;
    return {
        partialFailure: succeeded < results.length,
        summary: { totalSteps: results.length, succeeded, failed: results.length - succeeded },
        steps: results,
    };
}
/**
 * Cross-service workflow module (M7).
 * Every step delegates through ExecutionEngine so policy, scopes, retries,
 * and audit logging are never bypassed. Partial failures are reported cleanly.
 */
export function createWorkflowModule(getEngine) {
    return {
        id: 'workflow:workspace',
        category: 'workflow',
        displayName: 'Workspace Cross-Service Workflows',
        mode: 'hybrid',
        requiredScopes: [],
        tools: [
            {
                name: 'google_workspace_prepare_project_report',
                service: 'workflow',
                title: 'Prepare Project Report Context',
                description: 'Coordinate read-only searches across Gmail, Google Drive, and Calendar for a project keyword. Reports partial failures cleanly without bypassing tool policies.',
                inputSchema: z.object({
                    projectQuery: z.string().min(1).max(200),
                    maxItemsPerSource: z.number().int().min(1).max(20).default(5),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const safeDriveTerm = input.projectQuery.replace(/['\\]/g, '').trim();
                    const outcome = await runSteps(getEngine(), ctx.accountId, ctx.requestId, [
                        {
                            step: 'gmail',
                            tool: 'google_gmail_search_messages',
                            args: { query: input.projectQuery, maxResults: input.maxItemsPerSource },
                        },
                        {
                            step: 'drive',
                            tool: 'google_drive_search_files',
                            args: {
                                query: safeDriveTerm.length > 0 ? `name contains '${safeDriveTerm}' and trashed = false` : 'trashed = false',
                                pageSize: input.maxItemsPerSource,
                            },
                        },
                        {
                            step: 'calendar',
                            tool: 'google_calendar_list_events',
                            args: { q: input.projectQuery, maxResults: input.maxItemsPerSource },
                        },
                    ]);
                    return { projectQuery: input.projectQuery, ...outcome };
                },
            },
            {
                name: 'google_workspace_prepare_meeting_brief',
                service: 'workflow',
                title: 'Prepare Meeting Brief',
                description: 'Coordinate read-only lookups across Google Calendar and Gmail to prepare a brief for an upcoming meeting topic or attendee.',
                inputSchema: z.object({
                    topic: z.string().min(1).max(200),
                    maxResults: z.number().int().min(1).max(20).default(5),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const outcome = await runSteps(getEngine(), ctx.accountId, ctx.requestId, [
                        {
                            step: 'calendar',
                            tool: 'google_calendar_list_events',
                            args: { q: input.topic, maxResults: input.maxResults },
                        },
                        {
                            step: 'gmail',
                            tool: 'google_gmail_search_messages',
                            args: { query: input.topic, maxResults: input.maxResults },
                        },
                    ]);
                    return { topic: input.topic, ...outcome };
                },
            },
            {
                name: 'google_workspace_daily_digest',
                service: 'workflow',
                title: 'Daily Digest',
                description: 'Compose a morning digest: today’s calendar events, unread inbox highlights, open tasks, and a Drive file changed today summary. Reports partial failures cleanly.',
                inputSchema: z.object({
                    maxEvents: z.number().int().min(1).max(20).default(10),
                    maxMails: z.number().int().min(1).max(20).default(10),
                    maxTasks: z.number().int().min(1).max(20).default(15),
                }),
                requiredScopes: [],
                riskLevel: 'read',
                tier: 'core',
                async handler(input, ctx) {
                    const today = new Date();
                    const dayStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())).toISOString();
                    const dayEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1)).toISOString();
                    const outcome = await runSteps(getEngine(), ctx.accountId, ctx.requestId, [
                        {
                            step: 'calendar',
                            tool: 'google_calendar_list_events',
                            args: { timeMin: dayStart, timeMax: dayEnd, maxResults: input.maxEvents },
                        },
                        {
                            step: 'gmail_unread',
                            tool: 'google_gmail_search_messages',
                            args: { query: 'is:unread newer_than:1d', maxResults: input.maxMails },
                        },
                        {
                            step: 'tasks',
                            tool: 'google_tasks_list_tasks',
                            args: { tasklist: '@default', maxResults: input.maxTasks },
                        },
                        {
                            step: 'drive_changed_today',
                            tool: 'google_drive_search_files',
                            args: {
                                query: `modifiedTime > '${today.toISOString().slice(0, 10)}' and trashed = false`,
                                pageSize: input.maxEvents,
                            },
                        },
                    ]);
                    return { date: dayStart.slice(0, 10), ...outcome };
                },
            },
        ],
    };
}
//# sourceMappingURL=workspace-report.js.map