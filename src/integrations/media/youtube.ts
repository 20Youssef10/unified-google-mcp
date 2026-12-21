import { google } from 'googleapis';
import { z } from 'zod';
import { McpPlatformError, normaliseError } from '../../engine/errors.js';
import type { IntegrationModule } from '../types.js';

export const youtubeModule: IntegrationModule = {
  id: 'media:youtube',
  category: 'media',
  displayName: 'YouTube Data API v3',
  mode: 'direct_rest',
  requiredScopes: ['https://www.googleapis.com/auth/youtube.readonly'],
  tools: [
    {
      name: 'google_youtube_search',
      service: 'youtube',
      title: 'Search YouTube',
      description: 'Search public YouTube videos, channels, or playlists via YouTube Data API v3.',
      inputSchema: z.object({
        query: z.string().min(1),
        maxResults: z.number().int().min(1).max(25).default(10),
        type: z.enum(['video', 'channel', 'playlist']).default('video'),
        pageToken: z.string().optional(),
      }),
      requiredScopes: [],
      riskLevel: 'read',
      tier: 'core',
      async handler(input, ctx) {
        const auth = ctx.apiKey
          ? ctx.apiKey
          : await ctx.getAuthClient(['https://www.googleapis.com/auth/youtube.readonly']).catch((err) => {
              const norm = normaliseError(err);
              if (norm.code === 'SCOPE_DENIED') {
                throw norm;
              }
              throw new McpPlatformError(
                'AUTH_REQUIRED',
                'YouTube search requires GOOGLE_API_KEY or an OAuth account with youtube.readonly scope.',
                { cause: err },
              );
            });
        const youtube = google.youtube({ version: 'v3', auth: auth as any });
        const res = await youtube.search.list(
          {
            part: ['snippet'],
            q: input.query,
            maxResults: input.maxResults,
            type: [input.type],
            pageToken: input.pageToken,
          },
          { signal: ctx.abortSignal },
        );
        return {
          items: res.data.items ?? [],
          nextPageToken: res.data.nextPageToken ?? undefined,
        };
      },
    },
  ],
};
