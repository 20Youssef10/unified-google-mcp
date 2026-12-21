import type { IntegrationModule } from '../types.js';
/**
 * v0.4.0 Workspace Admin suite (read-heavy by design):
 * - Admin SDK Directory API: users, org units, groups (domain inventory)
 * - Admin SDK Reports API: audit activities and usage reports
 * - Google Vault API: matters and exports inventory
 * Read-only posture keeps PII exposure deliberate and auditable.
 */
export declare const workspaceAdminModule: IntegrationModule;
/**
 * Google Classroom API (v1) — course inventory plus the coursework and
 * student-submission write paths (create/update coursework, list/get/grade/
 * return submissions). Requires an account with domain (faculty) access.
 */
export declare const classroomModule: IntegrationModule;
