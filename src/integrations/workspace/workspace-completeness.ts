import { z } from 'zod';
import { bearerHeaders, pathSegment, queryUrl, resourcePath, restCall } from '../rest-helpers.js';
import type { IntegrationModule } from '../types.js';

/**
 * P2 #11 — Workspace completeness (Drive, Slides, Sheets, Meet).
 *
 * Fills the remaining high-value gaps: Drive export/shared-drive CRUD/
 * permission + comment mutation/access proposals, Slides page thumbnails,
 * Sheets values batchGet/batchUpdate + includeGridData, and Meet recordings /
 * smart notes / member management. Shapes verified against live Discovery
 * documents fetched 2026-12-21 (drive v3, slides v1, sheets v4, meet v2).
 *
 * Scope note: every tool here uses write-capable scopes (drive / spreadsheets /
 * presentations / meetings.space.created) — none is `read`, so READ_ONLY is
 * unaffected. Irreversible deletes are `destructive`.
 */
const fetchFn: typeof fetch = (input, init) => globalThis.fetch(input, init);

const DRIVE = 'https://www.googleapis.com/drive/v3';
const SLIDES = 'https://slides.googleapis.com/v1';
const SHEETS = 'https://sheets.googleapis.com/v4';
const MEET = 'https://meet.googleapis.com/v2';

const DRIVE_RW = 'https://www.googleapis.com/auth/drive';
const SHEETS_RW = 'https://www.googleapis.com/auth/spreadsheets';
const SLIDES_RW = 'https://www.googleapis.com/auth/presentations';
const MEET_CREATE = 'https://www.googleapis.com/auth/meetings.space.created';

export const workspaceCompletenessModule: IntegrationModule = {
  id: 'workspace:completeness',
  category: 'workspace',
  displayName: 'Workspace Completeness (Drive export/shared drives, Slides thumbnails, Sheets batch, Meet recordings)',
  mode: 'direct_rest',
  requiredScopes: [DRIVE_RW, SHEETS_RW, SLIDES_RW, MEET_CREATE],
  tools: [
    // --- Drive: export --------------------------------------------------------
    {
      name: 'google_drive_export_file',
      service: 'drive',
      title: 'Export Google Drive File',
      description: 'Export a Google-native file as PDF/DOCX/CSV (drive.files.export).',
      inputSchema: z.object({
        fileId: z.string().min(1),
        mimeType: z.enum(['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/csv', 'text/plain', 'application/zip']),
      }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = queryUrl(DRIVE, `/files/${pathSegment(input.fileId, 'fileId')}/export`, { mimeType: input.mimeType });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_drive_export_file', fetchFn);
      },
    },
    // --- Drive: shared drives -------------------------------------------------
    {
      name: 'google_drive_create_shared_drive',
      service: 'drive',
      title: 'Create Shared Drive',
      description: 'Create a shared drive (drive.drives.create).',
      inputSchema: z.object({ name: z.string().min(1), requestId: z.string().min(1).describe('Client-generated id for idempotency.') }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = queryUrl(DRIVE, '/drives', { requestId: input.requestId });
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ name: input.name }) }, ctx, 'google_drive_create_shared_drive', fetchFn);
      },
    },
    {
      name: 'google_drive_update_shared_drive',
      service: 'drive',
      title: 'Update Shared Drive',
      description: 'Patch a shared drive (drive.drives.update).',
      inputSchema: z.object({ driveId: z.string().min(1), name: z.string().optional(), useDomainAdminAccess: z.boolean().optional() }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = queryUrl(DRIVE, `/drives/${pathSegment(input.driveId, 'driveId')}`, { useDomainAdminAccess: input.useDomainAdminAccess });
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify({ name: input.name ?? '' }) }, ctx, 'google_drive_update_shared_drive', fetchFn);
      },
    },
    {
      name: 'google_drive_delete_shared_drive',
      service: 'drive',
      title: 'Delete Shared Drive',
      description: 'Permanently delete a shared drive (drive.drives.delete).',
      inputSchema: z.object({ driveId: z.string().min(1), allowItemDeletion: z.boolean().default(false) }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = queryUrl(DRIVE, `/drives/${pathSegment(input.driveId, 'driveId')}`, { allowItemDeletion: input.allowItemDeletion });
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_drive_delete_shared_drive', fetchFn);
        return { deleted: input.driveId };
      },
    },
    {
      name: 'google_drive_hide_shared_drive',
      service: 'drive',
      title: 'Hide Shared Drive',
      description: 'Hide a shared drive from the member list (drive.drives.hide).',
      inputSchema: z.object({ driveId: z.string().min(1) }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        await restCall(`${DRIVE}/drives/${pathSegment(input.driveId, 'driveId')}/hide`, { method: 'POST', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_drive_hide_shared_drive', fetchFn);
        return { hidden: input.driveId };
      },
    },
    {
      name: 'google_drive_unhide_shared_drive',
      service: 'drive',
      title: 'Unhide Shared Drive',
      description: 'Unhide a shared drive (drive.drives.unhide).',
      inputSchema: z.object({ driveId: z.string().min(1) }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        await restCall(`${DRIVE}/drives/${pathSegment(input.driveId, 'driveId')}/unhide`, { method: 'POST', headers: await bearerHeaders(auth), body: '{}' }, ctx, 'google_drive_unhide_shared_drive', fetchFn);
        return { hidden: false, driveId: input.driveId };
      },
    },
    // --- Drive: permissions ---------------------------------------------------
    {
      name: 'google_drive_create_permission',
      service: 'drive',
      title: 'Create Drive Permission',
      description: 'Grant access to a file (drive.permissions.create). Use sendNotificationEmail=false for silent grants.',
      inputSchema: z.object({
        fileId: z.string().min(1),
        type: z.enum(['user', 'group', 'domain', 'anyone']),
        role: z.enum(['owner', 'organizer', 'fileOrganizer', 'writer', 'commenter', 'reader']),
        emailAddress: z.string().email().optional(),
        domain: z.string().optional(),
        sendNotificationEmail: z.boolean().default(true),
      }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'external_send',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const body: Record<string, unknown> = { type: input.type, role: input.role };
        if (input.emailAddress) body.emailAddress = input.emailAddress;
        if (input.domain) body.domain = input.domain;
        const url = queryUrl(DRIVE, `/files/${pathSegment(input.fileId, 'fileId')}/permissions`, { sendNotificationEmail: input.sendNotificationEmail });
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_drive_create_permission', fetchFn);
      },
    },
    {
      name: 'google_drive_update_permission',
      service: 'drive',
      title: 'Update Drive Permission',
      description: 'Change the role of an existing permission (drive.permissions.update).',
      inputSchema: z.object({
        fileId: z.string().min(1), permissionId: z.string().min(1),
        role: z.enum(['owner', 'organizer', 'fileOrganizer', 'writer', 'commenter', 'reader']),
        transferOwnership: z.boolean().optional(),
      }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'external_send',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = queryUrl(DRIVE, `/files/${pathSegment(input.fileId, 'fileId')}/permissions/${pathSegment(input.permissionId, 'permissionId')}`, { transferOwnership: input.transferOwnership });
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify({ role: input.role }) }, ctx, 'google_drive_update_permission', fetchFn);
      },
    },
    // --- Drive: comments/replies ---------------------------------------------
    {
      name: 'google_drive_update_comment',
      service: 'drive',
      title: 'Edit Drive Comment',
      description: 'Edit the content of a comment (drive.comments.update).',
      inputSchema: z.object({ fileId: z.string().min(1), commentId: z.string().min(1), content: z.string().min(1) }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = `${DRIVE}/files/${pathSegment(input.fileId, 'fileId')}/comments/${pathSegment(input.commentId, 'commentId')}`;
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify({ content: input.content }) }, ctx, 'google_drive_update_comment', fetchFn);
      },
    },
    {
      name: 'google_drive_delete_comment',
      service: 'drive',
      title: 'Delete Drive Comment',
      description: 'Permanently delete a comment (drive.comments.delete).',
      inputSchema: z.object({ fileId: z.string().min(1), commentId: z.string().min(1) }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = `${DRIVE}/files/${pathSegment(input.fileId, 'fileId')}/comments/${pathSegment(input.commentId, 'commentId')}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_drive_delete_comment', fetchFn);
        return { deleted: input.commentId };
      },
    },
    {
      name: 'google_drive_update_reply',
      service: 'drive',
      title: 'Edit Drive Reply',
      description: 'Edit a comment reply (drive.replies.update).',
      inputSchema: z.object({ fileId: z.string().min(1), commentId: z.string().min(1), replyId: z.string().min(1), content: z.string().min(1) }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = `${DRIVE}/files/${pathSegment(input.fileId, 'fileId')}/comments/${pathSegment(input.commentId, 'commentId')}/replies/${pathSegment(input.replyId, 'replyId')}`;
        return await restCall(url, { method: 'PATCH', headers: await bearerHeaders(auth), body: JSON.stringify({ content: input.content }) }, ctx, 'google_drive_update_reply', fetchFn);
      },
    },
    {
      name: 'google_drive_delete_reply',
      service: 'drive',
      title: 'Delete Drive Reply',
      description: 'Delete a comment reply (drive.replies.delete).',
      inputSchema: z.object({ fileId: z.string().min(1), commentId: z.string().min(1), replyId: z.string().min(1) }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = `${DRIVE}/files/${pathSegment(input.fileId, 'fileId')}/comments/${pathSegment(input.commentId, 'commentId')}/replies/${pathSegment(input.replyId, 'replyId')}`;
        await restCall(url, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_drive_delete_reply', fetchFn);
        return { deleted: input.replyId };
      },
    },
    // --- Drive: access proposals ---------------------------------------------
    {
      name: 'google_drive_list_access_proposals',
      service: 'drive',
      title: 'List Access Proposals',
      description: 'List pending access proposals on a file (drive.accessproposals.list).',
      inputSchema: z.object({ fileId: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = queryUrl(DRIVE, `/files/${pathSegment(input.fileId, 'fileId')}/accessproposals`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_drive_list_access_proposals', fetchFn);
      },
    },
    {
      name: 'google_drive_resolve_access_proposal',
      service: 'drive',
      title: 'Resolve Access Proposal',
      description: 'Approve or reject an access proposal (drive.accessproposals.resolve).',
      inputSchema: z.object({ fileId: z.string().min(1), proposalId: z.string().min(1), action: z.enum(['APPROVE', 'REJECT']) }),
      requiredScopes: [DRIVE_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([DRIVE_RW]);
        const url = `${DRIVE}/files/${pathSegment(input.fileId, 'fileId')}/accessproposals/${pathSegment(input.proposalId, 'proposalId')}:resolve`;
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ action: input.action }) }, ctx, 'google_drive_resolve_access_proposal', fetchFn);
      },
    },
    // --- Slides: thumbnails ---------------------------------------------------
    {
      name: 'google_slides_get_page_thumbnail',
      service: 'slides',
      title: 'Get Slide Thumbnail',
      description: 'Render a slide page as a thumbnail image URL (slides.pages.getThumbnail).',
      inputSchema: z.object({
        presentationId: z.string().min(1), pageObjectId: z.string().min(1),
        mimeType: z.enum(['PNG', 'JPEG']).default('PNG'),
        thumbnailSize: z.enum(['SMALL', 'MEDIUM', 'LARGE']).default('MEDIUM'),
      }),
      requiredScopes: [SLIDES_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SLIDES_RW]);
        const url = queryUrl(SLIDES, `/presentations/${pathSegment(input.presentationId, 'presentationId')}/pages/${pathSegment(input.pageObjectId, 'pageObjectId')}/thumbnail`, {
          'thumbnailProperties.mimeType': input.mimeType, 'thumbnailProperties.thumbnailSize': input.thumbnailSize,
        });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_slides_get_page_thumbnail', fetchFn);
      },
    },
    // --- Sheets: batch values + grid data ------------------------------------
    {
      name: 'google_sheets_batch_get_values',
      service: 'sheets',
      title: 'Batch Get Sheet Values',
      description: 'Read multiple ranges in one call (sheets.values.batchGet).',
      inputSchema: z.object({
        spreadsheetId: z.string().min(1), ranges: z.array(z.string().min(1)).min(1).max(100),
        valueRenderOption: z.enum(['FORMATTED_VALUE', 'UNFORMATTED_VALUE', 'FORMULA']).optional(),
        majorDimension: z.enum(['ROWS', 'COLUMNS']).optional(),
      }),
      requiredScopes: [SHEETS_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SHEETS_RW]);
        const url = queryUrl(SHEETS, `/spreadsheets/${pathSegment(input.spreadsheetId, 'spreadsheetId')}/values:batchGet`, {
          ranges: input.ranges.join(','), valueRenderOption: input.valueRenderOption, majorDimension: input.majorDimension,
        });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_sheets_batch_get_values', fetchFn);
      },
    },
    {
      name: 'google_sheets_batch_update_values',
      service: 'sheets',
      title: 'Batch Update Sheet Values',
      description: 'Write multiple ranges in one call (sheets.values.batchUpdate).',
      inputSchema: z.object({
        spreadsheetId: z.string().min(1),
        valueInputOption: z.enum(['RAW', 'USER_ENTERED']).default('USER_ENTERED'),
        data: z.array(z.object({ range: z.string().min(1), values: z.array(z.array(z.unknown())) })).min(1).max(100),
      }),
      requiredScopes: [SHEETS_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SHEETS_RW]);
        const url = queryUrl(SHEETS, `/spreadsheets/${pathSegment(input.spreadsheetId, 'spreadsheetId')}/values:batchUpdate`, { valueInputOption: input.valueInputOption });
        const body = { valueInputOption: input.valueInputOption, data: input.data };
        return await restCall(url, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify(body) }, ctx, 'google_sheets_batch_update_values', fetchFn);
      },
    },
    {
      name: 'google_sheets_get_with_grid_data',
      service: 'sheets',
      title: 'Get Spreadsheet With Cell Formatting',
      description: 'Read a spreadsheet including cell formatting via includeGridData (sheets.spreadsheets.get).',
      inputSchema: z.object({ spreadsheetId: z.string().min(1), ranges: z.array(z.string()).optional() }),
      requiredScopes: [SHEETS_RW],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([SHEETS_RW]);
        const url = queryUrl(SHEETS, `/spreadsheets/${pathSegment(input.spreadsheetId, 'spreadsheetId')}`, {
          includeGridData: true, ranges: input.ranges?.join(','),
        });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_sheets_get_with_grid_data', fetchFn);
      },
    },
    // --- Meet: recordings / smart notes / members -----------------------------
    {
      name: 'google_meet_list_recordings',
      service: 'meet',
      title: 'List Meet Recordings',
      description: 'List recordings for a conference record (meet.recordings.list).',
      inputSchema: z.object({ parent: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [MEET_CREATE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([MEET_CREATE]);
        const url = queryUrl(MEET, `/${resourcePath(input.parent, 'parent')}/recordings`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_meet_list_recordings', fetchFn);
      },
    },
    {
      name: 'google_meet_list_smart_notes',
      service: 'meet',
      title: 'List Meet Smart Notes',
      description: 'List smart notes for a conference record (meet.smartNotes.list).',
      inputSchema: z.object({ parent: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [MEET_CREATE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([MEET_CREATE]);
        const url = queryUrl(MEET, `/${resourcePath(input.parent, 'parent')}/smartNotes`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_meet_list_smart_notes', fetchFn);
      },
    },
    {
      name: 'google_meet_list_space_members',
      service: 'meet',
      title: 'List Meet Space Members',
      description: 'List members of a Meet space (meet.spaces.members.list).',
      inputSchema: z.object({ parent: z.string().min(1), pageSize: z.number().int().min(1).max(100).default(50), pageToken: z.string().optional() }),
      requiredScopes: [MEET_CREATE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([MEET_CREATE]);
        const url = queryUrl(MEET, `/${resourcePath(input.parent, 'parent')}/members`, { pageSize: input.pageSize, pageToken: input.pageToken });
        return await restCall(url, { method: 'GET', headers: await bearerHeaders(auth) }, ctx, 'google_meet_list_space_members', fetchFn);
      },
    },
    {
      name: 'google_meet_add_space_member',
      service: 'meet',
      title: 'Add Meet Space Member',
      description: 'Add a member to a Meet space (meet.spaces.members.create).',
      inputSchema: z.object({ parent: z.string().min(1), email: z.string().email() }),
      requiredScopes: [MEET_CREATE],
      riskLevel: 'write',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([MEET_CREATE]);
        return await restCall(`${MEET}/${resourcePath(input.parent, 'parent')}/members`, { method: 'POST', headers: await bearerHeaders(auth), body: JSON.stringify({ email: input.email }) }, ctx, 'google_meet_add_space_member', fetchFn);
      },
    },
    {
      name: 'google_meet_remove_space_member',
      service: 'meet',
      title: 'Remove Meet Space Member',
      description: 'Remove a member from a Meet space (meet.spaces.members.delete).',
      inputSchema: z.object({ name: z.string().min(1) }),
      requiredScopes: [MEET_CREATE],
      riskLevel: 'destructive',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([MEET_CREATE]);
        await restCall(`${MEET}/${resourcePath(input.name, 'name')}`, { method: 'DELETE', headers: await bearerHeaders(auth) }, ctx, 'google_meet_remove_space_member', fetchFn);
        return { deleted: input.name };
      },
    },
  ],
};
