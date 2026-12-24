import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { headersToRecord, mintAccessToken } from '../../auth/access-token.js';
import type { GoogleAuthClient, IntegrationModule } from '../types.js';
import { cachedGoogleClient } from '../google-clients.js';

/**
 * P0 #1 — eventing foundation.
 *
 * Workspace Events subscriptions plus the per-product change feeds that make
 * "tell me when…" possible without polling. All request shapes were verified
 * against the live Discovery documents fetched 2026-12-21:
 *   - workspaceevents v1 (served from https://workspaceevents.googleapis.com,
 *     NOT from www.googleapis.com — the public discovery directory points at
 *     the product host for this API)
 *   - gmail v1, drive v3, calendar v3, chat v1, driveactivity v2
 *
 * Workspace Events scopes are resource-specific. The subscription tools use
 * the three read scopes this server can consent to (Chat, Drive, Meet); a
 * token holding all three satisfies the API for any of those resource types.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const CHAT_SPACES_READ = 'https://www.googleapis.com/auth/chat.spaces.readonly';
const DRIVE_READ = 'https://www.googleapis.com/auth/drive.readonly';
const MEET_SPACE_READ = 'https://www.googleapis.com/auth/meetings.space.readonly';
const SUBSCRIPTION_SCOPES = [CHAT_SPACES_READ, DRIVE_READ, MEET_SPACE_READ] as const;

const GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly';
const CALENDAR_READ = 'https://www.googleapis.com/auth/calendar.readonly';
const CHAT_READ = 'https://www.googleapis.com/auth/chat.spaces.readonly';
const DRIVE_ACTIVITY_READ = 'https://www.googleapis.com/auth/drive.activity.readonly';

const WORKSPACE_EVENTS_URL = 'https://workspaceevents.googleapis.com/v1';
const DRIVE_ACTIVITY_URL = 'https://driveactivity.googleapis.com/v2/activity:query';

/** Cloud Pub/Sub topic resource names: projects/{p}/topics/{t}. */
const PUBSUB_TOPIC = /^projects\/[^/]+\/topics\/[^/]+$/;

function subscriptionName(name: string): string {
  if (!/^subscriptions\/[^/]+$/.test(name)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'subscription must be subscriptions/{id}.');
  }
  return name;
}

/** Build OAuth request headers for a raw REST call (Headers-aware — C-01). */
async function bearerHeaders(authClient: GoogleAuthClient): Promise<Record<string, string>> {
  const withHeaders = authClient as unknown as { getRequestHeaders?: () => Promise<Headers | Record<string, string>> };
  const raw = await withHeaders.getRequestHeaders?.();
  if (raw) return { ...headersToRecord(raw), 'content-type': 'application/json' };
  const token = await mintAccessToken(authClient, 'No access token available for the Workspace Events call.');
  return { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
}

async function restCall(
  url: string,
  init: RequestInit,
  ctx: { abortSignal: AbortSignal },
  toolName: string,
): Promise<unknown> {
  const res = await fetchFn(url, { ...init, redirect: 'error', signal: ctx.abortSignal });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    // Mirror the Discovery adapter's taxonomy so clients can branch on code.
    const code =
      res.status === 400
        ? 'INVALID_ARGUMENT'
        : res.status === 401
          ? 'AUTH_REQUIRED'
          : res.status === 403
            ? 'SCOPE_DENIED'
            : res.status === 404
              ? 'NOT_FOUND'
              : res.status === 429
                ? 'RATE_LIMITED'
                : 'UPSTREAM_ERROR';
    throw new McpPlatformError(code, `${toolName} HTTP ${res.status}: ${detail.slice(0, 200)}`, {
      retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
    });
  }
  if (res.status === 204) return {};
  return await res.json();
}

export const workspaceEventsModule: IntegrationModule = {
  id: 'workspace:events',
  category: 'workspace',
  displayName: 'Workspace Events & Change Feeds',
  mode: 'direct_rest',
  requiredScopes: [...SUBSCRIPTION_SCOPES, GMAIL_READ, DRIVE_READ, CALENDAR_READ, CHAT_READ, DRIVE_ACTIVITY_READ],
  tools: [
    {
      name: 'google_workspace_subscribe',
      service: 'workspace_events',
      title: 'Create Workspace Subscription',
      description:
        'Create a Workspace Events subscription for a Chat space, Drive resource or Meet space, delivering events to a Cloud Pub/Sub topic. Requires the Pub/Sub topic to grant the Workspace service agent publish permission.',
      inputSchema: z.object({
        targetResource: z
          .string()
          .min(1)
          .describe('Resource to monitor: //chat.googleapis.com/spaces/{space}, //drive.googleapis.com/... or //meet.googleapis.com/...'),
        eventTypes: z.array(z.string().min(1)).min(1).max(100).describe('Event types, e.g. google.workspace.chat.message.v1.created.'),
        pubsubTopic: z.string().regex(PUBSUB_TOPIC).describe('Cloud Pub/Sub topic: projects/{project}/topics/{topic}.'),
        ttl: z.string().regex(/^\d+s$/).optional().describe('Subscription lifetime as a duration, e.g. 3600s.'),
      }),
      requiredScopes: [...SUBSCRIPTION_SCOPES],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([...SUBSCRIPTION_SCOPES]);
        const headers = await bearerHeaders(auth);
        const body = {
          targetResource: input.targetResource,
          eventTypes: input.eventTypes,
          notificationEndpoint: { pubsubTopic: input.pubsubTopic },
          ...(input.ttl ? { ttl: input.ttl } : {}),
        };
        return await restCall(
          `${WORKSPACE_EVENTS_URL}/subscriptions`,
          { method: 'POST', headers, body: JSON.stringify(body) },
          ctx,
          'google_workspace_subscribe',
        );
      },
    },
    {
      name: 'google_workspace_list_subscriptions',
      service: 'workspace_events',
      title: 'List Workspace Subscriptions',
      description: 'List Workspace Events subscriptions visible to the authenticated user.',
      inputSchema: z.object({ pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [...SUBSCRIPTION_SCOPES],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([...SUBSCRIPTION_SCOPES]);
        const url = new URL(`${WORKSPACE_EVENTS_URL}/subscriptions`);
        url.searchParams.set('pageSize', String(input.pageSize));
        if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
        return await restCall(url.toString(), { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_workspace_list_subscriptions');
      },
    },
    {
      name: 'google_workspace_get_subscription',
      service: 'workspace_events',
      title: 'Get Workspace Subscription',
      description: 'Fetch one Workspace Events subscription by name.',
      inputSchema: z.object({ subscription: z.string().min(1).describe('subscriptions/{id}.') }),
      requiredScopes: [...SUBSCRIPTION_SCOPES],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const name = subscriptionName(input.subscription);
        const auth = await ctx.getAuthClient([...SUBSCRIPTION_SCOPES]);
        return await restCall(
          `${WORKSPACE_EVENTS_URL}/${name}`,
          { method: 'GET', headers: await bearerHeaders(auth) },
          ctx,
          'google_workspace_get_subscription',
        );
      },
    },
    {
      name: 'google_workspace_delete_subscription',
      service: 'workspace_events',
      title: 'Delete Workspace Subscription',
      description: 'Permanently delete a Workspace Events subscription.',
      inputSchema: z.object({ subscription: z.string().min(1).describe('subscriptions/{id}.') }),
      requiredScopes: [...SUBSCRIPTION_SCOPES],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const name = subscriptionName(input.subscription);
        const auth = await ctx.getAuthClient([...SUBSCRIPTION_SCOPES]);
        await restCall(
          `${WORKSPACE_EVENTS_URL}/${name}`,
          { method: 'DELETE', headers: await bearerHeaders(auth) },
          ctx,
          'google_workspace_delete_subscription',
        );
        return { deleted: name };
      },
    },
    {
      name: 'google_workspace_reactivate_subscription',
      service: 'workspace_events',
      title: 'Reactivate Workspace Subscription',
      description: 'Reactivate a suspended Workspace Events subscription.',
      inputSchema: z.object({ subscription: z.string().min(1).describe('subscriptions/{id}.') }),
      requiredScopes: [...SUBSCRIPTION_SCOPES],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const name = subscriptionName(input.subscription);
        const auth = await ctx.getAuthClient([...SUBSCRIPTION_SCOPES]);
        return await restCall(
          `${WORKSPACE_EVENTS_URL}/${name}:reactivate`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_workspace_reactivate_subscription',
        );
      },
    },
    {
      name: 'google_gmail_watch',
      service: 'gmail',
      title: 'Watch Gmail Mailbox',
      description: 'Start a Gmail push notification stream for a mailbox, delivered to a Cloud Pub/Sub topic.',
      inputSchema: z.object({
        topicName: z.string().regex(PUBSUB_TOPIC).describe('Cloud Pub/Sub topic: projects/{project}/topics/{topic}.'),
        labelIds: z.array(z.string().min(1)).optional().describe('Only watch changes to these labels.'),
        labelFilterBehavior: z.enum(['INCLUDE', 'EXCLUDE']).optional(),
      }),
      requiredScopes: [GMAIL_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_READ]);
        const gmail = cachedGoogleClient('gmail', 'v1', auth);
        const res = await gmail.users.watch(
          {
            userId: 'me',
            requestBody: {
              topicName: input.topicName,
              ...(input.labelIds ? { labelIds: input.labelIds } : {}),
              ...(input.labelFilterBehavior ? { labelFilterBehavior: input.labelFilterBehavior } : {}),
            },
          },
          { signal: ctx.abortSignal },
        );
        return res.data;
      },
    },
    {
      name: 'google_gmail_history_list',
      service: 'gmail',
      title: 'List Gmail History Records',
      description: 'List mailbox changes since a historyId (incremental sync; pairs with google_gmail_watch and google_gmail_get_profile).',
      inputSchema: z.object({
        startHistoryId: z.string().min(1),
        labelId: z.string().optional(),
        historyTypes: z.array(z.enum(['messageAdded', 'messageDeleted', 'labelAdded', 'labelRemoved'])).optional(),
        maxResults: z.number().int().min(1).max(500).default(100),
        pageToken: z.string().optional(),
      }),
      requiredScopes: [GMAIL_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_READ]);
        const gmail = cachedGoogleClient('gmail', 'v1', auth);
        const res = await gmail.users.history.list(
          {
            userId: 'me',
            startHistoryId: input.startHistoryId,
            ...(input.labelId ? { labelId: input.labelId } : {}),
            ...(input.historyTypes ? { historyTypes: input.historyTypes } : {}),
            maxResults: input.maxResults,
            pageToken: input.pageToken,
          },
          { signal: ctx.abortSignal },
        );
        return { history: res.data.history ?? [], historyId: res.data.historyId, nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },
    {
      name: 'google_gmail_get_profile',
      service: 'gmail',
      title: 'Get Gmail Profile',
      description: 'Return the authenticated mailbox email address, current historyId and message/thread counts.',
      inputSchema: z.object({}),
      requiredScopes: [GMAIL_READ],
      riskLevel: 'read',
      tier: 'core',
      async handler(_input, ctx) {
        const auth = await ctx.getAuthClient([GMAIL_READ]);
        const gmail = cachedGoogleClient('gmail', 'v1', auth);
        const res = await gmail.users.getProfile({ userId: 'me' }, { signal: ctx.abortSignal });
        return res.data;
      },
    },
    {
      name: 'google_drive_changes_list',
      service: 'drive',
      title: 'List Drive Changes',
      description: 'List Drive changes since a page token (incremental sync; pair with google_drive_changes_get_start_page_token).',
      inputSchema: z.object({
        pageToken: z.string().min(1),
        pageSize: z.number().int().min(1).max(500).default(100),
        includeRemoved: z.boolean().default(true),
        includeItemsFromAllDrives: z.boolean().default(true),
        supportsAllDrives: z.boolean().default(true),
      }),
      requiredScopes: [DRIVE_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_READ]);
        const drive = cachedGoogleClient('drive', 'v3', auth);
        const res = await drive.changes.list(
          {
            pageToken: input.pageToken,
            pageSize: input.pageSize,
            includeRemoved: input.includeRemoved,
            includeItemsFromAllDrives: input.includeItemsFromAllDrives,
            supportsAllDrives: input.supportsAllDrives,
            fields: 'nextPageToken,newStartPageToken,changes(changeType,fileId,file(id,name,mimeType,modifiedTime),removed,driveId)',
          },
          { signal: ctx.abortSignal },
        );
        return {
          changes: res.data.changes ?? [],
          nextPageToken: res.data.nextPageToken ?? undefined,
          newStartPageToken: res.data.newStartPageToken ?? undefined,
        };
      },
    },
    {
      name: 'google_drive_changes_get_start_page_token',
      service: 'drive',
      title: 'Get Drive Start Page Token',
      description: 'Get the page token from which to start reading the Drive change feed.',
      inputSchema: z.object({ supportsAllDrives: z.boolean().default(true) }),
      requiredScopes: [DRIVE_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_READ]);
        const drive = cachedGoogleClient('drive', 'v3', auth);
        const res = await drive.changes.getStartPageToken(
          { supportsAllDrives: input.supportsAllDrives },
          { signal: ctx.abortSignal },
        );
        return { startPageToken: res.data.startPageToken };
      },
    },
    {
      name: 'google_calendar_watch',
      service: 'calendar',
      title: 'Watch Calendar Events',
      description: 'Start a Calendar events push notification stream to a Cloud Pub/Sub channel.',
      inputSchema: z.object({
        calendarId: z.string().default('primary'),
        id: z.string().min(1).describe('Client-generated channel id (UUID recommended).'),
        address: z.string().url().describe('Webhook URL that receives notifications.'),
        ttl: z.string().regex(/^\d+s$/).optional().describe('Channel lifetime, e.g. 86400s.'),
      }),
      requiredScopes: [CALENDAR_READ],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CALENDAR_READ]);
        const calendar = cachedGoogleClient('calendar', 'v3', auth);
        const res = await calendar.events.watch(
          {
            calendarId: input.calendarId,
            requestBody: {
              id: input.id,
              type: 'web_hook',
              address: input.address,
              ...(input.ttl ? { ttl: input.ttl } : {}),
            },
          },
          { signal: ctx.abortSignal },
        );
        return res.data;
      },
    },
    {
      name: 'google_chat_space_events_list',
      service: 'chat',
      title: 'List Chat Space Events',
      description: 'List space events (membership, message and reaction changes) for a Chat space.',
      inputSchema: z.object({
        parent: z.string().regex(/^spaces\/[^/]+$/).describe('Chat space resource: spaces/{space}.'),
        filter: z.string().max(2000).optional().describe('Event type filter, e.g. google.workspace.chat.message.v1.created.'),
        pageSize: z.number().int().min(1).max(200).default(50),
        pageToken: z.string().optional(),
      }),
      requiredScopes: [CHAT_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHAT_READ]);
        const chat = cachedGoogleClient('chat', 'v1', auth);
        const res = await chat.spaces.spaceEvents.list(
          {
            parent: input.parent,
            ...(input.filter ? { filter: input.filter } : {}),
            pageSize: input.pageSize,
            pageToken: input.pageToken,
          },
          { signal: ctx.abortSignal },
        );
        return { spaceEvents: res.data.spaceEvents ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },
    {
      name: 'google_drive_activity_query',
      service: 'drive_activity',
      title: 'Query Drive Activity',
      description: 'Query who changed which Drive file and when (Drive Activity API v2 audit trail).',
      inputSchema: z.object({
        itemName: z.string().min(1).optional().describe('Drive item to filter, e.g. items/1abc... .'),
        actorEmail: z.string().email().optional().describe('Only actions by this user.'),
        timeRange: z
          .object({ start: z.string().optional(), end: z.string().optional() })
          .optional()
          .describe('RFC3339 start/end bounds.'),
        pageSize: z.number().int().min(1).max(100).default(50),
        pageToken: z.string().optional(),
      }),
      requiredScopes: [DRIVE_ACTIVITY_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_ACTIVITY_READ]);
        const headers = await bearerHeaders(auth);
        const filter: Record<string, unknown> = {};
        if (input.itemName) filter.itemName = input.itemName;
        if (input.actorEmail) filter.actor = { user: { emailAddress: input.actorEmail } };
        if (input.timeRange?.start || input.timeRange?.end) {
          filter.timeRange = {
            ...(input.timeRange.start ? { startTime: input.timeRange.start } : {}),
            ...(input.timeRange.end ? { endTime: input.timeRange.end } : {}),
          };
        }
        const body = {
          ...(Object.keys(filter).length ? { filter } : {}),
          pageSize: input.pageSize,
          ...(input.pageToken ? { pageToken: input.pageToken } : {}),
        };
        return await restCall(
          DRIVE_ACTIVITY_URL,
          { method: 'POST', headers, body: JSON.stringify(body) },
          ctx,
          'google_drive_activity_query',
        );
      },
    },
  ],
};
