import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { bearerHeaders, pathSegment, restCall } from '../rest-helpers.js';
import type { IntegrationModule } from '../types.js';

/**
 * P1 #5 — Admin & identity management.
 *
 * Covers the read-only Admin SDK gap: Directory user/group lifecycle, group
 * membership, org units, Alert Center, Groups Settings and Cloud Identity
 * device wipe/block/approve. Every shape was verified against live Discovery
 * documents fetched 2026-12-21 (admin directory_v1, alertcenter v1beta1,
 * groupssettings v1, cloudidentity v1).
 *
 * High-blast-radius operations (user deletion, group deletion, device wipe,
 * Alert Center deletion, makeAdmin) are classified `destructive` and are
 * confirmation-gated when REQUIRE_CONFIRMATION=true.
 *
 * Alert Center (`apps.alerts`) and Groups Settings (`apps.groups.settings`)
 * have NO read-only OAuth variant in Discovery, so their read operations are
 * classified `write` (same rule as H-10 for YouTube comments) — they stay out
 * of READ_ONLY and never advertise readOnlyHint.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const ADMIN_USER = 'https://www.googleapis.com/auth/admin.directory.user';
const ADMIN_USER_READ = 'https://www.googleapis.com/auth/admin.directory.user.readonly';
const ADMIN_USER_SECURITY = 'https://www.googleapis.com/auth/admin.directory.user.security';
const ADMIN_USER_ALIAS = 'https://www.googleapis.com/auth/admin.directory.user.alias';
const ADMIN_USER_ALIAS_READ = 'https://www.googleapis.com/auth/admin.directory.user.alias.readonly';
const ADMIN_GROUP = 'https://www.googleapis.com/auth/admin.directory.group';
const ADMIN_GROUP_READ = 'https://www.googleapis.com/auth/admin.directory.group.readonly';
const ADMIN_GROUP_MEMBER = 'https://www.googleapis.com/auth/admin.directory.group.member';
const ADMIN_GROUP_MEMBER_READ = 'https://www.googleapis.com/auth/admin.directory.group.member.readonly';
const ADMIN_ORGUNIT = 'https://www.googleapis.com/auth/admin.directory.orgunit';
const ADMIN_ORGUNIT_READ = 'https://www.googleapis.com/auth/admin.directory.orgunit.readonly';
const APPS_ALERTS = 'https://www.googleapis.com/auth/apps.alerts';
const APPS_GROUP_SETTINGS = 'https://www.googleapis.com/auth/apps.groups.settings';
const CI_DEVICES = 'https://www.googleapis.com/auth/cloud-identity.devices';
const CI_DEVICES_READ = 'https://www.googleapis.com/auth/cloud-identity.devices.readonly';
const CI_DEVICE_LOOKUP = 'https://www.googleapis.com/auth/cloud-identity.devices.lookup';

const DIR = 'https://admin.googleapis.com/admin/directory/v1';
const ALERTS = 'https://alertcenter.googleapis.com/v1beta1';
const GSETTINGS = 'https://groups.googleapis.com/groups/v1/groups';
const CI = 'https://cloudidentity.googleapis.com/v1';

/** User key (primary email or immutable id) — no slashes. */
function userKey(value: string): string {
  return pathSegment(value, 'userKey');
}

export const adminIdentityModule: IntegrationModule = {
  id: 'workspace:admin-identity',
  category: 'workspace',
  displayName: 'Admin & Identity Management (Directory, Groups, Alert Center, Devices)',
  mode: 'direct_rest',
  requiredScopes: [
    ADMIN_USER, ADMIN_USER_READ, ADMIN_USER_SECURITY, ADMIN_USER_ALIAS, ADMIN_USER_ALIAS_READ,
    ADMIN_GROUP, ADMIN_GROUP_READ, ADMIN_GROUP_MEMBER, ADMIN_GROUP_MEMBER_READ,
    ADMIN_ORGUNIT, ADMIN_ORGUNIT_READ, APPS_ALERTS, APPS_GROUP_SETTINGS, CI_DEVICES, CI_DEVICES_READ, CI_DEVICE_LOOKUP,
  ],
  tools: [
    // --- Directory users -------------------------------------------------------
    {
      name: 'google_admin_create_user',
      service: 'admin_directory',
      title: 'Create Directory User',
      description: 'Create a Workspace user (directory.users.insert).',
      inputSchema: z.object({
        primaryEmail: z.string().email(),
        givenName: z.string().min(1),
        familyName: z.string().min(1),
        password: z.string().min(8).describe('Initial password; hashed at rest by Google.'),
        suspended: z.boolean().default(false),
      }),
      requiredScopes: [ADMIN_USER],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_USER]);
        const body = {
          primaryEmail: input.primaryEmail,
          name: { givenName: input.givenName, familyName: input.familyName },
          password: input.password,
          suspended: input.suspended,
        };
        return await restCall(`${DIR}/users`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_admin_create_user', fetchFn);
      },
    },
    {
      name: 'google_admin_update_user',
      service: 'admin_directory',
      title: 'Update Directory User',
      description: 'Patch a Workspace user (directory.users.patch) — e.g. name, suspended state or recovery email.',
      inputSchema: z.object({
        userKey: z.string().min(1),
        givenName: z.string().optional(),
        familyName: z.string().optional(),
        suspended: z.boolean().optional(),
        recoveryEmail: z.string().email().optional(),
      }),
      requiredScopes: [ADMIN_USER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const body: Record<string, unknown> = {};
        if (input.givenName !== undefined || input.familyName !== undefined) {
          body.name = {
            ...(input.givenName !== undefined ? { givenName: input.givenName } : {}),
            ...(input.familyName !== undefined ? { familyName: input.familyName } : {}),
          };
        }
        if (input.suspended !== undefined) body.suspended = input.suspended;
        if (input.recoveryEmail !== undefined) body.recoveryEmail = input.recoveryEmail;
        if (Object.keys(body).length === 0) throw new McpPlatformError('INVALID_ARGUMENT', 'At least one user field is required.');
        const auth = await ctx.getAuthClient([ADMIN_USER]);
        return await restCall(
          `${DIR}/users/${userKey(input.userKey)}`,
          { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_admin_update_user',
          fetchFn,
        );
      },
    },
    {
      name: 'google_admin_suspend_user',
      service: 'admin_directory',
      title: 'Suspend / Unsuspend Directory User',
      description: 'Set a user\'s suspended flag (directory.users.patch). Fastest way to disable an account.',
      inputSchema: z.object({ userKey: z.string().min(1), suspended: z.boolean() }),
      requiredScopes: [ADMIN_USER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_USER]);
        return await restCall(
          `${DIR}/users/${userKey(input.userKey)}`,
          { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify({ suspended: input.suspended }) },
          ctx,
          'google_admin_suspend_user',
          fetchFn,
        );
      },
    },
    {
      name: 'google_admin_sign_out_user',
      service: 'admin_directory',
      title: 'Sign Out Directory User',
      description: 'Sign a user out of all devices and sessions (directory.users.signOut).',
      inputSchema: z.object({ userKey: z.string().min(1) }),
      requiredScopes: [ADMIN_USER_SECURITY],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_USER_SECURITY]);
        await restCall(
          `${DIR}/users/${userKey(input.userKey)}/signOut`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_admin_sign_out_user',
          fetchFn,
        );
        return { signedOut: input.userKey };
      },
    },
    {
      name: 'google_admin_delete_user',
      service: 'admin_directory',
      title: 'Delete Directory User',
      description: 'Permanently delete a Directory user (directory.users.delete). Irreversible beyond the 5-day undelete window.',
      inputSchema: z.object({ userKey: z.string().min(1) }),
      requiredScopes: [ADMIN_USER],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_USER]);
        await restCall(`${DIR}/users/${userKey(input.userKey)}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_admin_delete_user', fetchFn);
        return { deleted: input.userKey };
      },
    },
    {
      name: 'google_admin_undelete_user',
      service: 'admin_directory',
      title: 'Undelete Directory User',
      description: 'Restore a recently deleted user (directory.users.undelete).',
      inputSchema: z.object({ userKey: z.string().min(1), orgUnitPath: z.string().optional() }),
      requiredScopes: [ADMIN_USER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_USER]);
        const body = input.orgUnitPath ? { orgUnitPath: input.orgUnitPath } : {};
        return await restCall(
          `${DIR}/users/${userKey(input.userKey)}/undelete`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_admin_undelete_user',
          fetchFn,
        );
      },
    },
    {
      name: 'google_admin_list_user_aliases',
      service: 'admin_directory',
      title: 'List Directory User Aliases',
      description: 'List a user\'s aliases (directory.users.aliases.list).',
      inputSchema: z.object({ userKey: z.string().min(1) }),
      requiredScopes: [ADMIN_USER_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_USER_READ]);
        const data = (await restCall(
          `${DIR}/users/${userKey(input.userKey)}/aliases`,
          { method: 'GET', headers: await bearerHeaders(auth) },
          ctx,
          'google_admin_list_user_aliases',
          fetchFn,
        )) as { aliases?: string[] };
        return { aliases: data.aliases ?? [] };
      },
    },
    {
      name: 'google_admin_add_user_alias',
      service: 'admin_directory',
      title: 'Add Directory User Alias',
      description: 'Add an alias to a user (directory.users.aliases.insert).',
      inputSchema: z.object({ userKey: z.string().min(1), alias: z.string().email() }),
      requiredScopes: [ADMIN_USER_ALIAS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_USER_ALIAS]);
        return await restCall(
          `${DIR}/users/${userKey(input.userKey)}/aliases`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ alias: input.alias }) },
          ctx,
          'google_admin_add_user_alias',
          fetchFn,
        );
      },
    },
    {
      name: 'google_admin_delete_user_alias',
      service: 'admin_directory',
      title: 'Delete Directory User Alias',
      description: 'Remove a user alias (directory.users.aliases.delete).',
      inputSchema: z.object({ userKey: z.string().min(1), alias: z.string().email() }),
      requiredScopes: [ADMIN_USER_ALIAS],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_USER_ALIAS]);
        await restCall(
          `${DIR}/users/${userKey(input.userKey)}/aliases/${pathSegment(input.alias, 'alias')}`,
          { method: 'DELETE', headers: await bearerHeaders(auth) },
          ctx,
          'google_admin_delete_user_alias',
          fetchFn,
        );
        return { deleted: input.alias };
      },
    },
    // --- Directory groups & membership ----------------------------------------
    {
      name: 'google_admin_create_group',
      service: 'admin_directory',
      title: 'Create Directory Group',
      description: 'Create a Workspace group (directory.groups.insert).',
      inputSchema: z.object({
        email: z.string().email(),
        name: z.string().min(1),
        description: z.string().max(1000).optional(),
      }),
      requiredScopes: [ADMIN_GROUP],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_GROUP]);
        const body = { email: input.email, name: input.name, ...(input.description ? { description: input.description } : {}) };
        return await restCall(`${DIR}/groups`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_admin_create_group', fetchFn);
      },
    },
    {
      name: 'google_admin_update_group',
      service: 'admin_directory',
      title: 'Update Directory Group',
      description: 'Patch a group (directory.groups.patch).',
      inputSchema: z.object({
        groupKey: z.string().min(1),
        name: z.string().optional(),
        description: z.string().max(1000).optional(),
      }),
      requiredScopes: [ADMIN_GROUP],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const body: Record<string, unknown> = {};
        if (input.name !== undefined) body.name = input.name;
        if (input.description !== undefined) body.description = input.description;
        if (Object.keys(body).length === 0) throw new McpPlatformError('INVALID_ARGUMENT', 'At least one group field is required.');
        const auth = await ctx.getAuthClient([ADMIN_GROUP]);
        return await restCall(
          `${DIR}/groups/${pathSegment(input.groupKey, 'groupKey')}`,
          { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_admin_update_group',
          fetchFn,
        );
      },
    },
    {
      name: 'google_admin_delete_group',
      service: 'admin_directory',
      title: 'Delete Directory Group',
      description: 'Permanently delete a group (directory.groups.delete).',
      inputSchema: z.object({ groupKey: z.string().min(1) }),
      requiredScopes: [ADMIN_GROUP],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_GROUP]);
        await restCall(`${DIR}/groups/${pathSegment(input.groupKey, 'groupKey')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_admin_delete_group', fetchFn);
        return { deleted: input.groupKey };
      },
    },
    {
      name: 'google_admin_get_group',
      service: 'admin_directory',
      title: 'Get Directory Group',
      description: 'Fetch one group (directory.groups.get).',
      inputSchema: z.object({ groupKey: z.string().min(1) }),
      requiredScopes: [ADMIN_GROUP_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_GROUP_READ]);
        return await restCall(`${DIR}/groups/${pathSegment(input.groupKey, 'groupKey')}`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_admin_get_group', fetchFn);
      },
    },
    {
      name: 'google_admin_list_group_members',
      service: 'admin_directory',
      title: 'List Directory Group Members',
      description: 'List a group\'s members (directory.members.list).',
      inputSchema: z.object({ groupKey: z.string().min(1), maxResults: z.number().int().min(1).max(200).default(100), pageToken: z.string().optional() }),
      requiredScopes: [ADMIN_GROUP_MEMBER_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_GROUP_MEMBER_READ]);
        const url = new URL(`${DIR}/groups/${pathSegment(input.groupKey, 'groupKey')}/members`);
        url.searchParams.set('maxResults', String(input.maxResults));
        if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
        return await restCall(url.toString(), { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_admin_list_group_members', fetchFn);
      },
    },
    {
      name: 'google_admin_add_group_member',
      service: 'admin_directory',
      title: 'Add Directory Group Member',
      description: 'Add a member (user, group or external) to a group (directory.members.insert).',
      inputSchema: z.object({
        groupKey: z.string().min(1),
        email: z.string().email(),
        role: z.enum(['OWNER', 'MANAGER', 'MEMBER']).default('MEMBER'),
        deliverySettings: z.enum(['ALL_MAIL', 'DAILY', 'DIGEST', 'NONE']).optional(),
      }),
      requiredScopes: [ADMIN_GROUP_MEMBER],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_GROUP_MEMBER]);
        const body = {
          email: input.email,
          role: input.role,
          type: 'USER',
          ...(input.deliverySettings ? { delivery_settings: input.deliverySettings } : {}),
        };
        return await restCall(
          `${DIR}/groups/${pathSegment(input.groupKey, 'groupKey')}/members`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_admin_add_group_member',
          fetchFn,
        );
      },
    },
    {
      name: 'google_admin_delete_group_member',
      service: 'admin_directory',
      title: 'Delete Directory Group Member',
      description: 'Remove a member from a group (directory.members.delete).',
      inputSchema: z.object({ groupKey: z.string().min(1), memberKey: z.string().min(1) }),
      requiredScopes: [ADMIN_GROUP_MEMBER],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_GROUP_MEMBER]);
        const url = `${DIR}/groups/${pathSegment(input.groupKey, 'groupKey')}/members/${pathSegment(input.memberKey, 'memberKey')}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_admin_delete_group_member', fetchFn);
        return { deleted: input.memberKey };
      },
    },
    {
      name: 'google_admin_has_group_member',
      service: 'admin_directory',
      title: 'Check Directory Group Membership',
      description: 'Check whether an address is a member of a group (directory.members.hasMember).',
      inputSchema: z.object({ groupKey: z.string().min(1), memberKey: z.string().min(1) }),
      requiredScopes: [ADMIN_GROUP_MEMBER_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_GROUP_MEMBER_READ]);
        const url = `${DIR}/groups/${pathSegment(input.groupKey, 'groupKey')}/hasMember/${pathSegment(input.memberKey, 'memberKey')}`;
        const data = (await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_admin_has_group_member', fetchFn)) as { isMember?: boolean };
        return { isMember: data.isMember === true };
      },
    },
    // --- Org units -------------------------------------------------------------
    {
      name: 'google_admin_create_org_unit',
      service: 'admin_directory',
      title: 'Create Org Unit',
      description: 'Create an organisational unit (directory.orgunits.insert).',
      inputSchema: z.object({ customerId: z.string().default('my_customer'), name: z.string().min(1), parentOrgUnitPath: z.string().default('/') }),
      requiredScopes: [ADMIN_ORGUNIT],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_ORGUNIT]);
        const body = { name: input.name, parentOrgUnitPath: input.parentOrgUnitPath };
        return await restCall(
          `${DIR}/customer/${pathSegment(input.customerId, 'customerId')}/orgunits`,
          { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_admin_create_org_unit',
          fetchFn,
        );
      },
    },
    {
      name: 'google_admin_update_org_unit',
      service: 'admin_directory',
      title: 'Update Org Unit',
      description: 'Patch an organisational unit (directory.orgunits.patch).',
      inputSchema: z.object({
        customerId: z.string().default('my_customer'),
        orgUnitPath: z.string().min(1).describe('Existing path, e.g. /Sales.'),
        name: z.string().optional(),
        parentOrgUnitPath: z.string().optional(),
        blockInheritance: z.boolean().optional(),
      }),
      requiredScopes: [ADMIN_ORGUNIT],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const body: Record<string, unknown> = {};
        if (input.name !== undefined) body.name = input.name;
        if (input.parentOrgUnitPath !== undefined) body.parentOrgUnitPath = input.parentOrgUnitPath;
        if (input.blockInheritance !== undefined) body.blockInheritance = input.blockInheritance;
        if (Object.keys(body).length === 0) throw new McpPlatformError('INVALID_ARGUMENT', 'At least one org unit field is required.');
        const auth = await ctx.getAuthClient([ADMIN_ORGUNIT]);
        return await restCall(
          `${DIR}/customer/${pathSegment(input.customerId, 'customerId')}/orgunits/${encodeURI(input.orgUnitPath)}`,
          { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_admin_update_org_unit',
          fetchFn,
        );
      },
    },
    {
      name: 'google_admin_delete_org_unit',
      service: 'admin_directory',
      title: 'Delete Org Unit',
      description: 'Delete an empty organisational unit (directory.orgunits.delete).',
      inputSchema: z.object({ customerId: z.string().default('my_customer'), orgUnitPath: z.string().min(1) }),
      requiredScopes: [ADMIN_ORGUNIT],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([ADMIN_ORGUNIT]);
        await restCall(
          `${DIR}/customer/${pathSegment(input.customerId, 'customerId')}/orgunits/${encodeURI(input.orgUnitPath)}`,
          { method: 'DELETE', headers: await bearerHeaders(auth) },
          ctx,
          'google_admin_delete_org_unit',
          fetchFn,
        );
        return { deleted: input.orgUnitPath };
      },
    },
    // --- Groups Settings -------------------------------------------------------
    {
      name: 'google_groups_settings_get',
      service: 'groups_settings',
      title: 'Get Group Posting Settings',
      description: 'Read who can post, join and view membership for a group (groupsSettings.groups.get).',
      inputSchema: z.object({ groupEmail: z.string().email() }),
      requiredScopes: [APPS_GROUP_SETTINGS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_GROUP_SETTINGS]);
        return await restCall(
          `${GSETTINGS}/${pathSegment(input.groupEmail, 'groupEmail')}`,
          { method: 'GET', headers: await bearerHeaders(auth) },
          ctx,
          'google_groups_settings_get',
          fetchFn,
        );
      },
    },
    {
      name: 'google_groups_settings_update',
      service: 'groups_settings',
      title: 'Update Group Posting Settings',
      description: 'Patch who can post/join/view membership (groupsSettings.groups.patch).',
      inputSchema: z.object({
        groupEmail: z.string().email(),
        whoCanPostMessage: z.enum(['ANYONE_CAN_POST', 'ALL_IN_GROUP_CAN_POST', 'MANAGERS_CAN_POST', 'OWNERS_CAN_POST', 'NONE_CAN_POST']).optional(),
        whoCanJoin: z.enum(['ANYONE_CAN_JOIN', 'ALL_IN_DOMAIN_CAN_JOIN', 'INVITED_CAN_JOIN', 'CAN_REQUEST_TO_JOIN']).optional(),
        whoCanViewMembership: z.enum(['ALL_IN_GROUP', 'ALL_IN_DOMAIN', 'ALL_MEMBERS', 'MANAGERS', 'OWNERS']).optional(),
        allowExternalMembers: z.boolean().optional(),
      }),
      requiredScopes: [APPS_GROUP_SETTINGS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const body: Record<string, unknown> = {};
        for (const key of ['whoCanPostMessage', 'whoCanJoin', 'whoCanViewMembership', 'allowExternalMembers'] as const) {
          if (input[key] !== undefined) body[key] = input[key];
        }
        if (Object.keys(body).length === 0) throw new McpPlatformError('INVALID_ARGUMENT', 'At least one setting is required.');
        const auth = await ctx.getAuthClient([APPS_GROUP_SETTINGS]);
        return await restCall(
          `${GSETTINGS}/${pathSegment(input.groupEmail, 'groupEmail')}`,
          { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) },
          ctx,
          'google_groups_settings_update',
          fetchFn,
        );
      },
    },
    // --- Alert Center ----------------------------------------------------------
    {
      name: 'google_alertcenter_list_alerts',
      service: 'alert_center',
      title: 'List Workspace Alerts',
      description: 'List Alert Center alerts for the domain (alertcenter.alerts.list).',
      inputSchema: z.object({
        filter: z.string().max(1000).optional(),
        orderBy: z.string().optional(),
        pageSize: z.number().int().min(1).max(100).default(50),
        pageToken: z.string().optional(),
        customerId: z.string().optional(),
      }),
      requiredScopes: [APPS_ALERTS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_ALERTS]);
        const url = new URL(`${ALERTS}/alerts`);
        url.searchParams.set('pageSize', String(input.pageSize));
        for (const [k, v] of Object.entries({ filter: input.filter, orderBy: input.orderBy, pageToken: input.pageToken, customerId: input.customerId })) {
          if (v) url.searchParams.set(k, v);
        }
        return await restCall(url.toString(), { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_alertcenter_list_alerts', fetchFn);
      },
    },
    {
      name: 'google_alertcenter_get_alert',
      service: 'alert_center',
      title: 'Get Workspace Alert',
      description: 'Fetch one Alert Center alert by id (alertcenter.alerts.get).',
      inputSchema: z.object({ alertId: z.string().min(1), customerId: z.string().optional() }),
      requiredScopes: [APPS_ALERTS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_ALERTS]);
        const url = new URL(`${ALERTS}/alerts/${pathSegment(input.alertId, 'alertId')}`);
        if (input.customerId) url.searchParams.set('customerId', input.customerId);
        return await restCall(url.toString(), { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_alertcenter_get_alert', fetchFn);
      },
    },
    {
      name: 'google_alertcenter_get_metadata',
      service: 'alert_center',
      title: 'Get Alert Metadata',
      description: 'Fetch an alert\'s metadata (alertcenter.alerts.getMetadata).',
      inputSchema: z.object({ alertId: z.string().min(1), customerId: z.string().optional() }),
      requiredScopes: [APPS_ALERTS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_ALERTS]);
        const url = new URL(`${ALERTS}/alerts/${pathSegment(input.alertId, 'alertId')}/metadata`);
        if (input.customerId) url.searchParams.set('customerId', input.customerId);
        return await restCall(url.toString(), { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_alertcenter_get_metadata', fetchFn);
      },
    },
    {
      name: 'google_alertcenter_list_feedback',
      service: 'alert_center',
      title: 'List Alert Feedback',
      description: 'List feedback annotations on an alert (alertcenter.alerts.feedback.list).',
      inputSchema: z.object({ alertId: z.string().min(1), filter: z.string().optional(), customerId: z.string().optional() }),
      requiredScopes: [APPS_ALERTS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_ALERTS]);
        const url = new URL(`${ALERTS}/alerts/${pathSegment(input.alertId, 'alertId')}/feedback`);
        if (input.filter) url.searchParams.set('filter', input.filter);
        if (input.customerId) url.searchParams.set('customerId', input.customerId);
        return await restCall(url.toString(), { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_alertcenter_list_feedback', fetchFn);
      },
    },
    {
      name: 'google_alertcenter_create_feedback',
      service: 'alert_center',
      title: 'Add Alert Feedback',
      description: 'Annotate an alert with feedback (alertcenter.alerts.feedback.create).',
      inputSchema: z.object({
        alertId: z.string().min(1),
        type: z.enum(['NOT_SPECIFIED', 'NOISE', 'HARMFUL', 'CONFIDENTIAL', 'HAS_GAINED_VALUE', 'SAFE']).default('NOT_SPECIFIED'),
        customerId: z.string().optional(),
      }),
      requiredScopes: [APPS_ALERTS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_ALERTS]);
        const url = new URL(`${ALERTS}/alerts/${pathSegment(input.alertId, 'alertId')}/feedback`);
        if (input.customerId) url.searchParams.set('customerId', input.customerId);
        return await restCall(url.toString(), { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ type: input.type }) }, ctx, 'google_alertcenter_create_feedback', fetchFn);
      },
    },
    {
      name: 'google_alertcenter_delete_alert',
      service: 'alert_center',
      title: 'Delete Workspace Alert',
      description: 'Permanently delete an alert (alertcenter.alerts.delete).',
      inputSchema: z.object({ alertId: z.string().min(1), customerId: z.string().optional() }),
      requiredScopes: [APPS_ALERTS],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_ALERTS]);
        const url = new URL(`${ALERTS}/alerts/${pathSegment(input.alertId, 'alertId')}`);
        if (input.customerId) url.searchParams.set('customerId', input.customerId);
        await restCall(url.toString(), { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_alertcenter_delete_alert', fetchFn);
        return { deleted: input.alertId };
      },
    },
    {
      name: 'google_alertcenter_undelete_alert',
      service: 'alert_center',
      title: 'Restore Workspace Alert',
      description: 'Restore a deleted alert (alertcenter.alerts.undelete).',
      inputSchema: z.object({ alertId: z.string().min(1) }),
      requiredScopes: [APPS_ALERTS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_ALERTS]);
        return await restCall(
          `${ALERTS}/alerts/${pathSegment(input.alertId, 'alertId')}:undelete`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_alertcenter_undelete_alert',
          fetchFn,
        );
      },
    },
    // --- Cloud Identity devices ------------------------------------------------
    {
      name: 'google_cloudidentity_list_devices',
      service: 'cloud_identity',
      title: 'List Cloud Identity Devices',
      description: 'List managed devices (cloudidentity.devices.list).',
      inputSchema: z.object({ pageSize: z.number().int().min(1).max(200).default(50), pageToken: z.string().optional(), filter: z.string().optional(), customer: z.string().default('customers/my_customer') }),
      requiredScopes: [CI_DEVICES_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CI_DEVICES_READ]);
        const url = new URL(`${CI}/devices`);
        url.searchParams.set('pageSize', String(input.pageSize));
        url.searchParams.set('customer', input.customer);
        if (input.pageToken) url.searchParams.set('pageToken', input.pageToken);
        if (input.filter) url.searchParams.set('filter', input.filter);
        return await restCall(url.toString(), { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_cloudidentity_list_devices', fetchFn);
      },
    },
    {
      name: 'google_cloudidentity_wipe_device',
      service: 'cloud_identity',
      title: 'Wipe Cloud Identity Device',
      description: 'Factory-reset a managed device (cloudidentity.devices.wipe). Irreversible.',
      inputSchema: z.object({ deviceName: z.string().min(1).describe('Device resource: devices/{id}.') }),
      requiredScopes: [CI_DEVICES],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CI_DEVICES]);
        return await restCall(
          `${CI}/${encodeURI(input.deviceName)}:wipe`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_cloudidentity_wipe_device',
          fetchFn,
        );
      },
    },
    {
      name: 'google_cloudidentity_cancel_wipe',
      service: 'cloud_identity',
      title: 'Cancel Device Wipe',
      description: 'Cancel a pending device wipe (cloudidentity.devices.cancelWipe).',
      inputSchema: z.object({ deviceName: z.string().min(1) }),
      requiredScopes: [CI_DEVICES],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CI_DEVICES]);
        return await restCall(
          `${CI}/${encodeURI(input.deviceName)}:cancelWipe`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_cloudidentity_cancel_wipe',
          fetchFn,
        );
      },
    },
    {
      name: 'google_cloudidentity_block_device_user',
      service: 'cloud_identity',
      title: 'Block Device User',
      description: 'Block a device user account (cloudidentity.devices.deviceUsers.block).',
      inputSchema: z.object({ deviceUserName: z.string().min(1).describe('devices/{id}/deviceUsers/{uid}.') }),
      requiredScopes: [CI_DEVICES],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CI_DEVICES]);
        return await restCall(
          `${CI}/${encodeURI(input.deviceUserName)}:block`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_cloudidentity_block_device_user',
          fetchFn,
        );
      },
    },
    {
      name: 'google_cloudidentity_approve_device_user',
      service: 'cloud_identity',
      title: 'Approve Device User',
      description: 'Approve a device user account (cloudidentity.devices.deviceUsers.approve).',
      inputSchema: z.object({ deviceUserName: z.string().min(1) }),
      requiredScopes: [CI_DEVICES],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CI_DEVICES]);
        return await restCall(
          `${CI}/${encodeURI(input.deviceUserName)}:approve`,
          { method: 'POST', headers: await bearerHeaders(auth), body: '{}' },
          ctx,
          'google_cloudidentity_approve_device_user',
          fetchFn,
        );
      },
    },
  ],
};
