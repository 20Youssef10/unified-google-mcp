export interface StoredTokenBundle {
  accountId: string;
  email?: string;
  accessToken: string;
  refreshToken?: string;
  expiryDate?: number;
  scopes: string[];
  tokenType?: string;
  updatedAt: string;
}

export interface TokenStore {
  get(accountId: string): Promise<StoredTokenBundle | undefined>;
  set(accountId: string, bundle: StoredTokenBundle): Promise<void>;
  delete(accountId: string): Promise<void>;
  listAccounts(): Promise<string[]>;
}

export interface ScopePreset {
  id: string;
  description: string;
  scopes: readonly string[];
  containsRestrictedScopes: boolean;
}

const GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL_COMPOSE = 'https://www.googleapis.com/auth/gmail.send';
const GMAIL_MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_READ = 'https://www.googleapis.com/auth/drive.readonly';
// P0 #1: Drive Activity (who-changed-what audit trail) has its own read scope.
const DRIVE_ACTIVITY_READ = 'https://www.googleapis.com/auth/drive.activity.readonly';
const DRIVE_FULL = 'https://www.googleapis.com/auth/drive';
const DOCS_READ = 'https://www.googleapis.com/auth/documents.readonly';
const DOCS_WRITE = 'https://www.googleapis.com/auth/documents';
const SHEETS_READ = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const SHEETS_WRITE = 'https://www.googleapis.com/auth/spreadsheets';
const SLIDES_READ = 'https://www.googleapis.com/auth/presentations.readonly';
const SLIDES_WRITE = 'https://www.googleapis.com/auth/presentations';
const CAL_READ = 'https://www.googleapis.com/auth/calendar.readonly';
const CAL_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const TASKS_READ = 'https://www.googleapis.com/auth/tasks.readonly';
const TASKS_WRITE = 'https://www.googleapis.com/auth/tasks';
const CHAT_SPACES_READ = 'https://www.googleapis.com/auth/chat.spaces.readonly';
const CHAT_MESSAGES_READ = 'https://www.googleapis.com/auth/chat.messages.readonly';
const CHAT_MESSAGES_CREATE = 'https://www.googleapis.com/auth/chat.messages.create';
const CONTACTS_READ = 'https://www.googleapis.com/auth/contacts.readonly';
const FORMS_READ = 'https://www.googleapis.com/auth/forms.body.readonly';
const FORMS_RESP_READ = 'https://www.googleapis.com/auth/forms.responses.readonly';
const YOUTUBE_READ = 'https://www.googleapis.com/auth/youtube.readonly';
const GCS_READ = 'https://www.googleapis.com/auth/devstorage.read_only';
const BQ_READ = 'https://www.googleapis.com/auth/bigquery.readonly';
const LOGGING_READ = 'https://www.googleapis.com/auth/logging.read';
const MONITORING_READ = 'https://www.googleapis.com/auth/monitoring.read';
const PUBSUB_READ = 'https://www.googleapis.com/auth/pubsub.readonly';
const CLOUD_PLATFORM_READ = 'https://www.googleapis.com/auth/cloud-platform.read-only';
const KEEP_READ = 'https://www.googleapis.com/auth/keep.readonly';
const KEEP_WRITE = 'https://www.googleapis.com/auth/keep';
const MEET_SPACE_READ = 'https://www.googleapis.com/auth/meetings.space.readonly';
const SCRIPT_READ = 'https://www.googleapis.com/auth/script.readonly';
const CLOUD_IDENTITY_GROUPS_READ = 'https://www.googleapis.com/auth/cloud-identity.groups.readonly';
const FIREBASE = 'https://www.googleapis.com/auth/firebase';
const FIREBASE_READ = 'https://www.googleapis.com/auth/firebase.readonly';
const FIREBASE_DATABASE = 'https://www.googleapis.com/auth/firebase.database';
const FIREBASE_DATABASE_READ = 'https://www.googleapis.com/auth/firebase.database.readonly';
const FIREBASE_MESSAGING = 'https://www.googleapis.com/auth/firebase.messaging';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
const CLASSROOM_COURSES_READ = 'https://www.googleapis.com/auth/classroom.courses.readonly';
const CLASSROOM_COURSEWORK_READ = 'https://www.googleapis.com/auth/classroom.coursework.students.readonly';
const CLASSROOM_ANNOUNCEMENTS_READ = 'https://www.googleapis.com/auth/classroom.announcements.readonly';
const CLASSROOM_COURSEWORK_ME = 'https://www.googleapis.com/auth/classroom.coursework.me';
const CLASSROOM_COURSEWORK = 'https://www.googleapis.com/auth/classroom.coursework.students';
// P3 #17: Chrome Management + Classroom roster/guardian read scopes.
const CHROME_TELEMETRY_READ = 'https://www.googleapis.com/auth/chrome.management.telemetry.readonly';
const CHROME_BROWSERS_READ = 'https://www.googleapis.com/auth/chrome.management.browsers.readonly';
const CHROME_PROFILES_READ = 'https://www.googleapis.com/auth/chrome.management.profiles.readonly';
const CHROME_TOKENS_READ = 'https://www.googleapis.com/auth/chrome.management.enrollmenttokens.readonly';
const CHROME_REPORTS_READ = 'https://www.googleapis.com/auth/chrome.management.reports.readonly';
const CLASSROOM_ROSTERS_READ = 'https://www.googleapis.com/auth/classroom.rosters.readonly';
const CLASSROOM_GUARDIAN_READ = 'https://www.googleapis.com/auth/classroom.guardianlinks.students.readonly';

// Read-capable scopes that have no `.readonly` variant of their own (or whose
// tools deliberately use the settings/basic variant). H-09: these belong in
// everything-ro because read tools legitimately require them.
const GMAIL_SETTINGS_BASIC = 'https://www.googleapis.com/auth/gmail.settings.basic';
const CHAT_MEMBERSHIPS_READ = 'https://www.googleapis.com/auth/chat.memberships.readonly';
const CONTACTS_GROUPS_READ = 'https://www.googleapis.com/auth/contactsgroups.readonly';
const USERINFO_PROFILE = 'https://www.googleapis.com/auth/userinfo.profile';
const CLOUD_VISION = 'https://www.googleapis.com/auth/cloud-vision';
const CLOUD_LANGUAGE = 'https://www.googleapis.com/auth/cloud-language';
const ADMIN_DIRECTORY_USER_READ = 'https://www.googleapis.com/auth/admin.directory.user.readonly';
const ADMIN_DIRECTORY_ORGUNIT_READ = 'https://www.googleapis.com/auth/admin.directory.orgunit.readonly';
// P1 #5: Admin read scopes with no existing constant.
const ADMIN_USER_ALIAS_READ = 'https://www.googleapis.com/auth/admin.directory.user.alias.readonly';
const ADMIN_GROUP_MEMBER_READ = 'https://www.googleapis.com/auth/admin.directory.group.member.readonly';
const CI_DEVICES_READ = 'https://www.googleapis.com/auth/cloud-identity.devices.readonly';
// P1 #7: read-only scopes that DO exist in Discovery.
const ORG_POLICY_READ = 'https://www.googleapis.com/auth/organizationpolicy.readonly';
const SERVICE_HEALTH_READ = 'https://www.googleapis.com/auth/servicehealth.readonly';
const ADMIN_DIRECTORY_GROUP_READ = 'https://www.googleapis.com/auth/admin.directory.group.readonly';
const ADMIN_REPORTS_AUDIT_READ = 'https://www.googleapis.com/auth/admin.reports.audit.readonly';
const ADMIN_REPORTS_USAGE_READ = 'https://www.googleapis.com/auth/admin.reports.usage.readonly';
const EDISCOVERY_READ = 'https://www.googleapis.com/auth/ediscovery.readonly';
const ANALYTICS_READ = 'https://www.googleapis.com/auth/analytics.readonly';
const WEBMASTERS_READ = 'https://www.googleapis.com/auth/webmasters.readonly';
// P1-7 (M-09): read scopes used by approved Discovery entries / curated tools.
const COMPUTE_READ = 'https://www.googleapis.com/auth/compute.readonly';
const RUN_READ = 'https://www.googleapis.com/auth/run.readonly';
const CONTAINER_READ = 'https://www.googleapis.com/auth/container.read-only';
const CLOUD_BILLING_READ = 'https://www.googleapis.com/auth/cloud-billing.readonly';
const CONTACTS_OTHER_READ = 'https://www.googleapis.com/auth/contacts.other.readonly';

/**
 * Scopes that grant write authority. A tool classified `read` must never
 * require one of these (H-02): the T-1 catalogue invariant enforces it, and
 * the READ_ONLY startup check reports any violation.
 */
export const WRITE_SCOPES: ReadonlySet<string> = new Set([
  // P1 #4/#5: Gmail lifecycle + Admin/identity write scopes (live Discovery).
  'https://www.googleapis.com/auth/admin.directory.user',
  'https://www.googleapis.com/auth/admin.directory.user.security',
  'https://www.googleapis.com/auth/admin.directory.user.alias',
  'https://www.googleapis.com/auth/admin.directory.group',
  'https://www.googleapis.com/auth/admin.directory.group.member',
  'https://www.googleapis.com/auth/admin.directory.orgunit',
  'https://www.googleapis.com/auth/apps.alerts',
  'https://www.googleapis.com/auth/apps.groups.settings',
  'https://www.googleapis.com/auth/cloud-identity.devices',
  // P1 #7: no read-only variants exist for these APIs in Discovery.
  'https://www.googleapis.com/auth/securitycenter',
  'https://www.googleapis.com/auth/cloudasset',
  'https://www.googleapis.com/auth/bigquery',
  'https://www.googleapis.com/auth/bigquery.insertdata',
  'https://www.googleapis.com/auth/bigquery.jobs.create',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/chat.bot',
  'https://www.googleapis.com/auth/chat.messages',
  'https://www.googleapis.com/auth/chat.messages.create',
  'https://www.googleapis.com/auth/chat.spaces',
  'https://www.googleapis.com/auth/apps.licensing',
  'https://www.googleapis.com/auth/appsmarketplace.license',
  'https://www.googleapis.com/auth/classroom.coursework.me',
  'https://www.googleapis.com/auth/classroom.guardianlinks.students',
  'https://www.googleapis.com/auth/classroom.rosters',
  'https://www.googleapis.com/auth/classroom.coursework.students',
  'https://www.googleapis.com/auth/cloud-build',
  'https://www.googleapis.com/auth/cloud-identity.groups',
  'https://www.googleapis.com/auth/cloud-language',
  'https://www.googleapis.com/auth/cloud-tasks',
  'https://www.googleapis.com/auth/cloud-vision',
  'https://www.googleapis.com/auth/compute',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/devstorage.read_write',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/firebase',
  'https://www.googleapis.com/auth/firebase.database',
  'https://www.googleapis.com/auth/firebase.messaging',
  'https://www.googleapis.com/auth/forms.body',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.messages.delete',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.settings.sharing',
  'https://www.googleapis.com/auth/keep',
  'https://www.googleapis.com/auth/logging.write',
  'https://www.googleapis.com/auth/monitoring.write',
  'https://www.googleapis.com/auth/ndev.clouddns.readwrite',
  'https://www.googleapis.com/auth/presentations',
  'https://www.googleapis.com/auth/pubsub',
  'https://www.googleapis.com/auth/run',
  'https://www.googleapis.com/auth/run.admin',
  'https://www.googleapis.com/auth/script.deployments',
  'https://www.googleapis.com/auth/script.projects',
  'https://www.googleapis.com/auth/script.scriptapp',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/youtube.force-ssl',
]);

/**
 * Scopes that are read-capable despite not carrying a `.readonly` / `.read`
 * suffix. Google exposes no narrower scope for these read capabilities:
 * `gmail.settings.basic` backs the Gmail settings read tools,
 * `userinfo.profile` backs google_people_get_profile, and `drive.file` backs
 * every Drive tool (including the `drive-file` preset). Without this explicit
 * list, isWriteScope() falls through to the suffix check and toReadOnlyScopes()
 * strips them — breaking READ_ONLY deployments and the drive-file preset.
 */
const READ_CAPABLE_SCOPE_EXCEPTIONS: ReadonlySet<string> = new Set([
  'https://www.googleapis.com/auth/gmail.settings.basic',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/drive.file',
  // Google Photos Library scope that only reads media items and albums
  // created by the developer's app (post March 2025 scope model).
  'https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata',
]);

/**
 * True when a scope grants write authority: it is listed in WRITE_SCOPES or
 * its name is not a read variant. `cloud-platform` is the full (write) scope;
 * `cloud-platform.read-only`, `*.readonly`, `*.read` and `*_read_only` are
 * read-capable. Exceptions that are read-capable without a read suffix are
 * listed in READ_CAPABLE_SCOPE_EXCEPTIONS above and are checked FIRST.
 */
export function isWriteScope(scope: string): boolean {
  if (READ_CAPABLE_SCOPE_EXCEPTIONS.has(scope)) return false;
  if (WRITE_SCOPES.has(scope)) return true;
  const tail = scope.slice(scope.lastIndexOf('/') + 1);
  // Google uses both `*.read_only` (e.g. devstorage.read_only) and
  // `*_read_only` forms; recognise both so read scopes are never treated as
  // write scopes (and never stripped from READ_ONLY OAuth consent).
  return !(
    tail.endsWith('.readonly') ||
    tail.endsWith('.read') ||
    tail.endsWith('.read_only') ||
    tail.endsWith('_read_only') ||
    tail.endsWith('read-only')
  );
}

/**
 * Google OAuth scope-implication map: when a client holds the KEY scope, it
 * also holds every listed implied scope (broader write/admin scopes satisfy
 * the narrower read scopes they cover). Used by OAuthManager so a preset like
 * workspace-rw or gcp-platform-read satisfies read tools that declare
 * `.readonly` variants instead of failing with a false SCOPE_DENIED.
 */
export const SCOPE_IMPLICATIONS: Readonly<Record<string, readonly string[]>> = {
  [CLOUD_PLATFORM]: [
    CLOUD_PLATFORM_READ,
    BQ_READ,
    GCS_READ,
    LOGGING_READ,
    MONITORING_READ,
    PUBSUB_READ,
    COMPUTE_READ,
    RUN_READ,
    CONTAINER_READ,
    CLOUD_BILLING_READ,
  ],
  [CLOUD_PLATFORM_READ]: [
    BQ_READ,
    GCS_READ,
    LOGGING_READ,
    MONITORING_READ,
    PUBSUB_READ,
    COMPUTE_READ,
    RUN_READ,
    CONTAINER_READ,
    CLOUD_BILLING_READ,
  ],
  [CONTACTS_READ]: [CONTACTS_OTHER_READ],
  [FIREBASE]: [FIREBASE_READ, FIREBASE_DATABASE, FIREBASE_DATABASE_READ],
  [FIREBASE_DATABASE]: [FIREBASE_DATABASE_READ],
  [GMAIL_MODIFY]: [GMAIL_READ],
  [DOCS_WRITE]: [DOCS_READ],
  [SHEETS_WRITE]: [SHEETS_READ],
  [SLIDES_WRITE]: [SLIDES_READ],
  [CAL_EVENTS]: [CAL_READ],
  [TASKS_WRITE]: [TASKS_READ],
  [KEEP_WRITE]: [KEEP_READ],
  [DRIVE_FULL]: [DRIVE_READ, DRIVE_FILE],
  // NOTE (L-16): `drive.readonly` implies `drive.file` only for READ tools —
  // handled explicitly in scopeSatisfiedBy so a read-only grant cannot satisfy
  // a write tool that requires drive.file.
};

/**
 * True when a granted scope set satisfies the required scope — either the
 * exact scope is held, or one of the held scopes implies it.
 * L-16: `drive.readonly` ⇒ `drive.file` only when allowDriveReadForFile is set
 * (i.e. the calling tool is classified `read`).
 */
export function scopeSatisfiedBy(
  required: string,
  granted: ReadonlySet<string>,
  options: { allowDriveReadForFile?: boolean } = {},
): boolean {
  if (granted.has(required)) return true;
  if (required === DRIVE_FILE && options.allowDriveReadForFile && granted.has(DRIVE_READ)) return true;
  for (const scope of granted) {
    if (scope === DRIVE_READ && required === DRIVE_FILE) continue;
    if (SCOPE_IMPLICATIONS[scope]?.includes(required)) return true;
  }
  return false;
}

export const SCOPE_PRESETS: Record<string, ScopePreset> = {
  'drive-file': {
    id: 'drive-file',
    description: 'Non-sensitive per-file Google Drive access.',
    scopes: [DRIVE_FILE],
    containsRestrictedScopes: false,
  },
  'calendar-read': {
    id: 'calendar-read',
    description: 'Read-only Google Calendar access.',
    scopes: [CAL_READ],
    containsRestrictedScopes: false,
  },
  'workspace-read': {
    id: 'workspace-read',
    description:
      'Read-only Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks, Chat, People, Forms, Keep, Meet, Apps Script and Google Groups access (includes restricted scopes).',
    scopes: [
      GMAIL_READ,
      DRIVE_READ,
      DRIVE_ACTIVITY_READ,
      DOCS_READ,
      SHEETS_READ,
      SLIDES_READ,
      CAL_READ,
      TASKS_READ,
      CHAT_SPACES_READ,
      CHAT_MESSAGES_READ,
      CHAT_MEMBERSHIPS_READ,
      GMAIL_SETTINGS_BASIC,
      CONTACTS_READ,
      CONTACTS_OTHER_READ,
      CONTACTS_GROUPS_READ,
      USERINFO_PROFILE,
      FORMS_READ,
      FORMS_RESP_READ,
      KEEP_READ,
      MEET_SPACE_READ,
      SCRIPT_READ,
      CLOUD_IDENTITY_GROUPS_READ,
    ],
    containsRestrictedScopes: true,
  },
  'workspace-rw': {
    id: 'workspace-rw',
    description:
      'Read/write Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks, Chat, People, Keep, Meet, Apps Script and Classroom coursework access (includes restricted scopes).',
    scopes: [
      GMAIL_READ,
      GMAIL_SETTINGS_BASIC,
      GMAIL_COMPOSE,
      GMAIL_MODIFY,
      DRIVE_FILE,
      DRIVE_READ, // drive-extra read tools need drive.readonly; C-01 contradiction #3
      DRIVE_ACTIVITY_READ,
      DOCS_WRITE,
      SHEETS_WRITE,
      SLIDES_WRITE,
      CAL_EVENTS,
      TASKS_WRITE,
      CHAT_SPACES_READ,
      CHAT_MESSAGES_READ,
      CHAT_MEMBERSHIPS_READ,
      CHAT_MESSAGES_CREATE,
      CONTACTS_READ,
      CONTACTS_OTHER_READ,
      CONTACTS_GROUPS_READ,
      USERINFO_PROFILE,
      KEEP_READ,
      KEEP_WRITE,
      MEET_SPACE_READ,
      SCRIPT_READ,
      CLASSROOM_COURSES_READ,
      CLASSROOM_COURSEWORK_READ,
      CLASSROOM_ANNOUNCEMENTS_READ,
      CLASSROOM_ROSTERS_READ,
      CLASSROOM_GUARDIAN_READ,
      CLASSROOM_COURSEWORK_ME,
      CLASSROOM_COURSEWORK,
    ],
    containsRestrictedScopes: true,
  },
  'youtube-read': {
    id: 'youtube-read',
    description: 'Read-only YouTube Data API v3 access.',
    scopes: [YOUTUBE_READ],
    containsRestrictedScopes: false,
  },
  'gcp-read': {
    id: 'gcp-read',
    description: 'Read-only Google Cloud (BigQuery, Storage, Logging, Monitoring, Pub/Sub) access.',
    scopes: [BQ_READ, GCS_READ, LOGGING_READ, MONITORING_READ, PUBSUB_READ],
    containsRestrictedScopes: false,
  },
  'gcp-platform-read': {
    id: 'gcp-platform-read',
    description: 'Broad read-only Google Cloud platform access (all cloud:* modules incl. Run, Compute, GKE, Functions, Spanner, Bigtable, KMS, Vertex AI and Firestore).',
    scopes: [CLOUD_PLATFORM_READ],
    containsRestrictedScopes: false,
  },
  'firebase-read': {
    id: 'firebase-read',
    description:
      'Read-only Firebase access: project/app inventory, Firestore, Realtime Database, Hosting, Rules, Remote Config templates and Auth project config.',
    scopes: [FIREBASE_READ, FIREBASE_DATABASE_READ, CLOUD_PLATFORM_READ],
    containsRestrictedScopes: false,
  },
  'firebase-admin': {
    id: 'firebase-admin',
    description:
      'Full Firebase administration incl. Firestore writes, Realtime Database writes, Remote Config publishing, FCM sends and Firebase Management.',
    scopes: [FIREBASE, FIREBASE_DATABASE, FIREBASE_MESSAGING, CLOUD_PLATFORM],
    containsRestrictedScopes: false,
  },
  'everything-ro': {
    id: 'everything-ro',
    description:
      'All read-only scopes this server supports across Workspace, Cloud, Firebase and YouTube — incl. cloud-platform.read-only so the Cloud modules (Run, Compute, GKE, Functions, Spanner, Bigtable, KMS, Vertex AI, Firestore) pass their scope checks, plus the read-capable scopes that have no .readonly variant (gmail.settings.basic, cloud-vision, cloud-language, userinfo.profile) (includes restricted scopes).',
    scopes: [
      GMAIL_READ,
      GMAIL_SETTINGS_BASIC,
      DRIVE_READ,
      DRIVE_ACTIVITY_READ,
      DOCS_READ,
      SHEETS_READ,
      SLIDES_READ,
      CAL_READ,
      TASKS_READ,
      CHAT_SPACES_READ,
      CHAT_MESSAGES_READ,
      CHAT_MEMBERSHIPS_READ,
      CONTACTS_READ,
      CONTACTS_GROUPS_READ,
      USERINFO_PROFILE,
      FORMS_READ,
      FORMS_RESP_READ,
      KEEP_READ,
      MEET_SPACE_READ,
      SCRIPT_READ,
      CLOUD_IDENTITY_GROUPS_READ,
      CLASSROOM_COURSES_READ,
      CLASSROOM_COURSEWORK_READ,
      CLASSROOM_ANNOUNCEMENTS_READ,
      CLASSROOM_ROSTERS_READ,
      CLASSROOM_GUARDIAN_READ,
      CHROME_TELEMETRY_READ,
      CHROME_BROWSERS_READ,
      CHROME_PROFILES_READ,
      CHROME_TOKENS_READ,
      CHROME_REPORTS_READ,
      YOUTUBE_READ,
      BQ_READ,
      GCS_READ,
      LOGGING_READ,
      MONITORING_READ,
      PUBSUB_READ,
      CLOUD_PLATFORM_READ,
      COMPUTE_READ,
      RUN_READ,
      CONTAINER_READ,
      CLOUD_BILLING_READ,
      CONTACTS_OTHER_READ,
      CLOUD_VISION,
      CLOUD_LANGUAGE,
      FIREBASE_READ,
      FIREBASE_DATABASE_READ,
      'https://www.googleapis.com/auth/photospicker.mediaitems.readonly',
      'https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata',
      'https://www.googleapis.com/auth/admanager.readonly',
      ADMIN_DIRECTORY_USER_READ,
      ADMIN_DIRECTORY_ORGUNIT_READ,
      ADMIN_DIRECTORY_GROUP_READ,
      ADMIN_REPORTS_AUDIT_READ,
      ADMIN_REPORTS_USAGE_READ,
      ADMIN_USER_ALIAS_READ,
      ADMIN_GROUP_MEMBER_READ,
      CI_DEVICES_READ,
      ORG_POLICY_READ,
      SERVICE_HEALTH_READ,
      EDISCOVERY_READ,
      ANALYTICS_READ,
      WEBMASTERS_READ,
    ],
    containsRestrictedScopes: true,
  },
  'admanager': {
    id: 'admanager',
    description: 'Google Ad Manager REST v1 read and write access (admanager + admanager.readonly).',
    scopes: ['https://www.googleapis.com/auth/admanager', 'https://www.googleapis.com/auth/admanager.readonly'],
    containsRestrictedScopes: false,
  },
  'photos-library': {
    id: 'photos-library',
    description: 'Google Photos Library upload plus read access to app-created media items and albums (post-2025 scopes).',
    scopes: [
      'https://www.googleapis.com/auth/photoslibrary.appendonly',
      'https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata',
    ],
    containsRestrictedScopes: false,
  },
  'discovery-read': {
    id: 'discovery-read',
    description: 'Read-only OAuth scopes covering every approval-gated Discovery manifest read tool (Workspace + Cloud read-only).',
    scopes: [
      'https://www.googleapis.com/auth/analytics.readonly',
      BQ_READ,
      CAL_READ,
      CHAT_MEMBERSHIPS_READ,
      CHAT_MESSAGES_READ,
      CHAT_SPACES_READ,
      CLASSROOM_COURSES_READ,
      CLASSROOM_COURSEWORK_READ,
      CLOUD_BILLING_READ,
      CLOUD_PLATFORM_READ,
      COMPUTE_READ,
      CONTACTS_OTHER_READ,
      CONTACTS_READ,
      CONTAINER_READ,
      GCS_READ,
      DOCS_READ,
      DRIVE_READ,
      FORMS_RESP_READ,
      GMAIL_READ,
      KEEP_READ,
      MEET_SPACE_READ,
      MONITORING_READ,
      RUN_READ,
      SHEETS_READ,
      TASKS_READ,
      WEBMASTERS_READ,
      'https://www.googleapis.com/auth/admanager.readonly',
    ],
    containsRestrictedScopes: true,
  },
};

/**
 * Scope presets suitable for the local loopback OAuth login flow. The
 * Gemini/Maps/public-API tools use API keys instead of OAuth and are
 * therefore not part of any preset.
 */
/**
 * READ_ONLY strips write scopes from the scopes requested at Google consent.
 * A write scope is replaced by the read scopes it implies (via
 * SCOPE_IMPLICATIONS), so `documents` becomes `documents.readonly`,
 * `cloud-platform` becomes `cloud-platform.read-only`, etc. M-09: the security
 * architecture doc promised this but no code implemented it.
 */
export function toReadOnlyScopes(scopes: readonly string[]): string[] {
  const out = new Set<string>();
  for (const scope of scopes) {
    if (!isWriteScope(scope)) {
      out.add(scope);
      continue;
    }
    for (const implied of SCOPE_IMPLICATIONS[scope] ?? []) {
      if (!isWriteScope(implied)) out.add(implied);
    }
  }
  return [...out];
}

