import { z } from 'zod';
import { McpPlatformError } from '../engine/errors.js';
import type { IntegrationModule } from '../integrations/types.js';
import type { ExecutionEngine } from '../engine/execution-engine.js';

/** Offset (ms) of an IANA time zone from UTC at the given instant. */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts: Record<string, string> = {};
  for (const part of dtf.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - date.getTime();
}

/** UTC instant of local midnight for the given calendar date in `timeZone`. */
function localMidnightUtc(year: number, month: number, day: number, timeZone: string): number {
  const wall = Date.UTC(year, month - 1, day, 0, 0, 0);
  let guess = wall;
  for (let i = 0; i < 2; i += 1) {
    guess = wall - zoneOffsetMs(new Date(guess), timeZone);
  }
  return guess;
}

/**
 * M-14: day bounds in the caller's IANA time zone (the prompt promises
 * "times in my timezone"; the previous implementation used UTC midnight).
 */
export function zonedDayBounds(
  now: Date,
  timeZone: string,
): { start: string; end: string; date: string; timeZone: string } {
  const parts: Record<string, string> = {};
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    for (const part of dtf.formatToParts(now)) {
      if (part.type !== 'literal') parts[part.type] = part.value;
    }
  } catch {
    throw new McpPlatformError('INVALID_ARGUMENT', `timeZone "${timeZone}" is not a valid IANA time zone (e.g. Europe/London).`);
  }
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const start = localMidnightUtc(year, month, day, timeZone);
  const end = localMidnightUtc(year, month, day + 1, timeZone);
  return {
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    date: `${parts.year}-${parts.month}-${parts.day}`,
    timeZone,
  };
}

export interface WorkflowStepOutcome {
  step: string;
  tool: string;
  ok: boolean;
  data?: unknown;
  error?: { code: string; message: string };
}

export async function runSteps(
  engine: ExecutionEngine,
  accountId: string,
  requestId: string,
  steps: ReadonlyArray<{ step: string; tool: string; args: Record<string, unknown> }>,
) {
  const results: WorkflowStepOutcome[] = await Promise.all(
    steps.map(async (s) => {
      try {
        const res = await engine.execute({
          toolName: s.tool,
          rawArgs: s.args,
          accountId,
          requestId: `${requestId}:${s.step}`,
        });
        return { step: s.step, tool: s.tool, ok: true, data: res.data };
      } catch (err) {
        const e = err as { code?: string; message?: string };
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
    }),
  );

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
export function createWorkflowModule(getEngine: () => ExecutionEngine): IntegrationModule {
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
        description:
          'Coordinate read-only searches across Gmail, Google Drive, and Calendar for a project keyword. Reports partial failures cleanly without bypassing tool policies.',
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
        description:
          'Coordinate read-only lookups across Google Calendar and Gmail to prepare a brief for an upcoming meeting topic or attendee.',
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
        description:
          'Compose a morning digest: today’s calendar events, unread inbox highlights, open tasks, and a Drive file changed today summary. Reports partial failures cleanly.',
        inputSchema: z.object({
          maxEvents: z.number().int().min(1).max(20).default(10),
          maxMails: z.number().int().min(1).max(20).default(10),
          maxTasks: z.number().int().min(1).max(20).default(15),
          timeZone: z.string().default('UTC').describe('IANA time zone for the day window, e.g. Europe/London (default UTC).'),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          const window = zonedDayBounds(new Date(), input.timeZone);
          const dayStart = window.start;
          const dayEnd = window.end;
          const outcome = await runSteps(getEngine(), ctx.accountId, ctx.requestId, [
            {
              step: 'calendar',
              tool: 'google_calendar_list_events',
              args: { timeMin: dayStart, timeMax: dayEnd, maxResults: input.maxEvents },
            },
            {
              step: 'gmail_unread',
              tool: 'google_gmail_search_messages',
              args: { query: `is:unread after:${Math.floor(new Date(dayStart).getTime() / 1000)} before:${Math.floor(new Date(dayEnd).getTime() / 1000)}`, maxResults: input.maxMails },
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
                query: `modifiedTime > '${dayStart}' and modifiedTime < '${dayEnd}' and trashed = false`,
                pageSize: input.maxEvents,
              },
            },
          ]);
          return { date: window.date, window: { start: dayStart, end: dayEnd, timeZone: window.timeZone }, ...outcome };
        },
      },
    ],
  };
}
