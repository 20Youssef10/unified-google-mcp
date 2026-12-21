import { google } from 'googleapis';
import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
const fetchFn = globalThis.fetch;
const CAL_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const CAL_RW = 'https://www.googleapis.com/auth/calendar';
const CAL_READ = 'https://www.googleapis.com/auth/calendar.readonly';
const TASKS_RW = 'https://www.googleapis.com/auth/tasks';
const CHAT_BOT = 'https://www.googleapis.com/auth/chat.bot';
const CONTACTS = 'https://www.googleapis.com/auth/contacts';
const CONTACTS_GROUPS = 'https://www.googleapis.com/auth/contactsgroups.readonly';
const FORMS_RW = 'https://www.googleapis.com/auth/forms.body';
const KEEP_RW = 'https://www.googleapis.com/auth/keep';
const MEET_READ = 'https://www.googleapis.com/auth/meetings.space.readonly';
const SCRIPT_DEPLOY = 'https://www.googleapis.com/auth/script.deployments';
const SCRIPT_PROJECTS = 'https://www.googleapis.com/auth/script.projects';
const CLOUD_IDENTITY = 'https://www.googleapis.com/auth/cloud-identity.groups';
/**
 * v0.4.0 Workspace expansion, part 2: Calendar RSVP/ACL/calendar CRUD,
 * Tasks editing + tasklist CRUD, Chat space/message CRUD, People contact CRUD
 * + contact groups, Forms batchUpdate, Keep note updates, Meet transcript
 * detail, Apps Script execution/project editing, and Cloud Identity group
 * management.
 */
export const workspaceExtrasModule = {
    id: 'workspace:extras',
    category: 'workspace',
    displayName: 'Workspace Extras (Calendar RSVP, Tasks, Chat, People, Forms, Keep, Meet, Script, Groups)',
    mode: 'hybrid',
    requiredScopes: [CAL_EVENTS, TASKS_RW, CHAT_BOT, CONTACTS, KEEP_RW],
    tools: [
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
                const calendar = google.calendar({ version: 'v3', auth: auth });
                const event = await calendar.events.get({ calendarId: input.calendarId, eventId: input.eventId }, { signal: ctx.abortSignal });
                const attendees = (event.data.attendees ?? []).map((a) => a.email?.toLowerCase() === input.attendeeEmail.toLowerCase()
                    ? { ...a, responseStatus: input.responseStatus }
                    : a);
                if (attendees.length === 0 || attendees.every((a) => a.responseStatus !== input.responseStatus)) {
                    attendees.push({ email: input.attendeeEmail, responseStatus: input.responseStatus });
                }
                const res = await calendar.events.patch({
                    calendarId: input.calendarId,
                    eventId: input.eventId,
                    requestBody: { attendees },
                    sendUpdates: 'all',
                }, { signal: ctx.abortSignal });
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
                const calendar = google.calendar({ version: 'v3', auth: auth });
                const res = await calendar.acl.list({ calendarId: input.calendarId, maxResults: 50 }, { signal: ctx.abortSignal });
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
                const calendar = google.calendar({ version: 'v3', auth: auth });
                const res = await calendar.calendars.insert({
                    requestBody: {
                        summary: input.summary,
                        description: input.description,
                        timeZone: input.timeZone,
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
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
                const calendar = google.calendar({ version: 'v3', auth: auth });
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
                const calendar = google.calendar({ version: 'v3', auth: auth });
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
                const calendar = google.calendar({ version: 'v3', auth: auth });
                const res = await calendar.events.instances({
                    calendarId: input.calendarId,
                    eventId: input.eventId,
                    timeMin: input.timeMin,
                    timeMax: input.timeMax,
                    maxResults: input.maxResults,
                }, { signal: ctx.abortSignal });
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
                const tasks = google.tasks({ version: 'v1', auth: auth });
                const requestBody = {};
                if (input.title)
                    requestBody.title = input.title;
                if (input.notes !== undefined)
                    requestBody.notes = input.notes;
                if (input.due)
                    requestBody.due = input.due;
                if (input.status)
                    requestBody.status = input.status;
                const res = await tasks.tasks.patch({ tasklist: input.tasklist, task: input.task, requestBody }, { signal: ctx.abortSignal });
                return res.data;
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
                const tasks = google.tasks({ version: 'v1', auth: auth });
                const res = await tasks.tasks.move({
                    tasklist: input.tasklist,
                    task: input.task,
                    destinationTasklist: input.destinationTasklist ?? input.tasklist,
                    parent: input.parent,
                    previous: input.previous,
                }, { signal: ctx.abortSignal });
                return res.data;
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
                const tasks = google.tasks({ version: 'v1', auth: auth });
                const res = await tasks.tasklists.insert({ requestBody: { title: input.title } }, { signal: ctx.abortSignal });
                return res.data;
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
                const tasks = google.tasks({ version: 'v1', auth: auth });
                const res = await tasks.tasklists.patch({ tasklist: input.tasklist, requestBody: { title: input.title } }, { signal: ctx.abortSignal });
                return res.data;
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
                const tasks = google.tasks({ version: 'v1', auth: auth });
                await tasks.tasklists.delete({ tasklist: input.tasklist }, { signal: ctx.abortSignal });
                return { deleted: true, tasklist: input.tasklist };
            },
        },
        // --- Chat ------------------------------------------------------------------
        {
            name: 'google_chat_create_space',
            service: 'chat',
            title: 'Create Chat Space',
            description: 'Create a Google Chat space (named/unnamed) optionally with details and external invited users.',
            inputSchema: z.object({
                displayName: z.string().min(1).max(128).optional(),
                spaceType: z.enum(['SPACE', 'GROUP_CHAT', 'DIRECT_MESSAGE']).default('SPACE'),
                externalUserAllowed: z.boolean().default(false),
            }),
            requiredScopes: [CHAT_BOT],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CHAT_BOT]);
                const chat = google.chat({ version: 'v1', auth: auth });
                const res = await chat.spaces.create({
                    requestBody: {
                        spaceType: input.spaceType,
                        displayName: input.displayName,
                        externalUserAllowed: input.externalUserAllowed,
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_chat_update_space',
            service: 'chat',
            title: 'Update Chat Space',
            description: 'Rename or edit a space\u0027s details.',
            inputSchema: z.object({
                name: z.string().regex(/^spaces\/[A-Za-z0-9_-]+$/),
                displayName: z.string().min(1).max(128).optional(),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/chat.spaces'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.spaces']);
                const chat = google.chat({ version: 'v1', auth: auth });
                const res = await chat.spaces.patch({
                    name: input.name,
                    updateMask: input.displayName ? 'displayName' : undefined,
                    requestBody: { displayName: input.displayName },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_chat_edit_message',
            service: 'chat',
            title: 'Edit Chat Message',
            description: 'Edit a message previously sent by the app/bot in a space.',
            inputSchema: z.object({
                name: z.string().regex(/^spaces\/[A-Za-z0-9_-]+\/messages\/[A-Za-z0-9_-]+$/),
                text: z.string().min(1).max(4096),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/chat.messages'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.messages']);
                const chat = google.chat({ version: 'v1', auth: auth });
                const res = await chat.spaces.messages.update({
                    name: input.name,
                    updateMask: 'text',
                    requestBody: { text: input.text },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_chat_delete_message',
            service: 'chat',
            title: 'Delete Chat Message',
            description: 'Delete a message sent by the app/bot. [destructive]',
            inputSchema: z.object({
                name: z.string().regex(/^spaces\/[A-Za-z0-9_-]+\/messages\/[A-Za-z0-9_-]+$/),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/chat.messages'],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.messages']);
                const chat = google.chat({ version: 'v1', auth: auth });
                await chat.spaces.messages.delete({ name: input.name }, { signal: ctx.abortSignal });
                return { deleted: true, name: input.name };
            },
        },
        {
            name: 'google_chat_reply_in_thread',
            service: 'chat',
            title: 'Reply in Chat Thread',
            description: 'Reply to a message thread in Google Chat.',
            inputSchema: z.object({
                space: z.string().regex(/^spaces\/[A-Za-z0-9_-]+$/),
                threadKey: z.string().min(1).describe('Thread key of the message being replied to.'),
                text: z.string().min(1).max(4096),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/chat.messages.create'],
            riskLevel: 'external_send',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.messages.create']);
                const chat = google.chat({ version: 'v1', auth: auth });
                const res = await chat.spaces.messages.create({
                    parent: input.space,
                    threadKey: input.threadKey,
                    messageId: `client-${Date.now()}`,
                    requestBody: { text: input.text },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- People ------------------------------------------------------------------
        {
            name: 'google_people_create_contact',
            service: 'people',
            title: 'Create Contact',
            description: 'Create a contact in the account\u0027s "myContacts" group.',
            inputSchema: z.object({
                givenName: z.string().min(1).max(128),
                familyName: z.string().optional(),
                emailAddress: z.string().email().optional(),
                phoneNumber: z.string().optional(),
                organization: z.string().optional(),
                note: z.string().optional(),
            }),
            requiredScopes: [CONTACTS],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CONTACTS]);
                const people = google.people({ version: 'v1', auth: auth });
                const names = [{ givenName: input.givenName, ...(input.familyName ? { familyName: input.familyName } : {}) }];
                const requestBody = { names };
                if (input.emailAddress)
                    requestBody.emailAddresses = [{ value: input.emailAddress }];
                if (input.phoneNumber)
                    requestBody.phoneNumbers = [{ value: input.phoneNumber }];
                if (input.organization)
                    requestBody.organizations = [{ name: input.organization }];
                if (input.note)
                    requestBody.biographies = [{ value: input.note }];
                const res = await people.people.createContact({ requestBody }, { signal: ctx.abortSignal });
                return { resourceName: res.data.resourceName, names: res.data.names };
            },
        },
        {
            name: 'google_people_update_contact',
            service: 'people',
            title: 'Update Contact',
            description: 'Update names/email/phone/notes of an existing contact (by resource name).',
            inputSchema: z.object({
                resourceName: z.string().regex(/^people\/[A-Za-z0-9_-]+$/),
                givenName: z.string().optional(),
                familyName: z.string().optional(),
                emailAddress: z.string().email().optional(),
                phoneNumber: z.string().optional(),
                note: z.string().optional(),
            }),
            requiredScopes: [CONTACTS],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CONTACTS]);
                const people = google.people({ version: 'v1', auth: auth });
                const existing = await people.people.get({ resourceName: input.resourceName, personFields: 'names,emailAddresses,phoneNumbers,biographies' }, { signal: ctx.abortSignal });
                const names = (existing.data.names ?? []).map((n) => ({
                    ...n,
                    ...(input.givenName ? { givenName: input.givenName } : {}),
                    ...(input.familyName ? { familyName: input.familyName } : {}),
                }));
                const requestBody = { names };
                if (input.emailAddress)
                    requestBody.emailAddresses = [{ value: input.emailAddress }];
                if (input.phoneNumber)
                    requestBody.phoneNumbers = [{ value: input.phoneNumber }];
                if (input.note)
                    requestBody.biographies = [{ value: input.note }];
                const res = await people.people.updateContact({
                    resourceName: input.resourceName,
                    personFields: 'names,emailAddresses,phoneNumbers,biographies',
                    requestBody: requestBody,
                }, { signal: ctx.abortSignal });
                return { resourceName: res.data.resourceName };
            },
        },
        {
            name: 'google_people_delete_contact',
            service: 'people',
            title: 'Delete Contact',
            description: 'Delete a contact. [destructive]',
            inputSchema: z.object({ resourceName: z.string().regex(/^people\/[A-Za-z0-9_-]+$/) }),
            requiredScopes: [CONTACTS],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CONTACTS]);
                const people = google.people({ version: 'v1', auth: auth });
                await people.people.deleteContact({ resourceName: input.resourceName }, { signal: ctx.abortSignal });
                return { deleted: true, resourceName: input.resourceName };
            },
        },
        {
            name: 'google_people_list_contact_groups',
            service: 'people',
            title: 'List Contact Groups',
            description: 'List contact groups (system groups like myContacts/starred plus user groups).',
            inputSchema: z.object({ pageSize: z.number().int().min(1).max(100).default(25) }),
            requiredScopes: [CONTACTS_GROUPS],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CONTACTS_GROUPS]);
                const people = google.people({ version: 'v1', auth: auth });
                const res = await people.contactGroups.list({ pageSize: input.pageSize, groupFields: 'clientData,groupType,memberCount,name' }, { signal: ctx.abortSignal });
                return { contactGroups: res.data.contactGroups ?? [] };
            },
        },
        // --- Forms -------------------------------------------------------------------
        {
            name: 'google_forms_batch_update',
            service: 'forms',
            title: 'Forms Batch Update',
            description: 'Apply Forms API requests: createItem/updateItem/deleteItem/moveItem, updateFormInfo/settings.',
            inputSchema: z.object({
                formId: z.string().min(1),
                requests: z.array(z.record(z.string(), z.unknown())).min(1).max(200),
                includeReadInValues: z.boolean().default(false),
            }),
            requiredScopes: [FORMS_RW],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FORMS_RW]);
                const forms = google.forms({ version: 'v1', auth: auth });
                const res = await forms.forms.batchUpdate({
                    formId: input.formId,
                    requestBody: { requests: input.requests },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_forms_create_watch',
            service: 'forms',
            title: 'Create Form Watch',
            description: 'Watch a form for responses (receives watch targets/expiration via the returned watch resource).',
            inputSchema: z.object({
                formId: z.string().min(1),
                watchTarget: z.enum(['FORMS_FILTER_EVENTS', 'CLOUD_PUBSUB']),
                pubsubTopic: z.string().optional().describe('Cloud Pub/Sub topic name for CLOUD_PUBSUB watches.'),
            }),
            requiredScopes: [FORMS_RW],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([FORMS_RW]);
                const forms = google.forms({ version: 'v1', auth: auth });
                const target = input.watchTarget === 'CLOUD_PUBSUB'
                    ? { cloudPubsub: { topicName: input.pubsubTopic } }
                    : { formsFilterEvents: {} };
                const res = await forms.forms.watches.create({ formId: input.formId, requestBody: { watch: { target } } }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Keep ---------------------------------------------------------------------
        {
            name: 'google_keep_update_note',
            service: 'keep',
            title: 'Update Note',
            description: 'Overwrite a Keep note\u0027s title and body text.',
            inputSchema: z.object({
                name: z.string().regex(/^notes\/[A-Za-z0-9_-]+$/),
                title: z.string().max(255).optional(),
                text: z.string().max(20_000).optional(),
            }),
            requiredScopes: [KEEP_RW],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                if (!input.title && !input.text) {
                    throw new McpPlatformError('INVALID_ARGUMENT', 'At least one of title or text is required for google_keep_update_note (an empty updateMask would send an empty PATCH).');
                }
                const auth = await ctx.getAuthClient([KEEP_RW]);
                const headers = await auth.getRequestHeaders?.();
                if (!headers) {
                    throw new McpPlatformError('AUTH_REQUIRED', 'Failed to build OAuth headers for the Keep update call.');
                }
                const mask = [input.title ? 'body.title' : null, input.text ? 'body.text' : null].filter(Boolean).join(',');
                const updateRes = await fetchFn(`https://keep.googleapis.com/v1/${input.name}?updateMask=${encodeURIComponent(mask)}`, {
                    method: 'PATCH',
                    headers: { ...headers, 'content-type': 'application/json' },
                    body: JSON.stringify({
                        body: {
                            ...(input.title ? { title: { text: input.title } } : {}),
                            ...(input.text ? { text: { text: input.text } } : {}),
                        },
                    }),
                    signal: ctx.abortSignal,
                });
                if (!updateRes.ok) {
                    const detail = await updateRes.text().catch(() => '');
                    throw new McpPlatformError('UPSTREAM_ERROR', `Keep update HTTP ${updateRes.status}: ${detail.slice(0, 200)}`);
                }
                const updated = (await updateRes.json());
                return { name: updated.name ?? input.name };
            },
        },
        {
            name: 'google_keep_archive_note',
            service: 'keep',
            title: 'Archive/Unarchive Note',
            description: 'Archive or unarchive a Keep note.',
            inputSchema: z.object({ name: z.string().regex(/^notes\/[A-Za-z0-9_-]+$/), archived: z.boolean() }),
            requiredScopes: [KEEP_RW],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([KEEP_RW]);
                const headers = await auth.getRequestHeaders?.();
                if (!headers) {
                    throw new McpPlatformError('AUTH_REQUIRED', 'Failed to build OAuth headers for the Keep state call.');
                }
                const stateRes = await fetchFn(`https://keep.googleapis.com/v1/${input.name}?updateMask=state`, {
                    method: 'PATCH',
                    headers: { ...headers, 'content-type': 'application/json' },
                    body: JSON.stringify({ state: input.archived ? 'ARCHIVED' : 'PINNED_AND_LISTED' }),
                    signal: ctx.abortSignal,
                });
                if (!stateRes.ok) {
                    const detail = await stateRes.text().catch(() => '');
                    throw new McpPlatformError('UPSTREAM_ERROR', `Keep state HTTP ${stateRes.status}: ${detail.slice(0, 200)}`);
                }
                const updated = (await stateRes.json());
                return { name: updated.name ?? input.name, state: updated.state };
            },
        },
        // --- Meet ----------------------------------------------------------------------
        {
            name: 'google_meet_get_transcript',
            service: 'meet',
            title: 'Get Transcript Record',
            description: 'Get a Meet transcript record metadata (VTT payload URI and language).',
            inputSchema: z.object({
                name: z.string().regex(/^conferenceRecords\/[A-Za-z0-9_-]+\/transcripts\/[A-Za-z0-9_-]+$/),
            }),
            requiredScopes: [MEET_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([MEET_READ]);
                const meet = google.meet({ version: 'v2', auth: auth });
                const res = await meet.conferenceRecords.transcripts.get({ name: input.name }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_meet_get_participant',
            service: 'meet',
            title: 'Get Meeting Participant',
            description: 'Get a single participant\u0027s session detail (joined/left times, signed-in user).',
            inputSchema: z.object({
                name: z.string().regex(/^conferenceRecords\/[A-Za-z0-9_-]+\/participants\/[A-Za-z0-9_-]+$/),
            }),
            requiredScopes: [MEET_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([MEET_READ]);
                const meet = google.meet({ version: 'v2', auth: auth });
                const res = await meet.conferenceRecords.participants.get({ name: input.name }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Apps Script ---------------------------------------------------------------
        {
            name: 'google_script_run_function',
            service: 'apps_script',
            title: 'Run Apps Script Function',
            description: 'Execute a function from an Apps Script project (standalone or bound). Returns the script\u0027s response.',
            inputSchema: z.object({
                scriptId: z.string().min(10),
                functionName: z.string().min(1).max(100),
                parameters: z.array(z.union([z.string(), z.number(), z.boolean()])).max(20).optional(),
                devMode: z.boolean().default(false).describe('Run the last-saved version instead of the deployed one.'),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/script.scriptapp', 'https://www.googleapis.com/auth/documents', 'https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/script.external_request'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/script.scriptapp']);
                const script = google.script({ version: 'v1', auth: auth });
                const res = await script.scripts.run({
                    scriptId: input.scriptId,
                    requestBody: {
                        function: input.functionName,
                        parameters: input.parameters ?? [],
                        devMode: input.devMode,
                    },
                }, { signal: ctx.abortSignal });
                const error = res.data.error;
                if (error) {
                    return { error, done: true };
                }
                return res.data;
            },
        },
        {
            name: 'google_script_create_project',
            service: 'apps_script',
            title: 'Create Apps Script Project',
            description: 'Create a standalone Apps Script project with an initial file.',
            inputSchema: z.object({
                title: z.string().min(1).max(100),
                fileName: z.string().default('main'),
                fileContent: z.string().default('function main() {\n  return "Hello from Apps Script";\n}\n'),
            }),
            requiredScopes: [SCRIPT_PROJECTS],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SCRIPT_PROJECTS]);
                const script = google.script({ version: 'v1', auth: auth });
                const created = await script.projects.create({
                    requestBody: {
                        title: input.title,
                        parentId: undefined,
                    },
                }, { signal: ctx.abortSignal });
                const scriptId = created.data.scriptId;
                if (scriptId) {
                    await script.projects.updateContent({
                        scriptId,
                        requestBody: {
                            files: [
                                {
                                    name: input.fileName,
                                    type: 'SERVER_JS',
                                    source: input.fileContent,
                                },
                                {
                                    name: 'appsscript',
                                    type: 'JSON',
                                    source: JSON.stringify({ timeZone: 'Etc/GMT', dependencies: {}, exceptionLogging: 'STACKDRIVER', runtimeVersion: 'V8' }, null, 2),
                                },
                            ],
                        },
                    }, { signal: ctx.abortSignal });
                }
                return { scriptId, title: input.title };
            },
        },
        {
            name: 'google_script_update_content',
            service: 'apps_script',
            title: 'Update Script Project Content',
            description: 'Overwrite the file set of an Apps Script project.',
            inputSchema: z.object({
                scriptId: z.string().min(10),
                files: z
                    .array(z.object({
                    name: z.string().min(1),
                    type: z.enum(['SERVER_JS', 'JSON', 'HTML']),
                    source: z.string(),
                }))
                    .min(1)
                    .max(30),
            }),
            requiredScopes: [SCRIPT_PROJECTS],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SCRIPT_PROJECTS]);
                const script = google.script({ version: 'v1', auth: auth });
                const res = await script.projects.updateContent({
                    scriptId: input.scriptId,
                    requestBody: { files: input.files },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_script_create_deployment',
            service: 'apps_script',
            title: 'Create Script Deployment',
            description: 'Deploy an Apps Script project version (entry points come from the project appsscript manifest).',
            inputSchema: z.object({
                scriptId: z.string().min(10),
                versionNumber: z.number().int().min(-1).optional(),
                description: z.string().optional(),
            }),
            requiredScopes: [SCRIPT_DEPLOY],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([SCRIPT_DEPLOY]);
                const script = google.script({ version: 'v1', auth: auth });
                let versionNumber = input.versionNumber;
                if (versionNumber === undefined || versionNumber <= 0) {
                    const version = await script.projects.versions.create({ scriptId: input.scriptId, requestBody: { description: input.description ?? 'auto' } }, { signal: ctx.abortSignal });
                    versionNumber = version.data.versionNumber ?? 0;
                }
                const res = await script.projects.deployments.create({
                    scriptId: input.scriptId,
                    requestBody: {
                        versionNumber,
                        manifestFileName: 'appsscript',
                        description: input.description,
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        // --- Cloud Identity Groups --------------------------------------------------------
        {
            name: 'google_groups_create_group',
            service: 'groups',
            title: 'Create Google Group',
            description: 'Create a Google Group via Cloud Identity (requires a customer id or "customers/my_customer").',
            inputSchema: z.object({
                displayName: z.string().min(1).max(100),
                groupEmail: z.string().email().describe('Group email address, e.g. team@example.com.'),
                description: z.string().optional(),
                customer: z.string().default('customers/my_customer'),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/cloud-identity.groups', 'https://www.googleapis.com/auth/cloud-identity.groups.creation'],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-identity.groups']);
                const cloudIdentity = google.cloudidentity({ version: 'v1', auth: auth });
                const res = await cloudIdentity.groups.create({
                    requestBody: {
                        displayName: input.displayName,
                        groupKey: { id: input.groupEmail },
                        description: input.description,
                        parent: input.customer,
                        labels: { 'cloudidentity.googleapis.com/groups.security': '', 'cloudidentity.googleapis.com/groups.discussion_forum': '' },
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_groups_delete_group',
            service: 'groups',
            title: 'Delete Google Group',
            description: 'Delete a Google Group by resource name. [destructive]',
            inputSchema: z.object({
                group: z.string().regex(/^groups\/[0-9]+$/).describe('Numeric group resource name from google_groups_list_groups.'),
            }),
            requiredScopes: [CLOUD_IDENTITY],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_IDENTITY]);
                const cloudIdentity = google.cloudidentity({ version: 'v1', auth: auth });
                await cloudIdentity.groups.delete({ name: input.group }, { signal: ctx.abortSignal });
                return { deleted: true, group: input.group };
            },
        },
        {
            name: 'google_groups_add_member',
            service: 'groups',
            title: 'Add Group Member',
            description: 'Add a user/group to a Google Group with a role.',
            inputSchema: z.object({
                group: z.string().regex(/^groups\/[0-9]+$/),
                memberEmail: z.string().email(),
                role: z.enum(['MEMBER', 'MANAGER', 'OWNER']).default('MEMBER'),
            }),
            requiredScopes: [CLOUD_IDENTITY],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_IDENTITY]);
                const cloudIdentity = google.cloudidentity({ version: 'v1', auth: auth });
                const res = await cloudIdentity.groups.memberships.create({
                    parent: input.group,
                    requestBody: {
                        preferredMemberKey: { id: input.memberEmail },
                        roles: [{ name: input.role }],
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_groups_remove_member',
            service: 'groups',
            title: 'Remove Group Member',
            description: 'Remove a member from a Google Group. [destructive]',
            inputSchema: z.object({
                group: z.string().regex(/^groups\/[0-9]+$/),
                member: z.string().min(1).describe('Membership resource name from google_groups_list_memberships.'),
            }),
            requiredScopes: [CLOUD_IDENTITY],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([CLOUD_IDENTITY]);
                const cloudIdentity = google.cloudidentity({ version: 'v1', auth: auth });
                await cloudIdentity.groups.memberships.delete({ name: `${input.group}/memberships/${input.member.replace(/^.*\//, '')}` }, { signal: ctx.abortSignal });
                return { removed: true, member: input.member };
            },
        },
    ],
};
//# sourceMappingURL=extended-extra.js.map