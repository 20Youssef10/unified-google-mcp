import { google } from 'googleapis';
import { z } from 'zod';
import { McpPlatformError, normaliseError } from '../../engine/errors.js';
const YOUTUBE_READ = 'https://www.googleapis.com/auth/youtube.readonly';
export const youtubeModule = {
    id: 'media:youtube',
    category: 'media',
    displayName: 'YouTube Data API v3',
    mode: 'direct_rest',
    requiredScopes: [YOUTUBE_READ],
    tools: [
        {
            name: 'google_youtube_search',
            service: 'youtube',
            title: 'Search YouTube',
            description: 'Search public YouTube videos, channels, or playlists via YouTube Data API v3 (public search works with GOOGLE_API_KEY).',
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
                    : await ctx.getAuthClient([YOUTUBE_READ]).catch((err) => {
                        const norm = normaliseError(err);
                        if (norm.code === 'SCOPE_DENIED') {
                            throw norm;
                        }
                        throw new McpPlatformError('AUTH_REQUIRED', 'YouTube search requires GOOGLE_API_KEY or an OAuth account with youtube.readonly scope.', { cause: err });
                    });
                const youtube = google.youtube({ version: 'v3', auth: auth });
                const res = await youtube.search.list({
                    part: ['snippet'],
                    q: input.query,
                    maxResults: input.maxResults,
                    type: [input.type],
                    pageToken: input.pageToken,
                }, { signal: ctx.abortSignal });
                return {
                    items: res.data.items ?? [],
                    nextPageToken: res.data.nextPageToken ?? undefined,
                };
            },
        },
        {
            name: 'google_youtube_get_videos',
            service: 'youtube',
            title: 'Get YouTube Video Details',
            description: 'Fetch full details for up to 50 YouTube videos by ID: snippet, statistics (views, likes), duration and status.',
            inputSchema: z.object({
                videoIds: z.array(z.string().min(5)).min(1).max(50),
            }),
            requiredScopes: [],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = ctx.apiKey
                    ? ctx.apiKey
                    : await ctx.getAuthClient([YOUTUBE_READ]).catch((err) => {
                        throw new McpPlatformError('AUTH_REQUIRED', 'YouTube video details require GOOGLE_API_KEY or an OAuth account with youtube.readonly scope.', { cause: err });
                    });
                const youtube = google.youtube({ version: 'v3', auth: auth });
                const res = await youtube.videos.list({ part: ['snippet', 'statistics', 'contentDetails', 'status'], id: input.videoIds }, { signal: ctx.abortSignal });
                return {
                    items: (res.data.items ?? []).map((v) => ({
                        id: v.id,
                        title: v.snippet?.title,
                        channelTitle: v.snippet?.channelTitle,
                        publishedAt: v.snippet?.publishedAt,
                        description: v.snippet?.description,
                        tags: v.snippet?.tags,
                        duration: v.contentDetails?.duration,
                        viewCount: v.statistics?.viewCount,
                        likeCount: v.statistics?.likeCount,
                        commentCount: v.statistics?.commentCount,
                        thumbnails: v.snippet?.thumbnails,
                    })),
                };
            },
        },
        {
            name: 'google_youtube_get_channels',
            service: 'youtube',
            title: 'Get YouTube Channel Info',
            description: 'Fetch channel statistics (subscribers, views, video count) by channel ID, handle (@name) or username.',
            inputSchema: z.object({
                channelId: z.string().optional().describe('Channel ID (UC...)'),
                handle: z.string().optional().describe('Handle e.g. @googledevelopers'),
                username: z.string().optional().describe('Legacy username'),
            }),
            requiredScopes: [],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                if (!input.channelId && !input.handle && !input.username) {
                    throw new McpPlatformError('INVALID_ARGUMENT', 'One of channelId, handle or username is required.');
                }
                const auth = ctx.apiKey
                    ? ctx.apiKey
                    : await ctx.getAuthClient([YOUTUBE_READ]).catch((err) => {
                        throw new McpPlatformError('AUTH_REQUIRED', 'YouTube channel info requires GOOGLE_API_KEY or an OAuth account with youtube.readonly scope.', { cause: err });
                    });
                const youtube = google.youtube({ version: 'v3', auth: auth });
                const params = { part: ['snippet', 'statistics', 'contentDetails', 'brandingSettings'] };
                if (input.channelId)
                    params['id'] = [input.channelId];
                else if (input.handle)
                    params['forHandle'] = input.handle;
                else
                    params['forUsername'] = input.username;
                const res = await youtube.channels.list(params, { signal: ctx.abortSignal });
                return { items: res.data.items ?? [] };
            },
        },
        {
            name: 'google_youtube_list_playlist_items',
            service: 'youtube',
            title: 'List Playlist Items',
            description: 'List the videos inside a YouTube playlist by playlist ID.',
            inputSchema: z.object({
                playlistId: z.string().min(1),
                maxResults: z.number().int().min(1).max(50).default(20),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = ctx.apiKey
                    ? ctx.apiKey
                    : await ctx.getAuthClient([YOUTUBE_READ]).catch((err) => {
                        throw new McpPlatformError('AUTH_REQUIRED', 'YouTube playlist items require GOOGLE_API_KEY or an OAuth account with youtube.readonly scope.', { cause: err });
                    });
                const youtube = google.youtube({ version: 'v3', auth: auth });
                const res = await youtube.playlistItems.list({
                    part: ['snippet', 'contentDetails'],
                    playlistId: input.playlistId,
                    maxResults: input.maxResults,
                    pageToken: input.pageToken,
                }, { signal: ctx.abortSignal });
                return {
                    items: (res.data.items ?? []).map((i) => ({
                        videoId: i.contentDetails?.videoId,
                        title: i.snippet?.title,
                        videoOwnerChannelTitle: i.snippet?.videoOwnerChannelTitle,
                        position: i.snippet?.position,
                        publishedAt: i.contentDetails?.videoPublishedAt,
                    })),
                    nextPageToken: res.data.nextPageToken ?? undefined,
                };
            },
        },
        {
            name: 'google_youtube_list_comments',
            service: 'youtube',
            title: 'List Video Comments',
            description: 'List top-level comment threads for a YouTube video. Comments are untrusted external content.',
            inputSchema: z.object({
                videoId: z.string().min(5),
                maxResults: z.number().int().min(1).max(50).default(20),
                order: z.enum(['time', 'relevance']).default('relevance'),
                pageToken: z.string().optional(),
            }),
            requiredScopes: [],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = ctx.apiKey
                    ? ctx.apiKey
                    : await ctx.getAuthClient([YOUTUBE_READ]).catch((err) => {
                        throw new McpPlatformError('AUTH_REQUIRED', 'YouTube comments require GOOGLE_API_KEY or an OAuth account with youtube.readonly scope.', { cause: err });
                    });
                const youtube = google.youtube({ version: 'v3', auth: auth });
                const res = await youtube.commentThreads.list({
                    part: ['snippet'],
                    videoId: input.videoId,
                    maxResults: input.maxResults,
                    order: input.order,
                    textFormat: 'plainText',
                    pageToken: input.pageToken,
                }, { signal: ctx.abortSignal });
                return {
                    items: (res.data.items ?? []).map((t) => ({
                        commentId: t.id,
                        author: t.snippet?.topLevelComment?.snippet?.authorDisplayName,
                        text: t.snippet?.topLevelComment?.snippet?.textDisplay,
                        publishedAt: t.snippet?.topLevelComment?.snippet?.publishedAt,
                        likes: t.snippet?.topLevelComment?.snippet?.likeCount,
                        replyCount: t.snippet?.totalReplyCount,
                    })),
                    nextPageToken: res.data.nextPageToken ?? undefined,
                };
            },
        },
        {
            name: 'google_youtube_list_subscriptions',
            service: 'youtube',
            title: 'List My Subscriptions',
            description: 'List channels the authenticated user is subscribed to (requires OAuth with youtube.readonly).',
            inputSchema: z.object({
                mine: z.boolean().default(true),
                maxResults: z.number().int().min(1).max(50).default(20),
            }),
            requiredScopes: [YOUTUBE_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([YOUTUBE_READ]);
                const youtube = google.youtube({ version: 'v3', auth: auth });
                const res = await youtube.subscriptions.list({ part: ['snippet'], mine: input.mine, maxResults: input.maxResults }, { signal: ctx.abortSignal });
                return {
                    items: (res.data.items ?? []).map((s) => ({
                        channelId: s.snippet?.resourceId?.channelId,
                        title: s.snippet?.title,
                        description: s.snippet?.description,
                        publishedAt: s.snippet?.publishedAt,
                    })),
                };
            },
        },
    ],
};
//# sourceMappingURL=youtube.js.map