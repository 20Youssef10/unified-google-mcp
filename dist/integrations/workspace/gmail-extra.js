import { google } from 'googleapis';
import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
/** Indirection seam (resolved at call time) so tests can substitute globalThis.fetch; production uses the Node global fetch. */
const fetchFn = (input, init) => globalThis.fetch(input, init);
const GMAIL_SETTINGS = 'https://www.googleapis.com/auth/gmail.settings.basic';
const GMAIL_MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
/**
 * v0.4.0 Gmail management expansion: label filters, vacation responder,
 * send-as aliases, forwarding addresses and batch label/trash operations.
 */
export const gmailExtraModule = {
    id: 'workspace:gmail-management',
    category: 'workspace',
    displayName: 'Gmail Management (filters, vacation, aliases)',
    mode: 'hybrid',
    requiredScopes: [GMAIL_SETTINGS],
    tools: [
        {
            name: 'google_gmail_list_filters',
            service: 'gmail',
            title: 'List Gmail Filters',
            description: 'List account mail filters: matching criteria and applied label actions.',
            inputSchema: z.object({}),
            requiredScopes: [GMAIL_SETTINGS],
            riskLevel: 'read',
            tier: 'extended',
            async handler(_input, ctx) {
                const auth = await ctx.getAuthClient([GMAIL_SETTINGS]);
                const gmail = google.gmail({ version: 'v1', auth: auth });
                const res = await gmail.users.settings.filters.list({ userId: 'me' }, { signal: ctx.abortSignal });
                return { filters: res.data.filter ?? [] };
            },
        },
        {
            name: 'google_gmail_create_filter',
            service: 'gmail',
            title: 'Create Gmail Filter',
            description: 'Create a mail filter that auto-labels, archives or forwards matching mail.',
            inputSchema: z.object({
                from: z.string().optional().describe('Match sender email address.'),
                to: z.string().optional().describe('Match recipient email address.'),
                subject: z.string().optional().describe('Substring that the subject must contain.'),
                query: z.string().optional().describe('Gmail search query the message must match.'),
                negatedQuery: z.string().optional().describe('Gmail search query the message must NOT match.'),
                hasAttachment: z.boolean().optional(),
                addLabelIds: z.array(z.string()).optional().describe('Label ids to apply to matching mail.'),
                removeLabelIds: z.array(z.string()).optional().describe('Label ids to remove (e.g. INBOX to archive).'),
                sizeBytes: z.number().int().positive().optional().describe('Message size in bytes to compare.'),
                sizeComparison: z.enum(['larger', 'smaller']).optional(),
            }),
            requiredScopes: [GMAIL_SETTINGS],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GMAIL_SETTINGS]);
                const gmail = google.gmail({ version: 'v1', auth: auth });
                const criteria = {};
                if (input.from)
                    criteria.from = input.from;
                if (input.to)
                    criteria.to = input.to;
                if (input.subject)
                    criteria.subject = input.subject;
                if (input.query)
                    criteria.query = input.query;
                if (input.negatedQuery)
                    criteria.negatedQuery = input.negatedQuery;
                if (input.hasAttachment !== undefined)
                    criteria.hasAttachment = input.hasAttachment;
                if (input.sizeBytes !== undefined)
                    criteria.size = input.sizeBytes;
                if (input.sizeComparison)
                    criteria.sizeComparison = input.sizeComparison;
                const res = await gmail.users.settings.filters.create({
                    userId: 'me',
                    requestBody: {
                        criteria,
                        action: {
                            addLabelIds: input.addLabelIds ?? [],
                            removeLabelIds: input.removeLabelIds ?? [],
                        },
                    },
                }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_gmail_delete_filter',
            service: 'gmail',
            title: 'Delete Gmail Filter',
            description: 'Delete a mail filter by id. [destructive]',
            inputSchema: z.object({ filterId: z.string().min(1) }),
            requiredScopes: [GMAIL_SETTINGS],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GMAIL_SETTINGS]);
                const gmail = google.gmail({ version: 'v1', auth: auth });
                await gmail.users.settings.filters.delete({ userId: 'me', id: input.filterId }, { signal: ctx.abortSignal });
                return { deleted: true, filterId: input.filterId };
            },
        },
        {
            name: 'google_gmail_get_vacation',
            service: 'gmail',
            title: 'Get Vacation Responder',
            description: 'Read the vacation / out-of-office auto-reply settings.',
            inputSchema: z.object({}),
            requiredScopes: [GMAIL_SETTINGS],
            riskLevel: 'read',
            tier: 'extended',
            async handler(_input, ctx) {
                const auth = await ctx.getAuthClient([GMAIL_SETTINGS]);
                const gmail = google.gmail({ version: 'v1', auth: auth });
                const res = await gmail.users.settings.getVacation({ userId: 'me' }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_gmail_set_vacation',
            service: 'gmail',
            title: 'Set Vacation Responder',
            description: 'Enable/disable and edit the out-of-office auto-reply (subject, plain-text body, window).',
            inputSchema: z.object({
                enableAutoReply: z.boolean(),
                responseSubject: z.string().optional(),
                responseBodyPlainText: z.string().optional(),
                restrictToContacts: z.boolean().optional(),
                restrictToDomain: z.boolean().optional(),
                startTimeSeconds: z.number().int().positive().optional().describe('Epoch seconds when the responder starts.'),
                endTimeSeconds: z.number().int().positive().optional().describe('Epoch seconds when the responder ends.'),
            }),
            requiredScopes: [GMAIL_SETTINGS],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GMAIL_SETTINGS]);
                const gmail = google.gmail({ version: 'v1', auth: auth });
                const requestBody = { enableAutoReply: input.enableAutoReply };
                if (input.responseSubject)
                    requestBody.responseSubject = input.responseSubject;
                if (input.responseBodyPlainText)
                    requestBody.responseBodyPlainText = input.responseBodyPlainText;
                if (input.restrictToContacts !== undefined)
                    requestBody.restrictToContacts = input.restrictToContacts;
                if (input.restrictToDomain !== undefined)
                    requestBody.restrictToDomain = input.restrictToDomain;
                if (input.startTimeSeconds)
                    requestBody.startTime = { seconds: input.startTimeSeconds };
                if (input.endTimeSeconds)
                    requestBody.endTime = { seconds: input.endTimeSeconds };
                const res = await gmail.users.settings.updateVacation({ userId: 'me', requestBody }, { signal: ctx.abortSignal });
                return res.data;
            },
        },
        {
            name: 'google_gmail_list_send_as',
            service: 'gmail',
            title: 'List Send-As Aliases',
            description: 'List the send-as aliases configured for the account.',
            inputSchema: z.object({}),
            requiredScopes: [GMAIL_SETTINGS],
            riskLevel: 'read',
            tier: 'extended',
            async handler(_input, ctx) {
                const auth = await ctx.getAuthClient([GMAIL_SETTINGS]);
                const gmail = google.gmail({ version: 'v1', auth: auth });
                const res = await gmail.users.settings.sendAs.list({ userId: 'me' }, { signal: ctx.abortSignal });
                return { sendAs: res.data.sendAs ?? [] };
            },
        },
        {
            name: 'google_gmail_list_forwarding_addresses',
            service: 'gmail',
            title: 'List Forwarding Addresses',
            description: 'List addresses the account forwards mail to (read-only; creation requires interactive Google verification).',
            inputSchema: z.object({}),
            requiredScopes: [GMAIL_SETTINGS],
            riskLevel: 'read',
            tier: 'extended',
            async handler(_input, ctx) {
                const auth = await ctx.getAuthClient([GMAIL_SETTINGS]);
                const gmail = google.gmail({ version: 'v1', auth: auth });
                const res = await gmail.users.settings.forwardingAddresses.list({ userId: 'me' }, { signal: ctx.abortSignal });
                return { forwardingAddresses: res.data.forwardingAddresses ?? [] };
            },
        },
        {
            name: 'google_gmail_batch_modify',
            service: 'gmail',
            title: 'Batch Modify Messages',
            description: 'Add/remove labels for up to 1000 messages at once (e.g. archive or apply a label to a batch).',
            inputSchema: z.object({
                messageIds: z.array(z.string().min(1)).min(1).max(1000),
                addLabelIds: z.array(z.string()).optional(),
                removeLabelIds: z.array(z.string()).optional(),
            }),
            requiredScopes: [GMAIL_MODIFY],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input, ctx) {
                if (!input.addLabelIds?.length && !input.removeLabelIds?.length) {
                    return { updated: 0, note: 'Nothing to do: no addLabelIds or removeLabelIds supplied.' };
                }
                const auth = await ctx.getAuthClient([GMAIL_MODIFY]);
                const headers = await auth.getRequestHeaders?.();
                if (!headers) {
                    throw new McpPlatformError('AUTH_REQUIRED', 'Failed to build OAuth headers for the Gmail batchModify call.');
                }
                const res = await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/batchModify', {
                    method: 'POST',
                    headers: { ...headers, 'content-type': 'application/json' },
                    body: JSON.stringify({
                        ids: input.messageIds,
                        addLabelIds: input.addLabelIds ?? [],
                        removeLabelIds: input.removeLabelIds ?? [],
                    }),
                    signal: ctx.abortSignal,
                });
                if (!res.ok) {
                    const detail = await res.text().catch(() => '');
                    throw new McpPlatformError('UPSTREAM_ERROR', `Gmail batchModify HTTP ${res.status}: ${detail.slice(0, 200)}`);
                }
                return { updated: input.messageIds.length };
            },
        },
        {
            name: 'google_gmail_batch_trash',
            service: 'gmail',
            title: 'Batch Trash Messages',
            description: 'Move up to 1000 messages to the trash in one call. [destructive]',
            inputSchema: z.object({
                messageIds: z.array(z.string().min(1)).min(1).max(1000),
            }),
            requiredScopes: [GMAIL_MODIFY],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input, ctx) {
                const auth = await ctx.getAuthClient([GMAIL_MODIFY]);
                const headers = await auth.getRequestHeaders?.();
                if (!headers) {
                    throw new McpPlatformError('AUTH_REQUIRED', 'Failed to build OAuth headers for the Gmail batchModify call.');
                }
                const res = await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/batchModify', {
                    method: 'POST',
                    headers: { ...headers, 'content-type': 'application/json' },
                    body: JSON.stringify({ ids: input.messageIds, addLabelIds: ['TRASH'] }),
                    signal: ctx.abortSignal,
                });
                if (!res.ok) {
                    const detail = await res.text().catch(() => '');
                    throw new McpPlatformError('UPSTREAM_ERROR', `Gmail batchModify HTTP ${res.status}: ${detail.slice(0, 200)}`);
                }
                return { trashed: input.messageIds.length };
            },
        },
    ],
};
//# sourceMappingURL=gmail-extra.js.map