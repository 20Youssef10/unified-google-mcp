import { google } from 'googleapis';
import { z } from 'zod';
import type { IntegrationModule } from '../types.js';

export const docsModule: IntegrationModule = {
  id: 'workspace:docs',
  category: 'workspace',
  displayName: 'Google Docs',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/documents.readonly'],
  tools: [
    {
      name: 'google_docs_get_document',
      service: 'docs',
      title: 'Get Google Doc',
      description: 'Retrieve a Google Docs document structure and metadata by document ID.',
      inputSchema: z.object({
        documentId: z.string().min(1),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/documents.readonly'],
      riskLevel: 'read',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/documents.readonly']);
        const docs = google.docs({ version: 'v1', auth: auth as any });
        const res = await docs.documents.get(
          { documentId: input.documentId },
          { signal: ctx.abortSignal },
        );
        return {
          documentId: res.data.documentId,
          title: res.data.title,
          revisionId: res.data.revisionId,
          body: res.data.body,
        };
      },
    },
    {
      name: 'google_docs_create_document',
      service: 'docs',
      title: 'Create Google Doc',
      description: 'Create a new Google Docs document with a title.',
      inputSchema: z.object({
        title: z.string().min(1).max(255),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/documents'],
      riskLevel: 'write',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/documents']);
        const docs = google.docs({ version: 'v1', auth: auth as any });
        const res = await docs.documents.create(
          { requestBody: { title: input.title } },
          { signal: ctx.abortSignal },
        );
        return {
          documentId: res.data.documentId,
          title: res.data.title,
          revisionId: res.data.revisionId,
        };
      },
    },
  ],
};

export const sheetsModule: IntegrationModule = {
  id: 'workspace:sheets',
  category: 'workspace',
  displayName: 'Google Sheets',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  tools: [
    {
      name: 'google_sheets_read_range',
      service: 'sheets',
      title: 'Read Sheets Range',
      description: 'Read cell values from a Google Sheets spreadsheet using A1 notation.',
      inputSchema: z.object({
        spreadsheetId: z.string().min(1),
        range: z.string().min(1),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
      riskLevel: 'read',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/spreadsheets.readonly']);
        const sheets = google.sheets({ version: 'v4', auth: auth as any });
        const res = await sheets.spreadsheets.values.get(
          { spreadsheetId: input.spreadsheetId, range: input.range },
          { signal: ctx.abortSignal },
        );
        return {
          range: res.data.range,
          values: res.data.values ?? [],
        };
      },
    },
    {
      name: 'google_sheets_update_range',
      service: 'sheets',
      title: 'Update Sheets Range',
      description: 'Write cell values to a Google Sheets range using A1 notation.',
      inputSchema: z.object({
        spreadsheetId: z.string().min(1),
        range: z.string().min(1),
        values: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))),
        valueInputOption: z.enum(['RAW', 'USER_ENTERED']).default('RAW'),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/spreadsheets'],
      riskLevel: 'write',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/spreadsheets']);
        const sheets = google.sheets({ version: 'v4', auth: auth as any });
        const res = await sheets.spreadsheets.values.update(
          {
            spreadsheetId: input.spreadsheetId,
            range: input.range,
            valueInputOption: input.valueInputOption,
            requestBody: { values: input.values },
          },
          { signal: ctx.abortSignal },
        );
        return {
          updatedRange: res.data.updatedRange,
          updatedCells: res.data.updatedCells,
        };
      },
    },
  ],
};

export const calendarModule: IntegrationModule = {
  id: 'workspace:calendar',
  category: 'workspace',
  displayName: 'Google Calendar',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
  tools: [
    {
      name: 'google_calendar_list_events',
      service: 'calendar',
      title: 'List Calendar Events',
      description: 'List upcoming events from a Google Calendar.',
      inputSchema: z.object({
        calendarId: z.string().default('primary'),
        timeMin: z.string().optional(),
        timeMax: z.string().optional(),
        q: z.string().optional(),
        maxResults: z.number().int().min(1).max(100).default(20),
        pageToken: z.string().optional(),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/calendar.readonly'],
      riskLevel: 'read',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/calendar.readonly']);
        const calendar = google.calendar({ version: 'v3', auth: auth as any });
        const res = await calendar.events.list(
          {
            calendarId: input.calendarId,
            timeMin: input.timeMin ?? new Date().toISOString(),
            timeMax: input.timeMax,
            q: input.q,
            maxResults: input.maxResults,
            pageToken: input.pageToken,
            singleEvents: true,
            orderBy: 'startTime',
          },
          { signal: ctx.abortSignal },
        );
        return {
          events: res.data.items ?? [],
          nextPageToken: res.data.nextPageToken ?? undefined,
        };
      },
    },
    {
      name: 'google_calendar_create_event',
      service: 'calendar',
      title: 'Create Calendar Event',
      description: 'Create an event on a Google Calendar.',
      inputSchema: z.object({
        calendarId: z.string().default('primary'),
        summary: z.string().min(1),
        description: z.string().optional(),
        startDateTime: z.string().min(1),
        endDateTime: z.string().min(1),
        timeZone: z.string().optional(),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/calendar.events'],
      riskLevel: 'write',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/calendar.events']);
        const calendar = google.calendar({ version: 'v3', auth: auth as any });
        const res = await calendar.events.insert(
          {
            calendarId: input.calendarId,
            requestBody: {
              summary: input.summary,
              description: input.description,
              start: { dateTime: input.startDateTime, timeZone: input.timeZone },
              end: { dateTime: input.endDateTime, timeZone: input.timeZone },
            },
          },
          { signal: ctx.abortSignal },
        );
        return {
          id: res.data.id,
          htmlLink: res.data.htmlLink,
          summary: res.data.summary,
        };
      },
    },
  ],
};
