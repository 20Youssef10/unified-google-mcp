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
    description: 'Read-only Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks, Chat, People and Forms access (includes restricted scopes).',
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
    ],
    containsRestrictedScopes: true,
  },
  'workspace-rw': {
    id: 'workspace-rw',
    description: 'Read/write Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks, Chat and People access (includes restricted scopes).',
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
    description: 'Broad read-only Google Cloud platform access (Cloud Run, Compute, IAM, Secret Manager, Firestore).',
    scopes: [CLOUD_PLATFORM_READ],
    containsRestrictedScopes: false,
  },
  'everything-ro': {
    id: 'everything-ro',
    description: 'All read-only scopes this server supports across Workspace, Cloud and YouTube (includes restricted scopes).',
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
      YOUTUBE_READ,
      BQ_READ,
      GCS_READ,
      LOGGING_READ,
      MONITORING_READ,
      PUBSUB_READ,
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
