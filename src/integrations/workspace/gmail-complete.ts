import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { bearerHeaders, pathSegment, restCall } from '../rest-helpers.js';
import type { IntegrationModule } from '../types.js';

/**
 * P1 #4 — Gmail completeness.
 *
 * Fills the user-facing holes in the Gmail module: drafts CRUD/send, labels
 * CRUD, message untrash/delete/batchDelete, thread lifecycle, auto-forwarding
 * and IMAP/POP settings. Every shape was verified against the live Gmail v1
 * Discovery document fetched 2026-12-21 (`users.drafts.*`, `users.labels.*`,
 * `users.messages.*`, `users.threads.*`, `users.settings.*`).
 *
 * Scopes are per-method from Discovery: `gmail.compose` for drafts,
 * `gmail.labels` for label mutations, `gmail.messages.delete` for irreversible
 * deletes, `gmail.modify` for soft mutations and `gmail.settings.sharing` for
 * auto-forwarding changes (the most security-sensitive Gmail setting).
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL_COMPOSE = 'https://www.googleapis.com/auth/gmail.compose';
const GMAIL_MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
const GMAIL_MESSAGES_DELETE = 'https://www.googleapis.com/auth/gmail.messages.delete';
const GMAIL_SETTINGS_BASIC = 'https://www.googleapis.com/auth/gmail.settings.basic';
const GMAIL_SETTINGS_SHARING = 'https://www.googleapis.com/auth/gmail.settings.sharing';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

function draftBody(input: { to: string; subject?: string; body: string; cc?: string; bcc?: string }): string {
  const headers = [
    `To: ${input.to}`,
    ...(input.subject ? [`Subject: ${input.subject}`] : []),
    ...(input.cc ? [`Cc: ${input.cc}`] : []),
    ...(input.bcc ? [`Bcc: ${input.bcc}`] : []),
    'Content-Type: text/plain; charset=UTF-8',
  ].join('\n');
  return Buffer.from(`${headers}\n\n${input.body}`).toString('base64url');
}

const draftMessageInput = {
  to: z.string().min(1).describe('Recipient email address.'),
  subject: z.string().max(500).optional(),
  body: z.string().min(1).describe('Plain-text body.'),
  cc: z.string().optional(),
  bcc: z.string().optional(),
};

export const gmailCompleteModule: IntegrationModule = {
  id: 'workspace:gmail-complete',
  category: 'workspace',
  displayName: 'Gmail Completeness (drafts, labels, lifecycle, settings)',
  mode: 'direct_rest',
  requiredScopes: [GMAIL_READ, GMAIL_COMPOSE, GMAIL_MODIFY, GMAIL_MESSAGES_DELETE, GMAIL_SETTINGS_BASIC, GMAIL_SETTINGS_SHARING],
  tools: [
    {
      name: 'google_gmail_list_drafts',
      service: 'gmail',
      title: 'List Gmail Drafts',
      description: 'List drafts (users.drafts.list) with optional query and pagination.',
      inputSchema: z.object({ maxResults: z.number().int().min(1).max(500).default(50), pageToken: z.string().optional(), q: z.string().optional() }),
      requiredScopes: [GMAIL_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_READ]);
        const url = new URL(`${BASE}/drafts`);
        url.searchParams.set('maxResults', String(input.maxResults));
        if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
        if (input.q) url.searchParams.set('q', input.q);
        return await restCall(url.toString(), { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_gmail_list_drafts', fetchFn);
      },
    },
    {
      name: 'google_gmail_get_draft',
      service: 'gmail',
      title: 'Get Gmail Draft',
      description: 'Fetch one draft by id (users.drafts.get).',
      inputSchema: z.object({ draftId: z.string().min(1), format: z.enum(['full', 'metadata', 'minimal', 'raw']).optional() }),
      requiredScopes: [GMAIL_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_READ]);
        const url = new URL(`${BASE}/drafts/${pathSegment(input.draftId, 'draftId')}`);
        if (input.format) url.searchParams.set('format', input.format);
        return await restCall(url.toString(), { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_gmail_get_draft', fetchFn);
      },
    },
    {
      name: 'google_gmail_update_draft',
      service: 'gmail',
      title: 'Update Gmail Draft',
      description: 'Replace the message of an existing draft (users.drafts.update, PUT).',
      inputSchema: z.object({ draftId: z.string().min(1), ...draftMessageInput }),
      requiredScopes: [GMAIL_COMPOSE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_COMPOSE]);
        const body = { id: input.draftId, message: { raw: draftBody(input) } };
        const url = `${BASE}/drafts/${pathSegment(input.draftId, 'draftId')}`;
        return await restCall(url, { method: 'PUT', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_gmail_update_draft', fetchFn);
      },
    },
    {
      name: 'google_gmail_delete_draft',
      service: 'gmail',
      title: 'Delete Gmail Draft',
      description: 'Permanently delete a draft (users.drafts.delete).',
      inputSchema: z.object({ draftId: z.string().min(1) }),
      requiredScopes: [GMAIL_COMPOSE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_COMPOSE]);
        const url = `${BASE}/drafts/${pathSegment(input.draftId, 'draftId')}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_gmail_delete_draft', fetchFn);
        return { deleted: input.draftId };
      },
    },
    {
      name: 'google_gmail_send_draft',
      service: 'gmail',
      title: 'Send Gmail Draft',
      description: 'Send an existing draft (users.drafts.send). Sends an external message — confirmation-gated.',
      inputSchema: z.object({ draftId: z.string().min(1), messageId: z.string().optional() }),
      requiredScopes: [GMAIL_COMPOSE],
      riskLevel: 'external_send',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_COMPOSE]);
        const body = { id: input.draftId, ...(input.messageId ? { messageId: input.messageId } : {}) };
        return await restCall(
          `${BASE}/drafts/send`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_gmail_send_draft',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gmail_create_label',
      service: 'gmail',
      title: 'Create Gmail Label',
      description: 'Create a label (users.labels.create). Required before a filter can target a new label.',
      inputSchema: z.object({
        name: z.string().min(1).max(100),
        labelListVisibility: z.enum(['labelShow', 'labelShowIfUnread', 'labelHide']).optional(),
        messageListVisibility: z.enum(['show', 'hide']).optional(),
        color: z.object({ textColor: z.string().optional(), backgroundColor: z.string().optional() }).optional(),
      }),
      requiredScopes: [GMAIL_MODIFY],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_MODIFY]);
        const body = {
          name: input.name,
          ...(input.labelListVisibility ? { labelListVisibility: input.labelListVisibility } : {}),
          ...(input.messageListVisibility ? { messageListVisibility: input.messageListVisibility } : {}),
          ...(input.color ? { color: input.color } : {}),
        };
        return await restCall(`${BASE}/labels`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_gmail_create_label', fetchFn);
      },
    },
    {
      name: 'google_gmail_get_label',
      service: 'gmail',
      title: 'Get Gmail Label',
      description: 'Fetch one label by id (users.labels.get).',
      inputSchema: z.object({ labelId: z.string().min(1) }),
      requiredScopes: [GMAIL_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_READ]);
        return await restCall(
          `${BASE}/labels/${pathSegment(input.labelId, 'labelId')}`,
          { method: 'GET', headers: await bearerHeaders(auth) },
          ctx,
          'google_gmail_get_label',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gmail_update_label',
      service: 'gmail',
      title: 'Update Gmail Label',
      description: 'Rename or reconfigure a label (users.labels.patch — partial update).',
      inputSchema: z.object({
        labelId: z.string().min(1),
        name: z.string().min(1).max(100).optional(),
        labelListVisibility: z.enum(['labelShow', 'labelShowIfUnread', 'labelHide']).optional(),
        messageListVisibility: z.enum(['show', 'hide']).optional(),
      }),
      requiredScopes: [GMAIL_MODIFY],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const body: Record<string, unknown> = {};
        if (input.name !== undefined) body.name = input.name;
        if (input.labelListVisibility !== undefined) body.labelListVisibility = input.labelListVisibility;
        if (input.messageListVisibility !== undefined) body.messageListVisibility = input.messageListVisibility;
        if (Object.keys(body).length === 0) {
          throw new McpPlatformError('INVALID_ARGUMENT', 'At least one label field is required for google_gmail_update_label.');
        }
        const auth = await ctx.getAuthClient([GMAIL_MODIFY]);
        return await restCall(
          `${BASE}/labels/${pathSegment(input.labelId, 'labelId')}`,
          { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_gmail_update_label',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gmail_delete_label',
      service: 'gmail',
      title: 'Delete Gmail Label',
      description: 'Permanently delete a label (users.labels.delete). Messages are not deleted.',
      inputSchema: z.object({ labelId: z.string().min(1) }),
      requiredScopes: [GMAIL_MODIFY],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_MODIFY]);
        await restCall(
          `${BASE}/labels/${pathSegment(input.labelId, 'labelId')}`,
          { method: 'DELETE', headers: await bearerHeaders(auth) },
          ctx,
          'google_gmail_delete_label',
          fetchFn,
        );
        return { deleted: input.labelId };
      },
    },
    {
      name: 'google_gmail_untrash_message',
      service: 'gmail',
      title: 'Untrash Gmail Message',
      description: 'Restore a message from the trash (users.messages.untrash).',
      inputSchema: z.object({ messageId: z.string().min(1) }),
      requiredScopes: [GMAIL_MODIFY],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_MODIFY]);
        return await restCall(
          `${BASE}/messages/${pathSegment(input.messageId, 'messageId')}/untrash`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_gmail_untrash_message',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gmail_delete_message',
      service: 'gmail',
      title: 'Delete Gmail Message',
      description: 'Permanently delete a message (users.messages.delete). Irreversible.',
      inputSchema: z.object({ messageId: z.string().min(1) }),
      requiredScopes: [GMAIL_MESSAGES_DELETE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_MESSAGES_DELETE]);
        await restCall(
          `${BASE}/messages/${pathSegment(input.messageId, 'messageId')}`,
          { method: 'DELETE', headers: await bearerHeaders(auth) },
          ctx,
          'google_gmail_delete_message',
          fetchFn,
        );
        return { deleted: input.messageId };
      },
    },
    {
      name: 'google_gmail_batch_delete_messages',
      service: 'gmail',
      title: 'Batch Delete Gmail Messages',
      description: 'Permanently delete up to 1000 messages (users.messages.batchDelete). Irreversible.',
      inputSchema: z.object({ messageIds: z.array(z.string().min(1)).min(1).max(1000) }),
      requiredScopes: [GMAIL_MESSAGES_DELETE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_MESSAGES_DELETE]);
        await restCall(
          `${BASE}/messages/batchDelete`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ ids: input.messageIds }) },
          ctx,
          'google_gmail_batch_delete_messages',
          fetchFn,
        );
        return { deleted: input.messageIds.length };
      },
    },
    {
      name: 'google_gmail_delete_thread',
      service: 'gmail',
      title: 'Delete Gmail Thread',
      description: 'Permanently delete a thread and all its messages (users.threads.delete). Irreversible.',
      inputSchema: z.object({ threadId: z.string().min(1) }),
      requiredScopes: [GMAIL_MESSAGES_DELETE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_MESSAGES_DELETE]);
        await restCall(
          `${BASE}/threads/${pathSegment(input.threadId, 'threadId')}`,
          { method: 'DELETE', headers: await bearerHeaders(auth) },
          ctx,
          'google_gmail_delete_thread',
          fetchFn,
        );
        return { deleted: input.threadId };
      },
    },
    {
      name: 'google_gmail_trash_thread',
      service: 'gmail',
      title: 'Trash Gmail Thread',
      description: 'Move a thread to the trash (users.threads.trash).',
      inputSchema: z.object({ threadId: z.string().min(1) }),
      requiredScopes: [GMAIL_MODIFY],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_MODIFY]);
        return await restCall(
          `${BASE}/threads/${pathSegment(input.threadId, 'threadId')}/trash`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_gmail_trash_thread',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gmail_untrash_thread',
      service: 'gmail',
      title: 'Untrash Gmail Thread',
      description: 'Restore a thread from the trash (users.threads.untrash).',
      inputSchema: z.object({ threadId: z.string().min(1) }),
      requiredScopes: [GMAIL_MODIFY],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_MODIFY]);
        return await restCall(
          `${BASE}/threads/${pathSegment(input.threadId, 'threadId')}/untrash`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_gmail_untrash_thread',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gmail_modify_thread',
      service: 'gmail',
      title: 'Modify Gmail Thread Labels',
      description: 'Add/remove labels on an entire thread (users.threads.modify).',
      inputSchema: z.object({
        threadId: z.string().min(1),
        addLabelIds: z.array(z.string().min(1)).optional(),
        removeLabelIds: z.array(z.string().min(1)).optional(),
      }),
      requiredScopes: [GMAIL_MODIFY],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        if (!input.addLabelIds?.length && !input.removeLabelIds?.length) {
          throw new McpPlatformError('INVALID_ARGUMENT', 'At least one of addLabelIds or removeLabelIds is required.');
        }
        const auth = await ctx.getAuthClient([GMAIL_MODIFY]);
        const body = {
          ...(input.addLabelIds?.length ? { addLabelIds: input.addLabelIds } : {}),
          ...(input.removeLabelIds?.length ? { removeLabelIds: input.removeLabelIds } : {}),
        };
        return await restCall(
          `${BASE}/threads/${pathSegment(input.threadId, 'threadId')}/modify`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_gmail_modify_thread',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gmail_get_auto_forwarding',
      service: 'gmail',
      title: 'Get Gmail Auto-Forwarding',
      description: 'Read the auto-forwarding setting — the most security-sensitive Gmail configuration.',
      inputSchema: z.object({}),
      requiredScopes: [GMAIL_SETTINGS_BASIC],
      riskLevel: 'read',
      tier: 'core',
      async handler(_input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_SETTINGS_BASIC]);
        return await restCall(`${BASE}/settings/autoForwarding`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_gmail_get_auto_forwarding', fetchFn);
      },
    },
    {
      name: 'google_gmail_update_auto_forwarding',
      service: 'gmail',
      title: 'Update Gmail Auto-Forwarding',
      description: 'Enable, disable or retarget auto-forwarding (users.settings.updateAutoForwarding). Destructive — mail can be exfiltrated to an external address.',
      inputSchema: z.object({
        enabled: z.boolean(),
        emailAddress: z.string().email().describe('Forwarding destination; required when enabled.'),
        disposition: z.enum(['leaveInInbox', 'archive', 'trash', 'markRead']).default('leaveInInbox'),
      }),
      requiredScopes: [GMAIL_SETTINGS_SHARING],
      riskLevel: 'destructive',
      tier: 'core',
      async handler(input, ctx) {
        if (input.enabled && !input.emailAddress) {
          throw new McpPlatformError('INVALID_ARGUMENT', 'emailAddress is required when auto-forwarding is enabled.');
        }
        const auth = await ctx.getAuthClient([GMAIL_SETTINGS_SHARING]);
        const body = { enabled: input.enabled, emailAddress: input.emailAddress, disposition: input.disposition };
        return await restCall(
          `${BASE}/settings/autoForwarding`,
          { method: 'PUT', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_gmail_update_auto_forwarding',
          fetchFn,
        );
      },
    },
    {
      name: 'google_gmail_get_imap',
      service: 'gmail',
      title: 'Get Gmail IMAP Settings',
      description: 'Read the mailbox IMAP access setting (users.settings.getImap).',
      inputSchema: z.object({}),
      requiredScopes: [GMAIL_SETTINGS_BASIC],
      riskLevel: 'read',
      tier: 'core',
      async handler(_input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_SETTINGS_BASIC]);
        return await restCall(`${BASE}/settings/imap`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_gmail_get_imap', fetchFn);
      },
    },
    {
      name: 'google_gmail_get_pop',
      service: 'gmail',
      title: 'Get Gmail POP Settings',
      description: 'Read the mailbox POP access setting (users.settings.getPop).',
      inputSchema: z.object({}),
      requiredScopes: [GMAIL_SETTINGS_BASIC],
      riskLevel: 'read',
      tier: 'core',
      async handler(_input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_SETTINGS_BASIC]);
        return await restCall(`${BASE}/settings/pop`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_gmail_get_pop', fetchFn);
      },
    },
    {
      name: 'google_gmail_stop_watch',
      service: 'gmail',
      title: 'Stop Gmail Watch',
      description: 'Stop the Gmail push notification stream (users.stop).',
      inputSchema: z.object({}),
      requiredScopes: [GMAIL_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(_input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_READ]);
        await restCall(`${BASE}/stop`, { method: 'POST', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_gmail_stop_watch', fetchFn);
        return { stopped: true };
      },
    },
  ],
};
