import { google } from 'googleapis';
import { z } from 'zod';
import type { IntegrationModule } from '../types.js';

export const driveModule: IntegrationModule = {
  id: 'workspace:drive',
  category: 'workspace',
  displayName: 'Google Drive',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/drive.file'],
  tools: [
    {
      name: 'google_drive_search_files',
      service: 'drive',
      title: 'Search Drive Files',
      description: 'Search files in Google Drive using Drive query syntax. Defaults to non-sensitive drive.file scope.',
      inputSchema: z.object({
        query: z.string().default('trashed = false'),
        pageSize: z.number().int().min(1).max(100).default(20),
        pageToken: z.string().optional(),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/drive.file'],
      riskLevel: 'read',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/drive.file']);
        const drive = google.drive({ version: 'v3', auth: auth as any });
        const res = await drive.files.list(
          {
            q: input.query,
            pageSize: input.pageSize,
            pageToken: input.pageToken,
            fields: 'nextPageToken, files(id, name, mimeType, modifiedTime, webViewLink)',
          },
          { signal: ctx.abortSignal },
        );
        return {
          files: res.data.files ?? [],
          nextPageToken: res.data.nextPageToken ?? undefined,
        };
      },
    },
    {
      name: 'google_drive_delete_file',
      service: 'drive',
      title: 'Delete Drive File',
      description: 'Permanently delete a Google Drive file by ID. Destructive; requires explicit user confirmation.',
      inputSchema: z.object({
        fileId: z.string().min(1),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/drive.file'],
      riskLevel: 'destructive',
      tier: 'core',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/drive.file']);
        const drive = google.drive({ version: 'v3', auth: auth as any });
        await drive.files.delete({ fileId: input.fileId }, { signal: ctx.abortSignal });
        return { deleted: true, fileId: input.fileId };
      },
    },
  ],
};
