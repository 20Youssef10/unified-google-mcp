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

export const SCOPE_PRESETS: Record<string, ScopePreset> = {
  'drive-file': {
    id: 'drive-file',
    description: 'Non-sensitive per-file Google Drive access.',
    scopes: ['https://www.googleapis.com/auth/drive.file'],
    containsRestrictedScopes: false,
  },
  'calendar-read': {
    id: 'calendar-read',
    description: 'Read-only Google Calendar access.',
    scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    containsRestrictedScopes: false,
  },
  'workspace-read': {
    id: 'workspace-read',
    description: 'Read-only Gmail, Drive, Docs, Sheets, and Calendar access (includes restricted scopes).',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/documents.readonly',
      'https://www.googleapis.com/auth/spreadsheets.readonly',
      'https://www.googleapis.com/auth/calendar.readonly',
    ],
    containsRestrictedScopes: true,
  },
  'workspace-rw': {
    id: 'workspace-rw',
    description: 'Read/write Gmail, Drive, Docs, Sheets, and Calendar access (includes restricted scopes).',
    scopes: [
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/documents',
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/calendar.events',
    ],
    containsRestrictedScopes: true,
  },
  'youtube-read': {
    id: 'youtube-read',
    description: 'Read-only YouTube Data API v3 access.',
    scopes: ['https://www.googleapis.com/auth/youtube.readonly'],
    containsRestrictedScopes: false,
  },
};
