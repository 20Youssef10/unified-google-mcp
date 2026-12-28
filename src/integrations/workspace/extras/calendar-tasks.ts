import { z } from 'zod';
import { McpPlatformError } from '../../../engine/errors.js';
import type { AnyToolDefinition } from '../../types.js';
import { cachedGoogleClient } from '../../google-clients.js';

const CAL_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const CAL_RW = 'https://www.googleapis.com/auth/calendar';
const CAL_READ = 'https://www.googleapis.com/auth/calendar.readonly';
const TASKS_RW = 'https://www.googleapis.com/auth/tasks';

/** Service-specific slice of workspace:extras (split for maintainability). */
export const calendarTasksTools: AnyToolDefinition[] = [
    // --- Calendar ------------------------------------------------------------
    {
      name: 'google_calendar_respond_invitation',
      service: 'calendar',
      title: 'Respond to Event Invitation',
      description: 'RSVP yes/no/maybe to an event on a calendar by patching your attendee response status.',
      inputSchema: z.object({
        calendarId: z.string().default('primary'),
        eventId: z.string().min(1),
        attendeeEmail: z.string().email().describe('Your email address as invited on the event.'),
        responseStatus: z.enum(['accepted', 'declined', 'needsAction', 'tentative']),
      }),
      requiredScopes: [CAL_EVENTS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CAL_EVENTS]);
        const calendar = cachedGoogleClient('calendar', 'v3', auth);
        const event = await calendar.events.get(
          { calendarId: input.calendarId, eventId: input.eventId },
          { signal: ctx.abortSignal },
        );
        const targetEmail = input.attendeeEmail.toLowerCase();
        // M-05: only update an attendee that is already on the event. The
        // previous fallback pushed a new attendee, silently inviting an
        // arbitrary address and e-mailing every guest.
        let matched = false;
        const attendees = (event.data.attendees ?? []).map((a) => {
          if (a.email?.toLowerCase() !== targetEmail) return a;
          matched = true;
          return { ...a, responseStatus: input.responseStatus };
        });
        if (!matched) {
          throw new McpPlatformError(
            'NOT_FOUND',
            `"${input.attendeeEmail}" is not an attendee of event "${input.eventId}"; nothing to respond to.`,
          );
        }
        const res = await calendar.events.patch(
          {
            calendarId: input.calendarId,
            eventId: input.eventId,
            requestBody: { attendees },
            sendUpdates: 'none',
          },
          { signal: ctx.abortSignal },
        );
        return { eventId: input.eventId, responseStatus: input.responseStatus, updated: res.data.updated };
      },
    },
    {
      name: 'google_calendar_list_acls',
      service: 'calendar',
      title: 'List Calendar Sharing Rules',
      description: 'List ACL rules: who a calendar is shared with and their roles.',
      inputSchema: z.object({ calendarId: z.string().default('primary') }),
      requiredScopes: [CAL_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CAL_READ]);
        const calendar = cachedGoogleClient('calendar', 'v3', auth);
        const res = await calendar.acl.list(
          { calendarId: input.calendarId, maxResults: 50 },
          { signal: ctx.abortSignal },
        );
        return { rules: res.data.items ?? [] };
      },
    },
    {
      name: 'google_calendar_create_calendar',
      service: 'calendar',
      title: 'Create Secondary Calendar',
      description: 'Create a new secondary calendar on the account.',
      inputSchema: z.object({ summary: z.string().min(1).max(120), description: z.string().optional(), timeZone: z.string().optional() }),
      requiredScopes: [CAL_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CAL_RW]);
        const calendar = cachedGoogleClient('calendar', 'v3', auth);
        const res = await calendar.calendars.insert(
          {
            requestBody: {
              summary: input.summary,
              description: input.description,
              timeZone: input.timeZone,
            },
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_calendar_delete_calendar',
      service: 'calendar',
      title: 'Delete Secondary Calendar',
      description: 'Delete a secondary calendar. Deleting the primary calendar is rejected. [destructive]',
      inputSchema: z.object({ calendarId: z.string().min(1).refine((id) => id !== 'primary', 'Cannot delete the primary calendar.') }),
      requiredScopes: [CAL_RW],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CAL_RW]);
        const calendar = cachedGoogleClient('calendar', 'v3', auth);
        await calendar.calendars.delete({ calendarId: input.calendarId }, { signal: ctx.abortSignal });
        return { deleted: true, calendarId: input.calendarId };
      },
    },
    {
      name: 'google_calendar_list_colors',
      service: 'calendar',
      title: 'List Calendar Colors',
      description: 'Fetch calendar/event color palettes for styling.',
      inputSchema: z.object({}),
      requiredScopes: [CAL_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(_input, ctx) {
        const auth = await ctx.getAuthClient([CAL_READ]);
        const calendar = cachedGoogleClient('calendar', 'v3', auth);
        const res = await calendar.colors.get({}, { signal: ctx.abortSignal });
        return res.data;
      },
    },
    {
      name: 'google_calendar_list_event_instances',
      service: 'calendar',
      title: 'List Recurring Event Instances',
      description: 'Expand instances of a recurring event within a time window (including exceptions).',
      inputSchema: z.object({
        calendarId: z.string().default('primary'),
        eventId: z.string().min(1),
        timeMin: z.string().datetime().optional(),
        timeMax: z.string().datetime().optional(),
        maxResults: z.number().int().min(1).max(250).default(50),
      }),
      requiredScopes: [CAL_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CAL_READ]);
        const calendar = cachedGoogleClient('calendar', 'v3', auth);
        const res = await calendar.events.instances(
          {
            calendarId: input.calendarId,
            eventId: input.eventId,
            timeMin: input.timeMin,
            timeMax: input.timeMax,
            maxResults: input.maxResults,
          },
          { signal: ctx.abortSignal },
        );
        return { instances: res.data.items ?? [] };
      },
    },

    // --- Tasks ----------------------------------------------------------------
    {
      name: 'google_tasks_update_task',
      service: 'tasks',
      title: 'Update Task',
      description: 'Edit a task\u0027s title, notes, due date or status in a task list.',
      inputSchema: z.object({
        tasklist: z.string().default('@default'),
        task: z.string().min(1),
        title: z.string().min(1).max(500).optional(),
        notes: z.string().max(8192).optional(),
        due: z.string().datetime().optional().describe('RFC3339 due timestamp.'),
        status: z.enum(['needsAction', 'completed']).optional(),
      }),
      requiredScopes: [TASKS_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([TASKS_RW]);
        const tasks = cachedGoogleClient('tasks', 'v1', auth);
        const requestBody: Record<string, unknown> = {};
        if (input.title) requestBody.title = input.title;
        if (input.notes !== undefined) requestBody.notes = input.notes;
        if (input.due) requestBody.due = input.due;
        if (input.status) requestBody.status = input.status;
        if (Object.keys(requestBody).length === 0) {
          throw new McpPlatformError('INVALID_ARGUMENT', 'At least one of title, notes, due or status is required for google_tasks_update_task.');
        }
        const res = await tasks.tasks.patch(
          { tasklist: input.tasklist, task: input.task, requestBody },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_tasks_move_task',
      service: 'tasks',
      title: 'Move / Reorder Task',
      description: 'Move a task to another task list and/or position it under a parent or after a sibling.',
      inputSchema: z.object({
        tasklist: z.string().default('@default'),
        task: z.string().min(1),
        destinationTasklist: z.string().optional().describe('Target task list id; defaults to the source list.'),
        parent: z.string().optional().describe('New parent task id.'),
        previous: z.string().optional().describe('Place after this sibling task id.'),
      }),
      requiredScopes: [TASKS_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([TASKS_RW]);
        const tasks = cachedGoogleClient('tasks', 'v1', auth);
        const res = await tasks.tasks.move(
          {
            tasklist: input.tasklist,
            task: input.task,
            destinationTasklist: input.destinationTasklist ?? input.tasklist,
            parent: input.parent,
            previous: input.previous,
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_tasks_create_tasklist',
      service: 'tasks',
      title: 'Create Task List',
      description: 'Create a new task list.',
      inputSchema: z.object({ title: z.string().min(1).max(120) }),
      requiredScopes: [TASKS_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([TASKS_RW]);
        const tasks = cachedGoogleClient('tasks', 'v1', auth);
        const res = await tasks.tasklists.insert(
          { requestBody: { title: input.title } },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_tasks_update_tasklist',
      service: 'tasks',
      title: 'Rename Task List',
      description: 'Rename a task list.',
      inputSchema: z.object({ tasklist: z.string().min(1), title: z.string().min(1).max(120) }),
      requiredScopes: [TASKS_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([TASKS_RW]);
        const tasks = cachedGoogleClient('tasks', 'v1', auth);
        const res = await tasks.tasklists.patch(
          { tasklist: input.tasklist, requestBody: { title: input.title } },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_tasks_delete_tasklist',
      service: 'tasks',
      title: 'Delete Task List',
      description: 'Delete a task list and all its tasks. [destructive]',
      inputSchema: z.object({ tasklist: z.string().min(1).refine((t) => t !== '@default' && t !== '@list', 'Cannot delete the default list.') }),
      requiredScopes: [TASKS_RW],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([TASKS_RW]);
        const tasks = cachedGoogleClient('tasks', 'v1', auth);
        await tasks.tasklists.delete({ tasklist: input.tasklist }, { signal: ctx.abortSignal });
        return { deleted: true, tasklist: input.tasklist };
      },
    },

];
