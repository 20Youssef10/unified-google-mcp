import { google } from 'googleapis';
import { z } from 'zod';
const YOUTUBE_RW = 'https://www.googleapis.com/auth/youtube';
/**
 * v0.4.0 YouTube Data API expansion: playlist management, playlist item
 * insertion and comment posting. Video upload is deliberately not offered
 * (resumable multi-GB uploads are a poor fit for tool call payloads).
 */
export const youtubeExtraModule = {
    id: 'media:youtube-management',
    category: 'media',
    displayName: 'YouTube Management (playlists, comments)',
    mode: 'hybrid',
    requiredScopes: [YOUTUBE_RW],
    tools: [
        {
            name: 'google_youtube_create_playlist',
            service: 'youtube',
            title: 'Create Playlist',
            description: 'Create a new public/private/unlisted playlist on the authenticated channel.',
            inputSchema: z.object({
                title: z.string().min(1).max(150),
                description: z.string().max(5000).optional(),
                privacyStatus: z.enum(['private', 'public', 'unlisted']).default('private'),
            }),
            requiredScopes: [YOUTUBE_RW],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([YOUTUBE_RW]);
                const youtube = google.youtube({ version: 'v3', auth: auth });
                const res = await youtube.playlists.insert({
                    part: ['snippet', 'status'],
                    requestBody: {
                        snippet: { title: input.title, description: input.description },
                        status: { privacyStatus: input.privacyStatus },
                    },
                }, { signal: ctx.abortSignal });
                const data = res.data;
                return { playlistId: data.id, title: data.snippet?.title, privacyStatus: data.status?.privacyStatus };
            },
        },
        {
            name: 'google_youtube_add_video_to_playlist',
            service: 'youtube',
            title: 'Add Video to Playlist',
            description: 'Append a video to one of your playlists by video id.',
            inputSchema: z.object({
                playlistId: z.string().min(1),
                videoId: z.string().min(5),
                position: z.number().int().min(0).optional().describe('Zero-based insertion position; omit to append.'),
            }),
            requiredScopes: [YOUTUBE_RW],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([YOUTUBE_RW]);
                const youtube = google.youtube({ version: 'v3', auth: auth });
                const res = await youtube.playlistItems.insert({
                    part: ['snippet'],
                    requestBody: {
                        snippet: {
                            playlistId: input.playlistId,
                            resourceId: { kind: 'youtube#video', videoId: input.videoId },
                            ...(input.position !== undefined ? { position: input.position } : {}),
                        },
                    },
                }, { signal: ctx.abortSignal });
                const data = res.data;
                return { playlistItemId: data.id, videoId: input.videoId };
            },
        },
        {
            name: 'google_youtube_post_comment',
            service: 'youtube',
            title: 'Post Video Comment',
            description: 'Post a top-level comment on a video. [external_send]',
            inputSchema: z.object({
                videoId: z.string().min(5),
                text: z.string().min(1).max(10_000),
            }),
            requiredScopes: ['https://www.googleapis.com/auth/youtube.force-ssl'],
            riskLevel: 'external_send',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/youtube.force-ssl']);
                const youtube = google.youtube({ version: 'v3', auth: auth });
                const res = await youtube.commentThreads.insert({
                    part: ['snippet'],
                    requestBody: {
                        snippet: {
                            videoId: input.videoId,
                            topLevelComment: { snippet: { textOriginal: input.text } },
                        },
                    },
                }, { signal: ctx.abortSignal });
                const data = res.data;
                return { commentId: data.id, textDisplay: data.snippet?.topLevelComment?.snippet?.textDisplay?.slice(0, 500) };
            },
        },
        {
            name: 'google_youtube_delete_playlist_item',
            service: 'youtube',
            title: 'Remove Video from Playlist',
            description: 'Remove a playlist item by its playlist item id. [destructive]',
            inputSchema: z.object({ playlistItemId: z.string().min(5) }),
            requiredScopes: [YOUTUBE_RW],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([YOUTUBE_RW]);
                const youtube = google.youtube({ version: 'v3', auth: auth });
                await youtube.playlistItems.delete({ id: input.playlistItemId }, { signal: ctx.abortSignal });
                return { deleted: true, playlistItemId: input.playlistItemId };
            },
        },
    ],
};
//# sourceMappingURL=youtube-extra.js.map