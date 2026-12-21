import { google } from 'googleapis';
import { z } from 'zod';
import type { IntegrationModule } from '../types.js';

export const slidesModule: IntegrationModule = {
  id: 'workspace:slides',
  category: 'workspace',
  displayName: 'Google Slides',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/presentations.readonly'],
  tools: [
    {
      name: 'google_slides_get_presentation',
      service: 'slides',
      title: 'Get Google Slides Presentation',
      description: 'Fetch metadata and slide list for a Google Slides presentation by ID.',
      inputSchema: z.object({ presentationId: z.string().min(1) }),
      requiredScopes: ['https://www.googleapis.com/auth/presentations.readonly'],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/presentations.readonly']);
        const slides = google.slides({ version: 'v1', auth: auth as any });
        const res = await slides.presentations.get(
          { presentationId: input.presentationId },
          { signal: ctx.abortSignal },
        );
        return {
          presentationId: res.data.presentationId,
          title: res.data.title,
          slideCount: res.data.slides?.length ?? 0,
          revisionId: res.data.revisionId,
        };
      },
    },
    {
      name: 'google_slides_create_presentation',
      service: 'slides',
      title: 'Create Google Slides Presentation',
      description: 'Create a new Google Slides presentation with the specified title.',
      inputSchema: z.object({ title: z.string().min(1).max(255) }),
      requiredScopes: ['https://www.googleapis.com/auth/presentations'],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/presentations']);
        const slides = google.slides({ version: 'v1', auth: auth as any });
        const res = await slides.presentations.create(
          { requestBody: { title: input.title } },
          { signal: ctx.abortSignal },
        );
        return {
          presentationId: res.data.presentationId,
          title: res.data.title,
        };
      },
    },
  ],
};

export const tasksModule: IntegrationModule = {
  id: 'workspace:tasks',
  category: 'workspace',
  displayName: 'Google Tasks',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/tasks.readonly'],
  tools: [
    {
      name: 'google_tasks_list_tasklists',
      service: 'tasks',
      title: 'List Task Lists',
      description: 'List the authenticated user’s Google Tasks lists.',
      inputSchema: z.object({ maxResults: z.number().int().min(1).max(100).default(20) }),
      requiredScopes: ['https://www.googleapis.com/auth/tasks.readonly'],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/tasks.readonly']);
        const tasks = google.tasks({ version: 'v1', auth: auth as any });
        const res = await tasks.tasklists.list({ maxResults: input.maxResults }, { signal: ctx.abortSignal });
        return { items: res.data.items ?? [] };
      },
    },
    {
      name: 'google_tasks_list_tasks',
      service: 'tasks',
      title: 'List Tasks',
      description: 'List tasks inside a Google Tasks list.',
      inputSchema: z.object({
        tasklist: z.string().default('@default'),
        showCompleted: z.boolean().default(false),
        maxResults: z.number().int().min(1).max(100).default(25),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/tasks.readonly'],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/tasks.readonly']);
        const tasks = google.tasks({ version: 'v1', auth: auth as any });
        const res = await tasks.tasks.list(
          {
            tasklist: input.tasklist,
            showCompleted: input.showCompleted,
            maxResults: input.maxResults,
          },
          { signal: ctx.abortSignal },
        );
        return { items: res.data.items ?? [] };
      },
    },
    {
      name: 'google_tasks_create_task',
      service: 'tasks',
      title: 'Create Task',
      description: 'Create a new task in a Google Tasks list.',
      inputSchema: z.object({
        tasklist: z.string().default('@default'),
        title: z.string().min(1).max(500),
        notes: z.string().optional(),
        due: z.string().optional().describe('RFC 3339 timestamp'),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/tasks'],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/tasks']);
        const tasks = google.tasks({ version: 'v1', auth: auth as any });
        const res = await tasks.tasks.insert(
          {
            tasklist: input.tasklist,
            requestBody: { title: input.title, notes: input.notes, due: input.due },
          },
          { signal: ctx.abortSignal },
        );
        return res.data;
      },
    },
  ],
};

export const chatModule: IntegrationModule = {
  id: 'workspace:chat',
  category: 'workspace',
  displayName: 'Google Chat',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/chat.spaces.readonly'],
  tools: [
    {
      name: 'google_chat_list_spaces',
      service: 'chat',
      title: 'List Google Chat Spaces',
      description: 'List Google Chat spaces accessible to the user.',
      inputSchema: z.object({ pageSize: z.number().int().min(1).max(100).default(20), pageToken: z.string().optional() }),
      requiredScopes: ['https://www.googleapis.com/auth/chat.spaces.readonly'],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.spaces.readonly']);
        const chat = google.chat({ version: 'v1', auth: auth as any });
        const res = await chat.spaces.list({ pageSize: input.pageSize, pageToken: input.pageToken }, { signal: ctx.abortSignal });
        return { spaces: res.data.spaces ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },
    {
      name: 'google_chat_list_messages',
      service: 'chat',
      title: 'List Google Chat Messages',
      description: 'List messages in a Google Chat space (requires space resource name, e.g. spaces/AAAA).',
      inputSchema: z.object({
        parent: z.string().regex(/^spaces\/[A-Za-z0-9_-]+$/),
        pageSize: z.number().int().min(1).max(100).default(25),
        pageToken: z.string().optional(),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/chat.messages.readonly'],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.messages.readonly']);
        const chat = google.chat({ version: 'v1', auth: auth as any });
        const res = await chat.spaces.messages.list(
          { parent: input.parent, pageSize: input.pageSize, pageToken: input.pageToken },
          { signal: ctx.abortSignal },
        );
        return { messages: res.data.messages ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },
  ],
};

export const peopleModule: IntegrationModule = {
  id: 'workspace:people',
  category: 'workspace',
  displayName: 'Google People / Contacts',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/contacts.readonly'],
  tools: [
    {
      name: 'google_people_search_contacts',
      service: 'people',
      title: 'Search Contacts',
      description: 'Search the user’s Google Contacts by name, email, or phone query.',
      inputSchema: z.object({
        query: z.string().min(1),
        pageSize: z.number().int().min(1).max(30).default(10),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/contacts.readonly'],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/contacts.readonly']);
        const people = google.people({ version: 'v1', auth: auth as any });
        const res = await people.people.searchContacts(
          {
            query: input.query,
            pageSize: input.pageSize,
            readMask: 'names,emailAddresses,phoneNumbers,organizations',
          },
          { signal: ctx.abortSignal },
        );
        return { results: res.data.results ?? [] };
      },
    },
  ],
};
