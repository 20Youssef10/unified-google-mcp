import { z } from 'zod';
import { McpPlatformError } from '../../../engine/errors.js';
import type { AnyToolDefinition } from '../../types.js';
import { cachedGoogleClient } from '../../google-clients.js';

const CHAT_SPACES = 'https://www.googleapis.com/auth/chat.spaces';
const CHAT_SPACES_READ = 'https://www.googleapis.com/auth/chat.spaces.readonly';
const CONTACTS = 'https://www.googleapis.com/auth/contacts';
const CONTACTS_GROUPS = 'https://www.googleapis.com/auth/contactsgroups.readonly';

/** Service-specific slice of workspace:extras (split for maintainability). */
export const chatPeopleTools: AnyToolDefinition[] = [
    // --- Chat ------------------------------------------------------------------
    {
      name: 'google_chat_create_space',
      service: 'chat',
      title: 'Create Chat Space',
      description: 'Create a Google Chat space (named/unnamed) optionally with details and external invited users.',
      inputSchema: z.object({
        displayName: z.string().min(1).max(128).optional(),
        spaceType: z.enum(['SPACE', 'GROUP_CHAT', 'DIRECT_MESSAGE']).default('SPACE'),
        externalUserAllowed: z.boolean().default(false),
      }),
      requiredScopes: [CHAT_SPACES],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHAT_SPACES]);
        const chat = cachedGoogleClient('chat', 'v1', auth);
        const res = await chat.spaces.create(
          {
            requestBody: {
              spaceType: input.spaceType,
              displayName: input.displayName,
              externalUserAllowed: input.externalUserAllowed,
            },
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_chat_update_space',
      service: 'chat',
      title: 'Update Chat Space',
      description: 'Rename or edit a space\u0027s details.',
      inputSchema: z.object({
        name: z.string().regex(/^spaces\/[A-Za-z0-9_-]+$/),
        displayName: z.string().min(1).max(128).optional(),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/chat.spaces'],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        if (!input.displayName) {
          throw new McpPlatformError('INVALID_ARGUMENT', 'displayName is required for google_chat_update_space (an empty updateMask would send an empty PATCH).');
        }
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.spaces']);
        const chat = cachedGoogleClient('chat', 'v1', auth);
        const res = await chat.spaces.patch(
          {
            name: input.name,
            updateMask: input.displayName ? 'displayName' : undefined,
            requestBody: { displayName: input.displayName },
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_chat_edit_message',
      service: 'chat',
      title: 'Edit Chat Message',
      description: 'Edit a message previously sent by the app/bot in a space.',
      inputSchema: z.object({
        name: z.string().regex(/^spaces\/[A-Za-z0-9_-]+\/messages\/[A-Za-z0-9_-]+$/),
        text: z.string().min(1).max(4096),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/chat.messages'],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.messages']);
        const chat = cachedGoogleClient('chat', 'v1', auth);
        const res = await chat.spaces.messages.update(
          {
            name: input.name,
            updateMask: 'text',
            requestBody: { text: input.text },
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_chat_delete_message',
      service: 'chat',
      title: 'Delete Chat Message',
      description: 'Delete a message sent by the app/bot. [destructive]',
      inputSchema: z.object({
        name: z.string().regex(/^spaces\/[A-Za-z0-9_-]+\/messages\/[A-Za-z0-9_-]+$/),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/chat.messages'],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.messages']);
        const chat = cachedGoogleClient('chat', 'v1', auth);
        await chat.spaces.messages.delete({ name: input.name }, { signal: ctx.abortSignal });
        return { deleted: true, name: input.name };
      },
    },
    {
      name: 'google_chat_reply_in_thread',
      service: 'chat',
      title: 'Reply in Chat Thread',
      description: 'Reply to a message thread in Google Chat.',
      inputSchema: z.object({
        space: z.string().regex(/^spaces\/[A-Za-z0-9_-]+$/),
        threadKey: z.string().min(1).describe('Thread key of the message being replied to.'),
        text: z.string().min(1).max(4096),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/chat.messages.create'],
      riskLevel: 'external_send',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/chat.messages.create']);
        const chat = cachedGoogleClient('chat', 'v1', auth);
        const res = await chat.spaces.messages.create(
          {
            parent: input.space,
            threadKey: input.threadKey,
            messageId: `client-${Date.now()}`,
            requestBody: { text: input.text },
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },

    {
      name: 'google_chat_search_spaces',
      service: 'chat',
      title: 'Search Chat Spaces',
      description: 'Search Chat spaces by display name (Chat v1 spaces.search). Use for cross-service search fan-out and discovery.',
      inputSchema: z.object({
        query: z.string().max(500).optional().describe('Space name query; omit to list readable spaces.'),
        pageSize: z.number().int().min(1).max(200).default(50),
        orderBy: z.string().max(100).optional().describe('OrderBy supported by Chat (e.g. "displayName ASC").'),
        pageToken: z.string().optional(),
      }),
      // P0 #2: spaces.search accepts chat.spaces.readonly (and chat.admin.spaces.readonly).
      requiredScopes: [CHAT_SPACES_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHAT_SPACES_READ]);
        const chat = cachedGoogleClient('chat', 'v1', auth);
        const res = await chat.spaces.search(
          {
            ...(input.query ? { query: input.query } : {}),
            pageSize: input.pageSize,
            ...(input.orderBy ? { orderBy: input.orderBy } : {}),
            pageToken: input.pageToken,
          },
          { signal: ctx.abortSignal },
        );
        return { spaces: res.data.spaces ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },

    // --- People ------------------------------------------------------------------
    {
      name: 'google_people_create_contact',
      service: 'people',
      title: 'Create Contact',
      description: 'Create a contact in the account\u0027s "myContacts" group.',
      inputSchema: z.object({
        givenName: z.string().min(1).max(128),
        familyName: z.string().optional(),
        emailAddress: z.string().email().optional(),
        phoneNumber: z.string().optional(),
        organization: z.string().optional(),
        note: z.string().optional(),
      }),
      requiredScopes: [CONTACTS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CONTACTS]);
        const people = cachedGoogleClient('people', 'v1', auth);
        const names: Record<string, unknown>[] = [{ givenName: input.givenName, ...(input.familyName ? { familyName: input.familyName } : {}) }];
        const requestBody: Record<string, unknown> = { names };
        if (input.emailAddress) requestBody.emailAddresses = [{ value: input.emailAddress }];
        if (input.phoneNumber) requestBody.phoneNumbers = [{ value: input.phoneNumber }];
        if (input.organization) requestBody.organizations = [{ name: input.organization }];
        if (input.note) requestBody.biographies = [{ value: input.note }];
        const res = await people.people.createContact({ requestBody }, { signal: ctx.abortSignal });
        return { resourceName: (res).data.resourceName, names: (res).data.names };
      },
    },
    {
      name: 'google_people_update_contact',
      service: 'people',
      title: 'Update Contact',
      description: 'Update names/email/phone/notes of an existing contact (by resource name).',
      inputSchema: z.object({
        resourceName: z.string().regex(/^people\/[A-Za-z0-9_-]+$/),
        givenName: z.string().optional(),
        familyName: z.string().optional(),
        emailAddress: z.string().email().optional(),
        phoneNumber: z.string().optional(),
        note: z.string().optional(),
      }),
      requiredScopes: [CONTACTS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CONTACTS]);
        const people = cachedGoogleClient('people', 'v1', auth);
        const existing = await people.people.get(
          { resourceName: input.resourceName, personFields: 'names,emailAddresses,phoneNumbers,biographies' },
          { signal: ctx.abortSignal },
        );
        const names = (existing.data.names ?? []).map((n) => ({
          ...n,
          ...(input.givenName ? { givenName: input.givenName } : {}),
          ...(input.familyName ? { familyName: input.familyName } : {}),
        }));
        const requestBody: Record<string, unknown> = { names };
        if (input.emailAddress) requestBody.emailAddresses = [{ value: input.emailAddress }];
        if (input.phoneNumber) requestBody.phoneNumbers = [{ value: input.phoneNumber }];
        if (input.note) requestBody.biographies = [{ value: input.note }];
        // M-06: updatePersonFields is REQUIRED by people.updateContact, and it
        // restricts the replacement to the fields the caller actually changed
        // so untouched e-mail/phone/notes are preserved.
        const updatePersonFields: string[] = [];
        if (input.givenName || input.familyName) updatePersonFields.push('names');
        if (input.emailAddress) updatePersonFields.push('emailAddresses');
        if (input.phoneNumber) updatePersonFields.push('phoneNumbers');
        if (input.note) updatePersonFields.push('biographies');
        if (updatePersonFields.length === 0) {
          throw new McpPlatformError(
            'INVALID_ARGUMENT',
            'At least one of givenName, familyName, emailAddress, phoneNumber or note is required for google_people_update_contact.',
          );
        }
        const res = await people.people.updateContact(
          {
            resourceName: input.resourceName,
            updatePersonFields: updatePersonFields.join(','),
            personFields: 'names,emailAddresses,phoneNumbers,biographies',
            requestBody: requestBody,
          },
          { signal: ctx.abortSignal },
        );
        return { resourceName: (res).data.resourceName };
      },
    },
    {
      name: 'google_people_delete_contact',
      service: 'people',
      title: 'Delete Contact',
      description: 'Delete a contact. [destructive]',
      inputSchema: z.object({ resourceName: z.string().regex(/^people\/[A-Za-z0-9_-]+$/) }),
      requiredScopes: [CONTACTS],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CONTACTS]);
        const people = cachedGoogleClient('people', 'v1', auth);
        await people.people.deleteContact(
          { resourceName: input.resourceName },
          { signal: ctx.abortSignal },
        );
        return { deleted: true, resourceName: input.resourceName };
      },
    },
    {
      name: 'google_people_list_contact_groups',
      service: 'people',
      title: 'List Contact Groups',
      description: 'List contact groups (system groups like myContacts/starred plus user groups).',
      inputSchema: z.object({ pageSize: z.number().int().min(1).max(100).default(25) }),
      requiredScopes: [CONTACTS_GROUPS],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CONTACTS_GROUPS]);
        const people = cachedGoogleClient('people', 'v1', auth);
        const res = await people.contactGroups.list(
          { pageSize: input.pageSize, groupFields: 'clientData,groupType,memberCount,name' },
          { signal: ctx.abortSignal },
        );
        return { contactGroups: res.data.contactGroups ?? [] };
      },
    },

];
