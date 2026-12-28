import { z } from 'zod';
import { McpPlatformError } from '../../../engine/errors.js';
import { headersToRecord } from '../../../auth/access-token.js';
import type { AnyToolDefinition } from '../../types.js';
import { cachedGoogleClient } from '../../google-clients.js';

const fetchFn: typeof fetch = globalThis.fetch;

const FORMS_RW = 'https://www.googleapis.com/auth/forms.body';
const KEEP_RW = 'https://www.googleapis.com/auth/keep';
const MEET_READ = 'https://www.googleapis.com/auth/meetings.space.readonly';

/** Service-specific slice of workspace:extras (split for maintainability). */
export const formsKeepMeetTools: AnyToolDefinition[] = [
    // --- Forms -------------------------------------------------------------------
    {
      name: 'google_forms_batch_update',
      service: 'forms',
      title: 'Forms Batch Update',
      description: 'Apply Forms API requests: createItem/updateItem/deleteItem/moveItem, updateFormInfo/settings. [destructive — requests may delete items; requires _confirm when REQUIRE_CONFIRMATION=true]',
      inputSchema: z.object({
        formId: z.string().min(1),
        requests: z.array(z.record(z.string(), z.unknown())).min(1).max(200),
      }),
      requiredScopes: [FORMS_RW],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FORMS_RW]);
        const forms = cachedGoogleClient('forms', 'v1', auth);
        const res = await forms.forms.batchUpdate(
          {
            formId: input.formId,
            requestBody: { requests: input.requests },
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_forms_create_watch',
      service: 'forms',
      title: 'Create Form Watch',
      description: 'Watch a form for responses (receives watch targets/expiration via the returned watch resource).',
      inputSchema: z.object({
        formId: z.string().min(1),
        // H-03: Watch.eventType is REQUIRED by the Forms v1 API.
        eventType: z.enum(['RESPONSES', 'SCHEMA']).describe('The event type the watch subscribes to.'),
        // H-03: the only WatchTarget field is `topic` (CloudPubsubTopic).
        pubsubTopic: z
          .string()
          .regex(/^projects\/[^/]+\/topics\/[^/]+$/, 'pubsubTopic must be projects/{project}/topics/{topic}.')
          .describe('Cloud Pub/Sub topic resource name.'),
      }),
      requiredScopes: [FORMS_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FORMS_RW]);
        const forms = cachedGoogleClient('forms', 'v1', auth);
        // H-03: WatchTarget has exactly one field, `topic`; eventType is required.
        const res = await forms.forms.watches.create(
          {
            formId: input.formId,
            requestBody: { watch: { eventType: input.eventType, target: { topic: { topicName: input.pubsubTopic } } } },
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },

    // --- Keep ---------------------------------------------------------------------
    {
      name: 'google_keep_update_note',
      service: 'keep',
      title: 'Update Note',
      description: 'Overwrite a Keep note\u0027s title and body text.',
      inputSchema: z.object({
        name: z.string().regex(/^notes\/[A-Za-z0-9_-]+$/),
        title: z.string().max(255).optional(),
        text: z.string().max(20_000).optional(),
      }),
      requiredScopes: [KEEP_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        if (!input.title && !input.text) {
          throw new McpPlatformError(
            'INVALID_ARGUMENT',
            'At least one of title or text is required for google_keep_update_note (an empty updateMask would send an empty PATCH).',
          );
        }
        const auth = await ctx.getAuthClient([KEEP_RW]);
        const headers = await (
          auth as unknown as { getRequestHeaders?: () => Promise<Headers | Record<string, string>> }
        ).getRequestHeaders?.();
        if (!headers) {
          throw new McpPlatformError('AUTH_REQUIRED', 'Failed to build OAuth headers for the Keep update call.');
        }
        // H-08: the Keep v1 Note schema has `title` at the note level and its
        // Section (`body`) has only `list` and `text` — there is no body.title.
        const mask = [input.title ? 'title' : null, input.text ? 'body.text' : null].filter(Boolean).join(',');
        const updateRes = await fetchFn(`https://keep.googleapis.com/v1/${
          input.name}?updateMask=${encodeURIComponent(mask)}`, {
            redirect: 'error',
          method: 'PATCH',
          headers: { ...headersToRecord(headers), 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(input.title ? { title: input.title } : {}),
            ...(input.text ? { body: { text: { text: input.text } } } : {}),
          }),
          signal: ctx.abortSignal,
        });
        if (!updateRes.ok) {
          const detail = await updateRes.text().catch(() => '');
          throw new McpPlatformError('UPSTREAM_ERROR', `Keep update HTTP ${updateRes.status}: ${detail.slice(0, 200)}`);
        }
        const updated = (await updateRes.json()) as { name?: string };
        return { name: updated.name ?? input.name };
      },
    },
    {
      name: 'google_keep_archive_note',
      service: 'keep',
      title: 'Trash/Untrash Note (Archive)',
      description:
        'Move a Keep note to the trash or restore it. The Keep v1 API has no separate archive state — the Note schema exposes only `trashed` — so this tool toggles `trashed` (the closest equivalent of archive/unarchive).',
      inputSchema: z.object({
        name: z.string().regex(/^notes\/[A-Za-z0-9_-]+$/),
        trashed: z.boolean().describe('true moves the note to the trash; false restores it.'),
      }),
      requiredScopes: [KEEP_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([KEEP_RW]);
        const headers = await (
          auth as unknown as { getRequestHeaders?: () => Promise<Headers | Record<string, string>> }
        ).getRequestHeaders?.();
        if (!headers) {
          throw new McpPlatformError('AUTH_REQUIRED', 'Failed to build OAuth headers for the Keep trash call.');
        }
        // H-08: updateMask=state with { state: 'ARCHIVED' | 'PINNED_AND_LISTED' }
        // was rejected — Keep's Note schema has `trashed`/`trashTime`, not `state`.
        const trashRes = await fetchFn(`https://keep.googleapis.com/v1/${
          input.name}?updateMask=trashed`, {
            redirect: 'error',
          method: 'PATCH',
          headers: { ...headersToRecord(headers), 'content-type': 'application/json' },
          body: JSON.stringify({ trashed: input.trashed }),
          signal: ctx.abortSignal,
        });
        if (!trashRes.ok) {
          const detail = await trashRes.text().catch(() => '');
          throw new McpPlatformError('UPSTREAM_ERROR', `Keep trash HTTP ${trashRes.status}: ${detail.slice(0, 200)}`);
        }
        const updated = (await trashRes.json()) as { name?: string; trashed?: boolean };
        return { name: updated.name ?? input.name, trashed: updated.trashed ?? input.trashed };
      },
    },

    // --- Meet ----------------------------------------------------------------------
    {
      name: 'google_meet_get_transcript',
      service: 'meet',
      title: 'Get Transcript Record',
      description: 'Get a Meet transcript record metadata (VTT payload URI and language).',
      inputSchema: z.object({
        name: z.string().regex(/^conferenceRecords\/[A-Za-z0-9_-]+\/transcripts\/[A-Za-z0-9_-]+$/),
      }),
      requiredScopes: [MEET_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([MEET_READ]);
        const meet = cachedGoogleClient('meet', 'v2', auth);
        const res = await meet.conferenceRecords.transcripts.get(
          { name: input.name },
          { signal: ctx.abortSignal },
        );
        return res.data;
      },
    },
    {
      name: 'google_meet_get_participant',
      service: 'meet',
      title: 'Get Meeting Participant',
      description: 'Get a single participant\u0027s session detail (joined/left times, signed-in user).',
      inputSchema: z.object({
        name: z.string().regex(/^conferenceRecords\/[A-Za-z0-9_-]+\/participants\/[A-Za-z0-9_-]+$/),
      }),
      requiredScopes: [MEET_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([MEET_READ]);
        const meet = cachedGoogleClient('meet', 'v2', auth);
        const res = await meet.conferenceRecords.participants.get(
          { name: input.name },
          { signal: ctx.abortSignal },
        );
        return res.data;
      },
    },

];
