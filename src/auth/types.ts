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
const CLOUD_RESOURCE_MANAGER_RO = 'https://www.googleapis.com/auth/cloudresourcemanager.read-only';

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
    CLOUD_RESOURCE_MANAGER_RO,
  ],
  [CLOUD_PLATFORM_READ]: [
    BQ_READ,
    GCS_READ,
    LOGGING_READ,
    MONITORING_READ,
    PUBSUB_READ,
    CLOUD_RESOURCE_MANAGER_RO,
  ],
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
};

/**
 * True when a granted scope set satisfies the required scope — either the
 * exact scope is held, or one of the held scopes implies it.
 */
export function scopeSatisfiedBy(required: string, granted: ReadonlySet<string>): boolean {
  if (granted.has(required)) return true;
  for (const scope of granted) {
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
      DOCS_READ,
      SHEETS_READ,
      SLIDES_READ,
      CAL_READ,
      TASKS_READ,
      CHAT_SPACES_READ,
      CHAT_MESSAGES_READ,
      CONTACTS_READ,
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
      GMAIL_COMPOSE,
      GMAIL_MODIFY,
      DRIVE_FILE,
      DOCS_WRITE,
      SHEETS_WRITE,
      SLIDES_WRITE,
      CAL_EVENTS,
      TASKS_WRITE,
      CHAT_MESSAGES_CREATE,
      CONTACTS_READ,
      KEEP_READ,
      KEEP_WRITE,
      MEET_SPACE_READ,
      SCRIPT_READ,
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
      'All read-only scopes this server supports across Workspace, Cloud, Firebase and YouTube — incl. cloud-platform.read-only so the Cloud modules (Run, Compute, GKE, Functions, Spanner, Bigtable, KMS, Vertex AI, Firestore) pass their scope checks (includes restricted scopes).',
    scopes: [
      GMAIL_READ,
      DRIVE_READ,
      DOCS_READ,
      SHEETS_READ,
      SLIDES_READ,
      CAL_READ,
      TASKS_READ,
      CHAT_SPACES_READ,
      CHAT_MESSAGES_READ,
      CONTACTS_READ,
      FORMS_READ,
      FORMS_RESP_READ,
      KEEP_READ,
      MEET_SPACE_READ,
      SCRIPT_READ,
      CLOUD_IDENTITY_GROUPS_READ,
      CLASSROOM_COURSES_READ,
      CLASSROOM_COURSEWORK_READ,
      CLASSROOM_ANNOUNCEMENTS_READ,
      YOUTUBE_READ,
      BQ_READ,
      GCS_READ,
      LOGGING_READ,
      MONITORING_READ,
      PUBSUB_READ,
      CLOUD_PLATFORM_READ,
      FIREBASE_READ,
      FIREBASE_DATABASE_READ,
    ],
    containsRestrictedScopes: true,
  },
};

/**
 * Scope presets suitable for the local loopback OAuth login flow. The
 * Gemini/Maps/public-API tools use API keys instead of OAuth and are
 * therefore not part of any preset.
 */
export const LOGIN_PRESET_IDS = Object.keys(SCOPE_PRESETS);
