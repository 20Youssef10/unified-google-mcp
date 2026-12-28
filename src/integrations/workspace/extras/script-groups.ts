import { z } from 'zod';
import { McpPlatformError } from '../../../engine/errors.js';
import type { AnyToolDefinition } from '../../types.js';
import { cachedGoogleClient } from '../../google-clients.js';

const SCRIPT_DEPLOY = 'https://www.googleapis.com/auth/script.deployments';
const SCRIPT_PROJECTS = 'https://www.googleapis.com/auth/script.projects';
const CLOUD_IDENTITY = 'https://www.googleapis.com/auth/cloud-identity.groups';

/** Service-specific slice of workspace:extras (split for maintainability). */
export const scriptGroupsTools: AnyToolDefinition[] = [
    // --- Apps Script ---------------------------------------------------------------
    {
      name: 'google_script_run_function',
      service: 'apps_script',
      title: 'Run Apps Script Function',
      description: 'Execute a function from an Apps Script project (standalone or bound). Returns the script\u0027s response.',
      inputSchema: z.object({
        scriptId: z.string().min(10),
        functionName: z.string().min(1).max(100),
        parameters: z.array(z.union([z.string(), z.number(), z.boolean()])).max(20).optional(),
        devMode: z.boolean().default(false).describe('Run the last-saved version instead of the deployed one.'),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/script.scriptapp'], // Apps Script runs execute with the script's own authorised scopes; the API call itself needs script.scriptapp only
      // L-06: scripts.run executes arbitrary code with the script's own
      // authorisations — an external-effect primitive that must be gated by
      // confirmation, not a plain write.
      riskLevel: 'external_send',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/script.scriptapp']);
        const script = cachedGoogleClient('script', 'v1', auth);
        const res = await script.scripts.run(
          {
            scriptId: input.scriptId,
            requestBody: {
              function: input.functionName,
              parameters: input.parameters ?? [],
              devMode: input.devMode,
            },
          },
          { signal: ctx.abortSignal },
        );
        const error = (res.data as { error?: unknown }).error;
        if (error) {
          throw new McpPlatformError('UPSTREAM_ERROR', `Apps Script error: ${JSON.stringify(error).slice(0, 300)}`);
        }
        return res.data;
      },
    },
    {
      name: 'google_script_create_project',
      service: 'apps_script',
      title: 'Create Apps Script Project',
      description: 'Create a standalone Apps Script project with an initial file.',
      inputSchema: z.object({
        title: z.string().min(1).max(100),
        fileName: z.string().default('main'),
        fileContent: z.string().default('function main() {\n  return "Hello from Apps Script";\n}\n'),
      }),
      requiredScopes: [SCRIPT_PROJECTS],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SCRIPT_PROJECTS]);
        const script = cachedGoogleClient('script', 'v1', auth);
        const created = await script.projects.create(
          {
            requestBody: {
              title: input.title,
            },
          },
          { signal: ctx.abortSignal },
        );
        const scriptId = created.data.scriptId;
        if (scriptId) {
          await script.projects.updateContent(
            {
              scriptId,
              requestBody: {
                files: [
                  {
                    name: input.fileName,
                    type: 'SERVER_JS',
                    source: input.fileContent,
                  },
                  {
                    name: 'appsscript',
                    type: 'JSON',
                    source: JSON.stringify(
                      { timeZone: 'Etc/GMT', dependencies: {}, exceptionLogging: 'STACKDRIVER', runtimeVersion: 'V8' },
                      null,
                      2,
                    ),
                  },
                ],
              },
            },
            { signal: ctx.abortSignal },
          );
        }
        return { scriptId, title: input.title };
      },
    },
    {
      name: 'google_script_update_content',
      service: 'apps_script',
      title: 'Update Script Project Content',
      description: 'Overwrite the file set of an Apps Script project.',
      inputSchema: z.object({
        scriptId: z.string().min(10),
        files: z
          .array(
            z.object({
              name: z.string().min(1),
              type: z.enum(['SERVER_JS', 'JSON', 'HTML']),
              source: z.string(),
            }),
          )
          .min(1)
          .max(30),
      }),
      requiredScopes: [SCRIPT_PROJECTS],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SCRIPT_PROJECTS]);
        const script = cachedGoogleClient('script', 'v1', auth);
        const res = await script.projects.updateContent(
          {
            scriptId: input.scriptId,
            requestBody: { files: input.files },
          },
          { signal: ctx.abortSignal },
        );
        return res.data;
      },
    },
    {
      name: 'google_script_create_deployment',
      service: 'apps_script',
      title: 'Create Script Deployment',
      description: 'Deploy an Apps Script project version (entry points come from the project appsscript manifest).',
      inputSchema: z.object({
        scriptId: z.string().min(10),
        versionNumber: z.number().int().min(-1).optional(),
        description: z.string().optional(),
      }),
      requiredScopes: [SCRIPT_DEPLOY],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SCRIPT_DEPLOY]);
        const script = cachedGoogleClient('script', 'v1', auth);
        let versionNumber = input.versionNumber;
        if (versionNumber === undefined || versionNumber <= 0) {
          const version = await script.projects.versions.create(
            { scriptId: input.scriptId, requestBody: { description: input.description ?? 'auto' } },
            { signal: ctx.abortSignal },
          );
          versionNumber = version.data.versionNumber ?? 0;
        }
        const res = await script.projects.deployments.create(
          {
            scriptId: input.scriptId,
            requestBody: {
              versionNumber,
              manifestFileName: 'appsscript',
              description: input.description,
            },
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },

    // --- Cloud Identity Groups --------------------------------------------------------
    {
      name: 'google_groups_create_group',
      service: 'groups',
      title: 'Create Google Group',
      description: 'Create a Google Group via Cloud Identity (requires a customer id or "customers/my_customer").',
      inputSchema: z.object({
        displayName: z.string().min(1).max(100),
        groupEmail: z.string().email().describe('Group email address, e.g. team@example.com.'),
        description: z.string().optional(),
        customer: z.string().default('customers/my_customer'),
      }),
      requiredScopes: ['https://www.googleapis.com/auth/cloud-identity.groups'], // aligned with the handler's getAuthClient call
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient(['https://www.googleapis.com/auth/cloud-identity.groups']);
        const cloudIdentity = cachedGoogleClient('cloudidentity', 'v1', auth);
        const res = await cloudIdentity.groups.create(
          {
            requestBody: {
              displayName: input.displayName,
              groupKey: { id: input.groupEmail },
              description: input.description,
              parent: input.customer,
              labels: { 'cloudidentity.googleapis.com/groups.security': '', 'cloudidentity.googleapis.com/groups.discussion_forum': '' },
            },
          },
          { signal: ctx.abortSignal },
        );
        return (res).data;
      },
    },
    {
      name: 'google_groups_delete_group',
      service: 'groups',
      title: 'Delete Google Group',
      description: 'Delete a Google Group by resource name. [destructive]',
      inputSchema: z.object({
        group: z.string().regex(/^groups\/[0-9]+$/).describe('Numeric group resource name from google_groups_list_groups.'),
      }),
      requiredScopes: [CLOUD_IDENTITY],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_IDENTITY]);
        const cloudIdentity = cachedGoogleClient('cloudidentity', 'v1', auth);
        await cloudIdentity.groups.delete({ name: input.group }, { signal: ctx.abortSignal });
        return { deleted: true, group: input.group };
      },
    },
    {
      name: 'google_groups_add_member',
      service: 'groups',
      title: 'Add Group Member',
      description: 'Add a user/group to a Google Group with a role.',
      inputSchema: z.object({
        group: z.string().regex(/^groups\/[0-9]+$/),
        memberEmail: z.string().email(),
        role: z.enum(['MEMBER', 'MANAGER', 'OWNER']).default('MEMBER'),
      }),
      requiredScopes: [CLOUD_IDENTITY],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_IDENTITY]);
        const cloudIdentity = cachedGoogleClient('cloudidentity', 'v1', auth);
        const res = await cloudIdentity.groups.memberships.create(
          {
            parent: input.group,
            requestBody: {
              preferredMemberKey: { id: input.memberEmail },
              roles: [{ name: input.role }],
            },
          },
          { signal: ctx.abortSignal },
        );
        return res.data;
      },
    },
    {
      name: 'google_groups_remove_member',
      service: 'groups',
      title: 'Remove Group Member',
      description: 'Remove a member from a Google Group. [destructive]',
      inputSchema: z.object({
        group: z.string().regex(/^groups\/[0-9]+$/),
        member: z.string().min(1).describe('Membership resource name from google_groups_list_memberships.'),
      }),
      requiredScopes: [CLOUD_IDENTITY],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_IDENTITY]);
        const cloudIdentity = cachedGoogleClient('cloudidentity', 'v1', auth);
        await cloudIdentity.groups.memberships.delete(
          { name: `${input.group}/memberships/${input.member.replace(/^.*\//, '')}` },
          { signal: ctx.abortSignal },
        );
        return { removed: true, member: input.member };
      },
    },
];
