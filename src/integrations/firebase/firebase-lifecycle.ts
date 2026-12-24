import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { bearerHeaders, queryUrl, resourcePath, restCall } from '../rest-helpers.js';
import type { ExecutionContext } from '../types.js';
import type { IntegrationModule } from '../types.js';

/**
 * P1 #8 — Firebase user lifecycle & app security.
 *
 * Covers the gap between the thin Firebase modules and the full Discovery
 * surface: Identity Toolkit account admin + tenant CRUD, App Check service and
 * debug-token config, Crashlytics issues/events (opt-in alpha), and App Hosting
 * backends. Every shape was verified against live Discovery documents fetched
 * 2026-12-21 (identitytoolkit v1/v2, firebaseappcheck v1,
 * firebasecrashlytics v1alpha, firebaseapphosting v1beta).
 *
 * Scope note: these APIs accept only `cloud-platform` / `firebase` (no
 * read-only variant), so every tool is `write` or `destructive` — none is
 * exposed in READ_ONLY. Crashlytics is an alpha API and is gated behind
 * `MCP_FIREBASE_CRASHLYTICS_ALPHA=true`.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const FIREBASE = 'https://www.googleapis.com/auth/firebase';

const IDTOOLKIT_V1 = 'https://identitytoolkit.googleapis.com/v1';
const IDTOOLKIT_V2 = 'https://identitytoolkit.googleapis.com/v2';
const APPCHECK = 'https://firebaseappcheck.googleapis.com/v1';
const CRASHLYTICS = 'https://firebasecrashlytics.googleapis.com/v1alpha';
const APPHOSTING = 'https://firebaseapphosting.googleapis.com/v1beta';

export interface FirebaseLifecycleOptions {
  crashlyticsAlpha?: boolean;
}

export function createFirebaseLifecycleModule(options: FirebaseLifecycleOptions = {}): IntegrationModule {
  const tools: IntegrationModule['tools'] = [
    // --- Identity Toolkit: accounts (v1) --------------------------------------
    {
      name: 'google_firebase_auth_lookup_account',
      service: 'firebase_auth',
      title: 'Look Up Firebase Auth Account',
      description: 'Look up an account by email, uid or phone (identitytoolkit.accounts.lookup).',
      inputSchema: z.object({
        email: z.string().email().optional(),
        uid: z.string().optional(),
        phoneNumber: z.string().optional(),
      }).refine((v) => v.email || v.uid || v.phoneNumber, 'At least one of email, uid or phoneNumber is required.'),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const body = {
          ...(input.email ? { email: [input.email] } : {}),
          ...(input.uid ? { localId: [input.uid] } : {}),
          ...(input.phoneNumber ? { phoneNumber: [input.phoneNumber] } : {}),
        };
        return await restCall(`${IDTOOLKIT_V1}/accounts:lookup`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_firebase_auth_lookup_account', fetchFn);
      },
    },
    {
      name: 'google_firebase_auth_update_account',
      service: 'firebase_auth',
      title: 'Update Firebase Auth Account',
      description: 'Disable/enable an account, change email, password or custom claims (identitytoolkit.accounts.update).',
      inputSchema: z.object({
        uid: z.string().min(1),
        disable: z.boolean().optional(),
        email: z.string().email().optional(),
        password: z.string().min(6).optional(),
        displayName: z.string().optional(),
        customAttributes: z.string().optional().describe('JSON string of custom claims (max 1000 chars).'),
      }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const body: Record<string, unknown> = { localId: input.uid };
        if (input.disable !== undefined) body.disableUser = input.disable;
        if (input.email !== undefined) body.email = input.email;
        if (input.password !== undefined) body.password = input.password;
        if (input.displayName !== undefined) body.displayName = input.displayName;
        if (input.customAttributes !== undefined) body.customAttributes = input.customAttributes;
        if (Object.keys(body).length === 1) throw new McpPlatformError('INVALID_ARGUMENT', 'At least one account field is required.');
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${IDTOOLKIT_V1}/accounts:update`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_firebase_auth_update_account', fetchFn);
      },
    },
    {
      name: 'google_firebase_auth_delete_account',
      service: 'firebase_auth',
      title: 'Delete Firebase Auth Account',
      description: 'Permanently delete an account (identitytoolkit.accounts.delete).',
      inputSchema: z.object({ uid: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${IDTOOLKIT_V1}/accounts:delete`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ localId: input.uid }) }, ctx, 'google_firebase_auth_delete_account', fetchFn);
      },
    },
    {
      name: 'google_firebase_auth_revoke_tokens',
      service: 'firebase_auth',
      title: 'Revoke Account Refresh Tokens',
      description: 'Revoke all refresh tokens for a user (identitytoolkit.accounts.revokeToken).',
      inputSchema: z.object({ uid: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${IDTOOLKIT_V2}/accounts:revokeToken`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ localId: input.uid }) }, ctx, 'google_firebase_auth_revoke_tokens', fetchFn);
      },
    },
    // --- Identity Toolkit: tenants (v2) ---------------------------------------
    {
      name: 'google_firebase_auth_create_tenant',
      service: 'firebase_auth',
      title: 'Create Auth Tenant',
      description: 'Create an Identity Platform tenant (identitytoolkit.projects.tenants.create).',
      inputSchema: z.object({ project: z.string().min(1), tenantId: z.string().min(1), displayName: z.string().optional() }),
      requiredScopes: [FIREBASE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE]);
        const body = { id: input.tenantId, ...(input.displayName ? { displayName: input.displayName } : {}) };
        return await restCall(`${IDTOOLKIT_V2}/projects/${input.project}/tenants`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_firebase_auth_create_tenant', fetchFn);
      },
    },
    {
      name: 'google_firebase_auth_update_tenant',
      service: 'firebase_auth',
      title: 'Update Auth Tenant',
      description: 'Patch an Identity Platform tenant (identitytoolkit.projects.tenants.patch).',
      inputSchema: z.object({ project: z.string().min(1), tenantId: z.string().min(1), displayName: z.string().optional(), updateMask: z.string().default('displayName') }),
      requiredScopes: [FIREBASE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE]);
        const url = queryUrl(IDTOOLKIT_V2, `/projects/${input.project}/tenants/${input.tenantId}`, { updateMask: input.updateMask });
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify({ displayName: input.displayName ?? '' }) }, ctx, 'google_firebase_auth_update_tenant', fetchFn);
      },
    },
    {
      name: 'google_firebase_auth_delete_tenant',
      service: 'firebase_auth',
      title: 'Delete Auth Tenant',
      description: 'Permanently delete an Identity Platform tenant (identitytoolkit.projects.tenants.delete).',
      inputSchema: z.object({ project: z.string().min(1), tenantId: z.string().min(1) }),
      requiredScopes: [FIREBASE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE]);
        await restCall(`${IDTOOLKIT_V2}/projects/${input.project}/tenants/${input.tenantId}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_auth_delete_tenant', fetchFn);
        return { deleted: input.tenantId };
      },
    },
    {
      name: 'google_firebase_auth_get_password_policy',
      service: 'firebase_auth',
      title: 'Get Password Policy',
      description: 'Read the project password policy (identitytoolkit.getPasswordPolicy).',
      inputSchema: z.object({ tenantId: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(IDTOOLKIT_V2, '/passwordPolicy', { tenantId: input.tenantId });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_auth_get_password_policy', fetchFn);
      },
    },
    {
      name: 'google_firebase_auth_get_recaptcha_config',
      service: 'firebase_auth',
      title: 'Get reCAPTCHA Config',
      description: 'Read the project reCAPTCHA configuration (identitytoolkit.getRecaptchaConfig).',
      inputSchema: z.object({ version: z.string().optional(), clientType: z.string().optional(), tenantId: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(IDTOOLKIT_V2, '/recaptchaConfig', { version: input.version, clientType: input.clientType, tenantId: input.tenantId });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_auth_get_recaptcha_config', fetchFn);
      },
    },
    // --- App Check -------------------------------------------------------------
    {
      name: 'google_firebase_appcheck_list_services',
      service: 'firebase_appcheck',
      title: 'List App Check Services',
      description: 'List App Check service configurations (appcheck.projects.services.list).',
      inputSchema: z.object({ project: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [FIREBASE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE]);
        const url = queryUrl(APPCHECK, `/projects/${input.project}/services`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_appcheck_list_services', fetchFn);
      },
    },
    {
      name: 'google_firebase_appcheck_update_service',
      service: 'firebase_appcheck',
      title: 'Update App Check Service',
      description: 'Patch an App Check service configuration (appcheck.projects.services.patch).',
      inputSchema: z.object({ project: z.string().min(1), service: z.string().min(1), updateMask: z.string().min(1), enforcementMode: z.enum(['UNSPECIFIED', 'OFF', 'OBSERVATION', 'ENFORCED']).optional() }),
      requiredScopes: [FIREBASE],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE]);
        const url = queryUrl(APPCHECK, `/projects/${input.project}/services/${input.service}`, { updateMask: input.updateMask });
        const body = input.enforcementMode ? { enforcementMode: input.enforcementMode } : {};
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_firebase_appcheck_update_service', fetchFn);
      },
    },
    {
      name: 'google_firebase_appcheck_list_debug_tokens',
      service: 'firebase_appcheck',
      title: 'List App Check Debug Tokens',
      description: 'List App Check debug tokens for an app (appcheck.debugTokens.list).',
      inputSchema: z.object({ parent: z.string().min(1).describe('projects/{p}/apps/{app}.') }),
      requiredScopes: [FIREBASE],
      riskLevel: 'write',
      confirm: true,
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE]);
        const url = queryUrl(APPCHECK, `/${resourcePath(input.parent, 'parent')}/debugTokens`, {});
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_appcheck_list_debug_tokens', fetchFn);
      },
    },
    {
      name: 'google_firebase_appcheck_create_debug_token',
      service: 'firebase_appcheck',
      title: 'Create App Check Debug Token',
      description: 'Create an App Check debug token (appcheck.debugTokens.create).',
      inputSchema: z.object({ parent: z.string().min(1), token: z.string().min(1).describe('The debug token string.'), displayName: z.string().optional() }),
      requiredScopes: [FIREBASE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE]);
        const body = { token: input.token, ...(input.displayName ? { displayName: input.displayName } : {}) };
        return await restCall(`${APPCHECK}/${resourcePath(input.parent, 'parent')}/debugTokens`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_firebase_appcheck_create_debug_token', fetchFn);
      },
    },
    {
      name: 'google_firebase_appcheck_delete_debug_token',
      service: 'firebase_appcheck',
      title: 'Delete App Check Debug Token',
      description: 'Delete an App Check debug token (appcheck.debugTokens.delete).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [FIREBASE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE]);
        await restCall(`${APPCHECK}/${resourcePath(input.name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_appcheck_delete_debug_token', fetchFn);
        return { deleted: input.name };
      },
    },
    // --- Crashlytics (alpha, opt-in) ------------------------------------------
    ...(options.crashlyticsAlpha
      ? ([
          {
            name: 'google_firebase_crashlytics_get_issue',
            service: 'firebase_crashlytics',
            title: 'Get Crashlytics Issue (alpha)',
            description: 'Fetch a Crashlytics issue (crashlytics.issues.get). Requires MCP_FIREBASE_CRASHLYTICS_ALPHA=true.',
            inputSchema: z.object({ name: z.string().min(1) }),
            requiredScopes: [FIREBASE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input: { name: string }, ctx: ExecutionContext) {
              const auth = await ctx.getAuthClient([FIREBASE]);
              return await restCall(`${CRASHLYTICS}/${resourcePath(input.name, 'name')}`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_crashlytics_get_issue', fetchFn);
            },
          },
          {
            name: 'google_firebase_crashlytics_update_issue',
            service: 'firebase_crashlytics',
            title: 'Update Crashlytics Issue (alpha)',
            description: 'Patch a Crashlytics issue state (crashlytics.issues.patch). Requires opt-in.',
            inputSchema: z.object({ name: z.string().min(1), updateMask: z.string().default('state'), state: z.enum(['OPEN', 'CLOSED', 'IGNORED']) }),
            requiredScopes: [FIREBASE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input: { name: string; updateMask: string; state: string }, ctx: ExecutionContext) {
              const auth = await ctx.getAuthClient([FIREBASE]);
              const url = queryUrl(CRASHLYTICS, `/${resourcePath(input.name, 'name')}`, { updateMask: input.updateMask });
              return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify({ state: input.state }) }, ctx, 'google_firebase_crashlytics_update_issue', fetchFn);
            },
          },
          {
            name: 'google_firebase_crashlytics_list_events',
            service: 'firebase_crashlytics',
            title: 'List Crashlytics Events (alpha)',
            description: 'List Crashlytics events with optional filters (crashlytics.events.list). Requires opt-in.',
            inputSchema: z.object({ parent: z.string().min(1), filterExpression: z.string().optional(), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
            requiredScopes: [FIREBASE],
            riskLevel: 'write',
            tier: 'extended',
            async handler(input: { parent: string; filterExpression?: string; pageSize: number; pageToken?: string }, ctx: ExecutionContext) {
              const auth = await ctx.getAuthClient([FIREBASE]);
              const url = queryUrl(CRASHLYTICS, `/${resourcePath(input.parent, 'parent')}/events`, { filterExpression: input.filterExpression, pageSize: input.pageSize, pageToken: input.pageToken });
              return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_crashlytics_list_events', fetchFn);
            },
          },
          {
            name: 'google_firebase_crashlytics_delete_crash_reports',
            service: 'firebase_crashlytics',
            title: 'Delete User Crash Reports (alpha)',
            description: 'Delete all crash reports for a user (crashlytics.users.deleteCrashReports). Irreversible.',
            inputSchema: z.object({ name: z.string().min(1) }),
            requiredScopes: [FIREBASE],
            riskLevel: 'destructive',
            tier: 'extended',
            async handler(input: { name: string }, ctx: ExecutionContext) {
              const auth = await ctx.getAuthClient([FIREBASE]);
              await restCall(`${CRASHLYTICS}/${resourcePath(input.name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_crashlytics_delete_crash_reports', fetchFn);
              return { deleted: input.name };
            },
          },
        ] as IntegrationModule['tools'])
      : []),
    // --- App Hosting -----------------------------------------------------------
    {
      name: 'google_firebase_apphosting_list_backends',
      service: 'firebase_apphosting',
      title: 'List App Hosting Backends',
      description: 'List Firebase App Hosting backends (apphosting.projects.locations.backends.list).',
      inputSchema: z.object({ parent: z.string().min(1).describe('projects/{p}/locations/{loc}.'), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(APPHOSTING, `/${resourcePath(input.parent, 'parent')}/backends`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_apphosting_list_backends', fetchFn);
      },
    },
    {
      name: 'google_firebase_apphosting_get_backend',
      service: 'firebase_apphosting',
      title: 'Get App Hosting Backend',
      description: 'Fetch one App Hosting backend (apphosting.backends.get).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        return await restCall(`${APPHOSTING}/${resourcePath(input.name, 'name')}`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_apphosting_get_backend', fetchFn);
      },
    },
    {
      name: 'google_firebase_apphosting_create_backend',
      service: 'firebase_apphosting',
      title: 'Create App Hosting Backend',
      description: 'Create an App Hosting backend (apphosting.backends.create).',
      inputSchema: z.object({ parent: z.string().min(1), backendId: z.string().min(1), region: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = new URL(`${APPHOSTING}/${resourcePath(input.parent, 'parent')}/backends`);
        url.searchParams.set('backendId', input.backendId);
        const body = input.region ? { region: input.region } : {};
        return await restCall(url.toString(), { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_firebase_apphosting_create_backend', fetchFn);
      },
    },
    {
      name: 'google_firebase_apphosting_update_backend',
      service: 'firebase_apphosting',
      title: 'Update App Hosting Backend',
      description: 'Patch an App Hosting backend (apphosting.backends.patch).',
      inputSchema: z.object({ name: z.string().min(1), updateMask: z.string().min(1), displayName: z.string().optional() }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        const url = queryUrl(APPHOSTING, `/${resourcePath(input.name, 'name')}`, { updateMask: input.updateMask });
        const body = input.displayName ? { displayName: input.displayName } : {};
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_firebase_apphosting_update_backend', fetchFn);
      },
    },
    {
      name: 'google_firebase_apphosting_delete_backend',
      service: 'firebase_apphosting',
      title: 'Delete App Hosting Backend',
      description: 'Permanently delete an App Hosting backend (apphosting.backends.delete).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [CLOUD_PLATFORM],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLOUD_PLATFORM]);
        await restCall(`${APPHOSTING}/${resourcePath(input.name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_firebase_apphosting_delete_backend', fetchFn);
        return { deleted: input.name };
      },
    },
  ];

  return {
    id: 'firebase:lifecycle',
    category: 'firebase',
    displayName: 'Firebase User Lifecycle & App Security (Auth, App Check, Crashlytics, App Hosting)',
    mode: 'direct_rest',
    requiredScopes: [CLOUD_PLATFORM, FIREBASE],
    tools,
  };
}
