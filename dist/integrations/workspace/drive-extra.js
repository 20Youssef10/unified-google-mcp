import { google } from 'googleapis';
import { z } from 'zod';
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_READ = 'https://www.googleapis.com/auth/drive.readonly';
const DRIVE_WRITE = 'https://www.googleapis.com/auth/drive';
/**
 * v0.4.0 Drive expansion: permission management (list/revoke/share),
 * metadata updates (move/rename), shared drives, comments, replies and
 * revision history.
 */
export const driveExtraModule = {
    id: 'workspace:drive-management',
    category: 'workspace',
    displayName: 'Google Drive Management (permissions, comments, revisions)',
    mode: 'hybrid',
    requiredScopes: [DRIVE_WRITE],
    tools: [
        {
            name: 'google_drive_list_permissions',
            service: 'drive',
            title: 'List File Permissions',
            description: 'List who can access a file and their roles.',
            inputSchema: z.object({ fileId: z.string().min(1) }),
            requiredScopes: [DRIVE_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_READ]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.permissions.list({ fileId: input.fileId, fields: 'permissions(id,emailAddress,role,type,displayName,deleted)' }, { signal: ctx.abortSignal });
                return { permissions: res.data.permissions ?? [] };
            },
        },
        {
            name: 'google_drive_revoke_permission',
            service: 'drive',
            title: 'Revoke File Permission',
            description: 'Remove a grantee\u0027s access to a file. [destructive]',
            inputSchema: z.object({
                fileId: z.string().min(1),
                permissionId: z.string().min(1),
            }),
            requiredScopes: [DRIVE_WRITE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_WRITE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                await drive.permissions.delete({ fileId: input.fileId, permissionId: input.permissionId }, { signal: ctx.abortSignal });
                return { revoked: true, permissionId: input.permissionId };
            },
        },
        {
            name: 'google_drive_update_file',
            service: 'drive',
            title: 'Update File Metadata',
            description: 'Rename a file, move it to a folder, star it or change its description.',
            inputSchema: z.object({
                fileId: z.string().min(1),
                name: z.string().optional().describe('New file name.'),
                addParents: z.string().optional().describe('Comma-separated folder ids to add.'),
                removeParents: z.string().optional().describe('Comma-separated folder ids to remove (move semantics).'),
                starred: z.boolean().optional(),
                description: z.string().optional(),
            }),
            requiredScopes: [DRIVE_WRITE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_WRITE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const requestBody = {};
                if (input.name)
                    requestBody.name = input.name;
                if (input.starred !== undefined)
                    requestBody.starred = input.starred;
                if (input.description !== undefined)
                    requestBody.description = input.description;
                const res = await drive.files.update({
                    fileId: input.fileId,
                    addParents: input.addParents,
                    removeParents: input.removeParents,
                    requestBody,
                    fields: 'id,name,parents,starred,description',
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_drive_list_shared_drives',
            service: 'drive',
            title: 'List Shared Drives',
            description: 'List shared drives the account participates in.',
            inputSchema: z.object({ pageSize: z.number().int().min(1).max(100).default(25) }),
            requiredScopes: [DRIVE_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_READ]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.drives.list({ pageSize: input.pageSize }, { signal: ctx.abortSignal });
                return { sharedDrives: res.data.drives ?? [] };
            },
        },
        {
            name: 'google_drive_list_comments',
            service: 'drive',
            title: 'List File Comments',
            description: 'List discussion comments on a file. Untrusted content.',
            inputSchema: z.object({ fileId: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(25) }),
            requiredScopes: [DRIVE_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_READ]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.comments.list({ fileId: input.fileId, pageSize: input.pageSize, fields: 'comments(id,author,createdTime,modifiedTime,resolved,content,replies)' }, { signal: ctx.abortSignal });
                return { comments: res.data.comments ?? [] };
            },
        },
        {
            name: 'google_drive_create_comment',
            service: 'drive',
            title: 'Create File Comment',
            description: 'Add a top-level comment to a file.',
            inputSchema: z.object({ fileId: z.string().min(1), content: z.string().min(1) }),
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.comments.create({ fileId: input.fileId, requestBody: { content: input.content } }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_drive_reply_to_comment',
            service: 'drive',
            title: 'Reply to File Comment',
            description: 'Reply to a discussion comment (optionally resolving it).',
            inputSchema: z.object({
                fileId: z.string().min(1),
                commentId: z.string().min(1),
                content: z.string().min(1),
                resolve: z.boolean().default(false),
            }),
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.replies.create({
                    fileId: input.fileId,
                    commentId: input.commentId,
                    requestBody: { content: input.content },
                }, { signal: ctx.abortSignal });
                if (input.resolve) {
                    await drive.comments.update({
                        fileId: input.fileId,
                        commentId: input.commentId,
                        requestBody: { resolved: true },
                    }, { signal: ctx.abortSignal });
                }
                return res.data;
            },
        },
        {
            name: 'google_drive_list_revisions',
            service: 'drive',
            title: 'List File Revisions',
            description: 'List the revision history of a file (Google Docs/Sheets).',
            inputSchema: z.object({ fileId: z.string().min(1) }),
            requiredScopes: [DRIVE_READ],
            riskLevel: 'read',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_READ]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.revisions.list({ fileId: input.fileId, fields: 'revisions(id,modifiedTime,lastModifyingUser,originalFilename)' }, { signal: ctx.abortSignal });
                return { revisions: res.data.revisions ?? [] };
            },
        },
    ],
};
//# sourceMappingURL=drive-extra.js.map