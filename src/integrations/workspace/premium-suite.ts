import { z } from 'zod';
import { bearerHeaders, pathSegment, queryUrl, resourcePath, restCall } from '../rest-helpers.js';
import type { IntegrationModule } from '../types.js';

/**
 * P3 #17 — Premium & device management (Licensing, Chrome Management, Apps
 * Marketplace, Classroom rosters/guardians/invitations).
 *
 * Shapes verified against live Discovery documents fetched 2026-12-21
 * (licensing v1, chromemanagement v1, appsmarket v2, classroom v1).
 *
 * Scope note: Chrome Management exposes read-only scopes (read tools stay
 * `read`); Licensing (`apps.licensing`), Apps Marketplace
 * (`appsmarketplace.license`) and Classroom roster/guardian writes have no
 * read-only variant, so their query tools are `write`.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const LICENSING = 'https://licensing.googleapis.com/apps/licensing/v1';
const CHROME = 'https://chromemanagement.googleapis.com/v1';
const APPSMARKET = 'https://appsmarket.googleapis.com/appsmarket/v2';
const CLASSROOM = 'https://classroom.googleapis.com/v1';

const APPS_LICENSING = 'https://www.googleapis.com/auth/apps.licensing';
const APPSMARKET_LICENSE = 'https://www.googleapis.com/auth/appsmarketplace.license';
const CHROME_TELEMETRY_READ = 'https://www.googleapis.com/auth/chrome.management.telemetry.readonly';
const CHROME_BROWSERS_READ = 'https://www.googleapis.com/auth/chrome.management.browsers.readonly';
const CHROME_PROFILES_READ = 'https://www.googleapis.com/auth/chrome.management.profiles.readonly';
const CHROME_TOKENS_READ = 'https://www.googleapis.com/auth/chrome.management.enrollmenttokens.readonly';
const CHROME_REPORTS_READ = 'https://www.googleapis.com/auth/chrome.management.reports.readonly';
const CLASSROOM_ROSTERS_READ = 'https://www.googleapis.com/auth/classroom.rosters.readonly';
const CLASSROOM_ROSTERS = 'https://www.googleapis.com/auth/classroom.rosters';
const CLASSROOM_GUARDIAN_READ = 'https://www.googleapis.com/auth/classroom.guardianlinks.students.readonly';
const CLASSROOM_GUARDIAN = 'https://www.googleapis.com/auth/classroom.guardianlinks.students';

export const premiumSuiteModule: IntegrationModule = {
  id: 'workspace:premium-suite',
  category: 'workspace',
  displayName: 'Premium & Device Management (Licensing, Chrome Management, Apps Marketplace, Classroom rosters)',
  mode: 'direct_rest',
  requiredScopes: [
    APPS_LICENSING, APPSMARKET_LICENSE, CHROME_TELEMETRY_READ, CHROME_BROWSERS_READ, CHROME_PROFILES_READ,
    CHROME_TOKENS_READ, CHROME_REPORTS_READ, CLASSROOM_ROSTERS_READ, CLASSROOM_ROSTERS, CLASSROOM_GUARDIAN_READ, CLASSROOM_GUARDIAN,
  ],
  tools: [
    // --- Licensing ------------------------------------------------------------
    {
      name: 'google_licensing_list_assignments',
      service: 'licensing',
      title: 'List License Assignments',
      description: 'List license assignments for a product (licensing.listForProduct).',
      inputSchema: z.object({ productId: z.string().min(1), customerId: z.string().min(1), maxResults: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [APPS_LICENSING],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_LICENSING]);
        const url = queryUrl(LICENSING, `/product/${pathSegment(input.productId, 'productId')}/users`, { customerId: input.customerId, maxResults: input.maxResults, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_licensing_list_assignments', fetchFn);
      },
    },
    {
      name: 'google_licensing_get_assignment',
      service: 'licensing',
      title: 'Get License Assignment',
      description: 'Fetch a license assignment (licensing.get).',
      inputSchema: z.object({ productId: z.string().min(1), skuId: z.string().min(1), userId: z.string().min(1) }),
      requiredScopes: [APPS_LICENSING],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_LICENSING]);
        const url = `${LICENSING}/product/${pathSegment(input.productId, 'productId')}/sku/${pathSegment(input.skuId, 'skuId')}/user/${pathSegment(input.userId, 'userId')}`;
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_licensing_get_assignment', fetchFn);
      },
    },
    {
      name: 'google_licensing_assign_license',
      service: 'licensing',
      title: 'Assign License',
      description: 'Assign a license to a user (licensing.insert).',
      inputSchema: z.object({ productId: z.string().min(1), skuId: z.string().min(1), userId: z.string().min(1) }),
      requiredScopes: [APPS_LICENSING],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_LICENSING]);
        const url = `${LICENSING}/product/${pathSegment(input.productId, 'productId')}/sku/${pathSegment(input.skuId, 'skuId')}/user`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ userId: input.userId }) }, ctx, 'google_licensing_assign_license', fetchFn);
      },
    },
    {
      name: 'google_licensing_update_assignment',
      service: 'licensing',
      title: 'Update License Assignment',
      description: 'Change the SKU of an existing license assignment (licensing.patch).',
      inputSchema: z.object({ productId: z.string().min(1), skuId: z.string().min(1), userId: z.string().min(1), newSkuId: z.string().min(1) }),
      requiredScopes: [APPS_LICENSING],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_LICENSING]);
        const url = `${LICENSING}/product/${pathSegment(input.productId, 'productId')}/sku/${pathSegment(input.skuId, 'skuId')}/user/${pathSegment(input.userId, 'userId')}`;
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify({ skuId: input.newSkuId }) }, ctx, 'google_licensing_update_assignment', fetchFn);
      },
    },
    {
      name: 'google_licensing_delete_assignment',
      service: 'licensing',
      title: 'Remove License Assignment',
      description: 'Remove a license from a user (licensing.delete).',
      inputSchema: z.object({ productId: z.string().min(1), skuId: z.string().min(1), userId: z.string().min(1) }),
      requiredScopes: [APPS_LICENSING],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPS_LICENSING]);
        const url = `${LICENSING}/product/${pathSegment(input.productId, 'productId')}/sku/${pathSegment(input.skuId, 'skuId')}/user/${pathSegment(input.userId, 'userId')}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_licensing_delete_assignment', fetchFn);
        return { deleted: input.userId };
      },
    },
    // --- Chrome Management ----------------------------------------------------
    {
      name: 'google_chrome_list_devices',
      service: 'chrome_management',
      title: 'List ChromeOS Devices (Telemetry)',
      description: 'List managed ChromeOS devices with telemetry (chromemanagement.telemetry.devices.list).',
      inputSchema: z.object({ customer: z.string().default('customers/my_customer'), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [CHROME_TELEMETRY_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHROME_TELEMETRY_READ]);
        const url = queryUrl(CHROME, `/${resourcePath(input.customer, 'customer')}/telemetry/devices`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_chrome_list_devices', fetchFn);
      },
    },
    {
      name: 'google_chrome_list_users',
      service: 'chrome_management',
      title: 'List ChromeOS Users (Telemetry)',
      description: 'List ChromeOS telemetry users (chromemanagement.telemetry.users.list).',
      inputSchema: z.object({ customer: z.string().default('customers/my_customer'), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [CHROME_TELEMETRY_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHROME_TELEMETRY_READ]);
        const url = queryUrl(CHROME, `/${resourcePath(input.customer, 'customer')}/telemetry/users`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_chrome_list_users', fetchFn);
      },
    },
    {
      name: 'google_chrome_list_browsers',
      service: 'chrome_management',
      title: 'List Chrome Browsers',
      description: 'List Chrome browser installations (chromemanagement.chromeBrowsers.list).',
      inputSchema: z.object({ customer: z.string().default('customers/my_customer'), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [CHROME_BROWSERS_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHROME_BROWSERS_READ]);
        const url = queryUrl(CHROME, `/${resourcePath(input.customer, 'customer')}/chromeBrowsers`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_chrome_list_browsers', fetchFn);
      },
    },
    {
      name: 'google_chrome_list_profiles',
      service: 'chrome_management',
      title: 'List Chrome Profiles',
      description: 'List Chrome browser profiles (chromemanagement.profiles.list).',
      inputSchema: z.object({ customer: z.string().default('customers/my_customer'), filter: z.string().optional(), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [CHROME_PROFILES_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHROME_PROFILES_READ]);
        const url = queryUrl(CHROME, `/${resourcePath(input.customer, 'customer')}/profiles`, { filter: input.filter, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_chrome_list_profiles', fetchFn);
      },
    },
    {
      name: 'google_chrome_list_enrollment_tokens',
      service: 'chrome_management',
      title: 'List Chrome Enrollment Tokens',
      description: 'List ChromeOS enrollment tokens (chromemanagement.enrollmentTokens.list).',
      inputSchema: z.object({ customer: z.string().default('customers/my_customer'), pageSize: z.number().int().min(1).max(1000).default(100), pageToken: z.string().optional() }),
      requiredScopes: [CHROME_TOKENS_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHROME_TOKENS_READ]);
        const url = queryUrl(CHROME, `/${resourcePath(input.customer, 'customer')}/enrollmentTokens`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_chrome_list_enrollment_tokens', fetchFn);
      },
    },
    {
      name: 'google_chrome_count_devices_needing_attention',
      service: 'chrome_management',
      title: 'Count Devices Needing Attention',
      description: 'Count ChromeOS devices needing attention (chromemanagement.reports.countChromeDevicesThatNeedAttention).',
      inputSchema: z.object({ customer: z.string().default('customers/my_customer'), orgUnitId: z.string().optional() }),
      requiredScopes: [CHROME_REPORTS_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHROME_REPORTS_READ]);
        const url = queryUrl(CHROME, `/${resourcePath(input.customer, 'customer')}/reports:countChromeDevicesThatNeedAttention`, { orgUnitId: input.orgUnitId });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_chrome_count_devices_needing_attention', fetchFn);
      },
    },
    {
      name: 'google_chrome_count_browsers_needing_attention',
      service: 'chrome_management',
      title: 'Count Browsers Needing Attention',
      description: 'Count Chrome browsers needing attention (chromemanagement.reports.countChromeBrowsersNeedingAttention).',
      inputSchema: z.object({ customer: z.string().default('customers/my_customer'), orgUnitId: z.string().optional() }),
      requiredScopes: [CHROME_REPORTS_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CHROME_REPORTS_READ]);
        const url = queryUrl(CHROME, `/${resourcePath(input.customer, 'customer')}/reports:countChromeBrowsersNeedingAttention`, { orgUnitId: input.orgUnitId });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_chrome_count_browsers_needing_attention', fetchFn);
      },
    },
    // --- Apps Marketplace -----------------------------------------------------
    {
      name: 'google_appsmarket_get_customer_license',
      service: 'apps_marketplace',
      title: 'Get Customer App License',
      description: 'Fetch a Marketplace app license for a customer (appsmarket.customerLicense.get).',
      inputSchema: z.object({ applicationId: z.string().min(1), customerId: z.string().min(1) }),
      requiredScopes: [APPSMARKET_LICENSE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPSMARKET_LICENSE]);
        const url = `${APPSMARKET}/customerLicense/${pathSegment(input.applicationId, 'applicationId')}/${pathSegment(input.customerId, 'customerId')}`;
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_appsmarket_get_customer_license', fetchFn);
      },
    },
    {
      name: 'google_appsmarket_get_user_license',
      service: 'apps_marketplace',
      title: 'Get User App License',
      description: 'Fetch a Marketplace app license for a user (appsmarket.userLicense.get).',
      inputSchema: z.object({ applicationId: z.string().min(1), userId: z.string().min(1) }),
      requiredScopes: [APPSMARKET_LICENSE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([APPSMARKET_LICENSE]);
        const url = `${APPSMARKET}/userLicense/${pathSegment(input.applicationId, 'applicationId')}/${pathSegment(input.userId, 'userId')}`;
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_appsmarket_get_user_license', fetchFn);
      },
    },
    // --- Classroom rosters / invitations / guardians -------------------------
    {
      name: 'google_classroom_list_students',
      service: 'classroom',
      title: 'List Classroom Students',
      description: 'List students enrolled in a course (classroom.courses.students.list).',
      inputSchema: z.object({ courseId: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(30), pageToken: z.string().optional() }),
      requiredScopes: [CLASSROOM_ROSTERS_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_ROSTERS_READ]);
        const url = queryUrl(CLASSROOM, `/courses/${pathSegment(input.courseId, 'courseId')}/students`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_classroom_list_students', fetchFn);
      },
    },
    {
      name: 'google_classroom_list_teachers',
      service: 'classroom',
      title: 'List Classroom Teachers',
      description: 'List teachers of a course (classroom.courses.teachers.list).',
      inputSchema: z.object({ courseId: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(30), pageToken: z.string().optional() }),
      requiredScopes: [CLASSROOM_ROSTERS_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_ROSTERS_READ]);
        const url = queryUrl(CLASSROOM, `/courses/${pathSegment(input.courseId, 'courseId')}/teachers`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_classroom_list_teachers', fetchFn);
      },
    },
    {
      name: 'google_classroom_get_user_profile',
      service: 'classroom',
      title: 'Get Classroom User Profile',
      description: 'Fetch a Classroom user profile (classroom.userProfiles.get).',
      inputSchema: z.object({ userId: z.string().min(1) }),
      requiredScopes: [CLASSROOM_ROSTERS_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_ROSTERS_READ]);
        return await restCall(`${CLASSROOM}/userProfiles/${pathSegment(input.userId, 'userId')}`, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_classroom_get_user_profile', fetchFn);
      },
    },
    {
      name: 'google_classroom_create_invitation',
      service: 'classroom',
      title: 'Invite User to Classroom Course',
      description: 'Create a course invitation (classroom.invitations.create).',
      inputSchema: z.object({ courseId: z.string().min(1), userId: z.string().min(1), role: z.enum(['STUDENT', 'TEACHER', 'OWNER']).default('STUDENT') }),
      requiredScopes: [CLASSROOM_ROSTERS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_ROSTERS]);
        const body = { courseId: input.courseId, userId: input.userId, role: input.role };
        return await restCall(`${CLASSROOM}/invitations`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_classroom_create_invitation', fetchFn);
      },
    },
    {
      name: 'google_classroom_list_invitations',
      service: 'classroom',
      title: 'List Classroom Invitations',
      description: 'List course invitations (classroom.invitations.list).',
      inputSchema: z.object({ courseId: z.string().optional(), userId: z.string().optional(), pageSize: z.number().int().min(1).max(100).default(30), pageToken: z.string().optional() }),
      requiredScopes: [CLASSROOM_ROSTERS_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_ROSTERS_READ]);
        const url = queryUrl(CLASSROOM, '/invitations', { courseId: input.courseId, userId: input.userId, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_classroom_list_invitations', fetchFn);
      },
    },
    {
      name: 'google_classroom_delete_invitation',
      service: 'classroom',
      title: 'Delete Classroom Invitation',
      description: 'Delete a course invitation (classroom.invitations.delete).',
      inputSchema: z.object({ id: z.string().min(1) }),
      requiredScopes: [CLASSROOM_ROSTERS],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_ROSTERS]);
        await restCall(`${CLASSROOM}/invitations/${pathSegment(input.id, 'id')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_classroom_delete_invitation', fetchFn);
        return { deleted: input.id };
      },
    },
    {
      name: 'google_classroom_accept_invitation',
      service: 'classroom',
      title: 'Accept Classroom Invitation',
      description: 'Accept a course invitation (classroom.invitations.accept).',
      inputSchema: z.object({ id: z.string().min(1) }),
      requiredScopes: [CLASSROOM_ROSTERS],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_ROSTERS]);
        return await restCall(`${CLASSROOM}/invitations/${pathSegment(input.id, 'id')}:accept`, { method: 'POST', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_classroom_accept_invitation', fetchFn);
      },
    },
    {
      name: 'google_classroom_list_guardians',
      service: 'classroom',
      title: 'List Student Guardians',
      description: 'List guardians of a student (classroom.userProfiles.guardians.list).',
      inputSchema: z.object({ studentId: z.string().min(1), invitedEmailAddress: z.string().optional(), pageSize: z.number().int().min(1).max(100).default(30), pageToken: z.string().optional() }),
      requiredScopes: [CLASSROOM_GUARDIAN_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_GUARDIAN_READ]);
        const url = queryUrl(CLASSROOM, `/userProfiles/${pathSegment(input.studentId, 'studentId')}/guardians`, { invitedEmailAddress: input.invitedEmailAddress, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_classroom_list_guardians', fetchFn);
      },
    },
    {
      name: 'google_classroom_list_guardian_invitations',
      service: 'classroom',
      title: 'List Guardian Invitations',
      description: 'List guardian invitations for a student (classroom.userProfiles.guardianInvitations.list).',
      inputSchema: z.object({ studentId: z.string().min(1), invitedEmailAddress: z.string().optional(), states: z.string().optional(), pageSize: z.number().int().min(1).max(100).default(30), pageToken: z.string().optional() }),
      requiredScopes: [CLASSROOM_GUARDIAN_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_GUARDIAN_READ]);
        const url = queryUrl(CLASSROOM, `/userProfiles/${pathSegment(input.studentId, 'studentId')}/guardianInvitations`, { invitedEmailAddress: input.invitedEmailAddress, states: input.states, pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_classroom_list_guardian_invitations', fetchFn);
      },
    },
    {
      name: 'google_classroom_create_guardian_invitation',
      service: 'classroom',
      title: 'Create Guardian Invitation',
      description: 'Invite a guardian for a student (classroom.userProfiles.guardianInvitations.create).',
      inputSchema: z.object({ studentId: z.string().min(1), invitedEmailAddress: z.string().email() }),
      requiredScopes: [CLASSROOM_GUARDIAN],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_GUARDIAN]);
        const body = { invitedEmailAddress: input.invitedEmailAddress, state: 'PENDING' };
        return await restCall(`${CLASSROOM}/userProfiles/${pathSegment(input.studentId, 'studentId')}/guardianInvitations`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_classroom_create_guardian_invitation', fetchFn);
      },
    },
    {
      name: 'google_classroom_cancel_guardian_invitation',
      service: 'classroom',
      title: 'Cancel Guardian Invitation',
      description: 'Cancel a pending guardian invitation (classroom.guardianInvitations.patch state=COMPLETE).',
      inputSchema: z.object({ studentId: z.string().min(1), invitationId: z.string().min(1) }),
      requiredScopes: [CLASSROOM_GUARDIAN],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_GUARDIAN]);
        const url = queryUrl(CLASSROOM, `/userProfiles/${pathSegment(input.studentId, 'studentId')}/guardianInvitations/${pathSegment(input.invitationId, 'invitationId')}`, { updateMask: 'state' });
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify({ state: 'COMPLETE' }) }, ctx, 'google_classroom_cancel_guardian_invitation', fetchFn);
      },
    },
    {
      name: 'google_classroom_delete_guardian',
      service: 'classroom',
      title: 'Delete Student Guardian',
      description: 'Remove a guardian link from a student (classroom.userProfiles.guardians.delete).',
      inputSchema: z.object({ studentId: z.string().min(1), guardianId: z.string().min(1) }),
      requiredScopes: [CLASSROOM_GUARDIAN],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([CLASSROOM_GUARDIAN]);
        const url = `${CLASSROOM}/userProfiles/${pathSegment(input.studentId, 'studentId')}/guardians/${pathSegment(input.guardianId, 'guardianId')}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_classroom_delete_guardian', fetchFn);
        return { deleted: input.guardianId };
      },
    },
  ],
};
