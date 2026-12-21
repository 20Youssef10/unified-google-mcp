import { google } from 'googleapis';
import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_READ = 'https://www.googleapis.com/auth/drive.readonly';
const FILE_FIELDS = 'nextPageToken, files(id, name, mimeType, modifiedTime, createdTime, size, webViewLink, iconLink, parents, owners(displayName), shared)';
const EXPORTABLE_TEXT_MIME_PREFIXES = ['text/', 'application/json', 'application/xml', 'application/javascript'];
const MAX_EXPORT_BYTES = 8 * 1024 * 1024; // 8 MB safety cap for returned text
function isExportableDocsMime(mime) {
    switch (mime) {
        case 'application/vnd.google-apps.document':
            return 'text/plain';
        case 'application/vnd.google-apps.spreadsheet':
            return 'text/csv';
        case 'application/vnd.google-apps.presentation':
            return 'text/plain';
        case 'application/vnd.google-apps.drawing':
            return 'image/png';
        default:
            return undefined;
    }
}
export const driveModule = {
    id: 'workspace:drive',
    category: 'workspace',
    displayName: 'Google Drive',
    mode: 'direct_rest',
    requiredScopes: [DRIVE_FILE],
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
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.files.list({
                    q: input.query,
                    pageSize: input.pageSize,
                    pageToken: input.pageToken,
                    fields: FILE_FIELDS,
                }, { signal: ctx.abortSignal });
                return {
                    files: res.data.files ?? [],
                    nextPageToken: res.data.nextPageToken ?? undefined,
                };
            },
        },
        {
            name: 'google_drive_get_file',
            service: 'drive',
            title: 'Get Drive File Metadata',
            description: 'Fetch metadata (name, size, mimeType, parents, sharing state) for a Drive file by ID.',
            inputSchema: z.object({
                fileId: z.string().min(1),
            }),
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.files.get({ fileId: input.fileId, fields: FILE_FIELDS }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_drive_download_file',
            service: 'drive',
            title: 'Download Drive File Content',
            description: 'Download a Drive file as UTF-8 text (Google Docs formats export to plain text / CSV). Max ~8 MB; binary content is rejected for safety.',
            inputSchema: z.object({
                fileId: z.string().min(1),
            }),
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'read',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const meta = await drive.files.get({ fileId: input.fileId, fields: 'name, mimeType, size' }, { signal: ctx.abortSignal });
                const mime = meta.data.mimeType ?? 'application/octet-stream';
                const size = meta.data.size ? Number(meta.data.size) : 0;
                if (size > MAX_EXPORT_BYTES) {
                    throw new McpPlatformError('INVALID_ARGUMENT', `File too large to inline (${size} bytes > 8 MB).`);
                }
                const exportMime = isExportableDocsMime(mime);
                const res = exportMime
                    ? await drive.files.export({ fileId: input.fileId, mimeType: exportMime }, { signal: ctx.abortSignal, responseType: 'text' })
                    : await drive.files.get({ fileId: input.fileId, alt: 'media' }, { signal: ctx.abortSignal, responseType: 'arraybuffer' });
                const buf = Buffer.isBuffer(res.data)
                    ? res.data
                    : Buffer.from(String(res.data), 'utf8');
                const printable = EXPORTABLE_TEXT_MIME_PREFIXES.some((p) => mime.startsWith(p)) || Boolean(exportMime);
                if (!printable && !mime.startsWith('text/')) {
                    return {
                        name: meta.data.name,
                        mimeType: mime,
                        size: buf.length,
                        note: 'Binary content not inlined. Use google_drive_upload/download via scripts for binary data.',
                    };
                }
                return {
                    name: meta.data.name,
                    mimeType: exportMime ?? mime,
                    size: buf.length,
                    content: buf.toString('utf8').slice(0, MAX_EXPORT_BYTES),
                };
            },
        },
        {
            name: 'google_drive_upload_file',
            service: 'drive',
            title: 'Upload Drive File',
            description: 'Upload UTF-8 text content as a new file in Google Drive (folderId optional; defaults to root of the drive.file scope).',
            inputSchema: z.object({
                name: z.string().min(1).max(255),
                content: z.string().min(1).max(8 * 1024 * 1024),
                mimeType: z.string().default('text/plain'),
                folderId: z.string().optional(),
            }),
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'write',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.files.create({
                    requestBody: {
                        name: input.name,
                        mimeType: input.mimeType,
                        parents: input.folderId ? [input.folderId] : undefined,
                    },
                    media: { mimeType: input.mimeType, body: input.content },
                }, { signal: ctx.abortSignal });
                return { id: res.data.id, name: res.data.name, mimeType: res.data.mimeType, webViewLink: res.data.webViewLink };
            },
        },
        {
            name: 'google_drive_create_folder',
            service: 'drive',
            title: 'Create Drive Folder',
            description: 'Create a folder in Google Drive (optionally inside a parent folder).',
            inputSchema: z.object({
                name: z.string().min(1).max(255),
                parentFolderId: z.string().optional(),
            }),
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'write',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.files.create({
                    requestBody: {
                        name: input.name,
                        mimeType: 'application/vnd.google-apps.folder',
                        parents: input.parentFolderId ? [input.parentFolderId] : undefined,
                    },
                }, { signal: ctx.abortSignal });
                return { id: res.data.id, name: res.data.name };
            },
        },
        {
            name: 'google_drive_copy_file',
            service: 'drive',
            title: 'Copy Drive File',
            description: 'Create a copy of a Google Drive file (optionally with a new name).',
            inputSchema: z.object({
                fileId: z.string().min(1),
                newName: z.string().optional(),
            }),
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.files.copy({ fileId: input.fileId, requestBody: { name: input.newName } }, { signal: ctx.abortSignal });
                return { id: res.data.id, name: res.data.name };
            },
        },
        {
            name: 'google_drive_share_file',
            service: 'drive',
            title: 'Share Drive File',
            description: 'Create a sharing permission on a Drive file, e.g. grant reader/commenter/writer access to a user or domain. External send operation; requires explicit confirmation.',
            inputSchema: z.object({
                fileId: z.string().min(1),
                role: z.enum(['reader', 'commenter', 'writer']).describe('Access role to grant'),
                type: z.enum(['user', 'group', 'domain', 'anyone']).default('user'),
                emailAddress: z.string().optional().describe('Required for type=user/group'),
                domain: z.string().optional().describe('Required for type=domain'),
                sendNotificationEmail: z.boolean().default(true),
            }),
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'external_send',
            tier: 'extended',
            async handler(input, ctx) {
                if ((input.type === 'user' || input.type === 'group') && !input.emailAddress) {
                    throw new McpPlatformError('INVALID_ARGUMENT', 'emailAddress is required for user/group permission type.');
                }
                if (input.type === 'domain' && !input.domain) {
                    throw new McpPlatformError('INVALID_ARGUMENT', 'domain is required for domain permission type.');
                }
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                const res = await drive.permissions.create({
                    fileId: input.fileId,
                    requestBody: {
                        role: input.role,
                        type: input.type,
                        emailAddress: input.emailAddress,
                        domain: input.domain,
                    },
                    sendNotificationEmail: input.sendNotificationEmail,
                }, { signal: ctx.abortSignal });
                return { permissionId: res.data.id, role: res.data.role, type: res.data.type };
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
            requiredScopes: [DRIVE_FILE],
            riskLevel: 'destructive',
            tier: 'core',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([DRIVE_FILE]);
                const drive = google.drive({ version: 'v3', auth: auth });
                await drive.files.delete({ fileId: input.fileId }, { signal: ctx.abortSignal });
                return { deleted: true, fileId: input.fileId };
            },
        },
    ],
};
//# sourceMappingURL=drive.js.map