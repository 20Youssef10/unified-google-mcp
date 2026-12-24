import { google } from 'googleapis';
import type { GoogleAuthClient } from './types.js';
import { getRequestAccount } from '../server/request-context.js';

const MAX_CACHED_CLIENTS = 512;
/**
 * Phase 3 backlog: cache `googleapis` client instances per
 * (api, version, account, access token). Account comes from the request's
 * AsyncLocalStorage scope so multi-user deployments never share a client;
 * the access token is part of the key so a token refresh/rotation invalidates
 * the entry automatically. Bounded LRU keeps memory predictable.
 *
 * Explicit per-API factories preserve googleapis's static return types and
 * version literal unions (dynamic `google[api]` indexing loses overloads).
 */
const clientCache = new Map<string, unknown>();

interface TokenBearingAuth {
  credentials?: { access_token?: string; expiry_date?: number };
}

const factories = {
  admin: (version: 'directory_v1' | 'reports_v1', auth: GoogleAuthClient) => google.admin({ version, auth }),
  aiplatform: (version: 'v1', auth: GoogleAuthClient) => google.aiplatform({ version, auth }),
  alloydb: (version: 'v1', auth: GoogleAuthClient) => google.alloydb({ version, auth }),
  analyticsadmin: (version: 'v1beta', auth: GoogleAuthClient) => google.analyticsadmin({ version, auth }),
  analyticsdata: (version: 'v1beta', auth: GoogleAuthClient) => google.analyticsdata({ version, auth }),
  artifactregistry: (version: 'v1', auth: GoogleAuthClient) => google.artifactregistry({ version, auth }),
  bigquery: (version: 'v2', auth: GoogleAuthClient) => google.bigquery({ version, auth }),
  bigtableadmin: (version: 'v2', auth: GoogleAuthClient) => google.bigtableadmin({ version, auth }),
  calendar: (version: 'v3', auth: GoogleAuthClient) => google.calendar({ version, auth }),
  chat: (version: 'v1', auth: GoogleAuthClient) => google.chat({ version, auth }),
  classroom: (version: 'v1', auth: GoogleAuthClient) => google.classroom({ version, auth }),
  cloudbilling: (version: 'v1', auth: GoogleAuthClient) => google.cloudbilling({ version, auth }),
  cloudbuild: (version: 'v1', auth: GoogleAuthClient) => google.cloudbuild({ version, auth }),
  clouderrorreporting: (version: 'v1beta1', auth: GoogleAuthClient) => google.clouderrorreporting({ version, auth }),
  cloudfunctions: (version: 'v2', auth: GoogleAuthClient) => google.cloudfunctions({ version, auth }),
  cloudidentity: (version: 'v1', auth: GoogleAuthClient) => google.cloudidentity({ version, auth }),
  cloudkms: (version: 'v1', auth: GoogleAuthClient) => google.cloudkms({ version, auth }),
  cloudprofiler: (version: 'v2', auth: GoogleAuthClient) => google.cloudprofiler({ version, auth }),
  cloudresourcemanager: (version: 'v3', auth: GoogleAuthClient) => google.cloudresourcemanager({ version, auth }),
  cloudscheduler: (version: 'v1', auth: GoogleAuthClient) => google.cloudscheduler({ version, auth }),
  cloudtasks: (version: 'v2', auth: GoogleAuthClient) => google.cloudtasks({ version, auth }),
  cloudtrace: (version: 'v1' | 'v2', auth: GoogleAuthClient) => google.cloudtrace({ version, auth }),
  composer: (version: 'v1', auth: GoogleAuthClient) => google.composer({ version, auth }),
  compute: (version: 'v1', auth: GoogleAuthClient) => google.compute({ version, auth }),
  container: (version: 'v1', auth: GoogleAuthClient) => google.container({ version, auth }),
  dataflow: (version: 'v1b3', auth: GoogleAuthClient) => google.dataflow({ version, auth }),
  dataproc: (version: 'v1', auth: GoogleAuthClient) => google.dataproc({ version, auth }),
  dns: (version: 'v1' | 'v2', auth: GoogleAuthClient) => google.dns({ version, auth }),
  docs: (version: 'v1', auth: GoogleAuthClient) => google.docs({ version, auth }),
  documentai: (version: 'v1', auth: GoogleAuthClient) => google.documentai({ version, auth }),
  drive: (version: 'v3', auth: GoogleAuthClient) => google.drive({ version, auth }),
  fcm: (version: 'v1', auth: GoogleAuthClient) => google.fcm({ version, auth }),
  firebase: (version: 'v1beta1', auth: GoogleAuthClient) => google.firebase({ version, auth }),
  firebaseappdistribution: (version: 'v1', auth: GoogleAuthClient) => google.firebaseappdistribution({ version, auth }),
  firebasedatabase: (version: 'v1beta', auth: GoogleAuthClient) => google.firebasedatabase({ version, auth }),
  firebasehosting: (version: 'v1beta1', auth: GoogleAuthClient) => google.firebasehosting({ version, auth }),
  firebaserules: (version: 'v1', auth: GoogleAuthClient) => google.firebaserules({ version, auth }),
  firestore: (version: 'v1', auth: GoogleAuthClient) => google.firestore({ version, auth }),
  forms: (version: 'v1', auth: GoogleAuthClient) => google.forms({ version, auth }),
  gmail: (version: 'v1', auth: GoogleAuthClient) => google.gmail({ version, auth }),
  iam: (version: 'v1', auth: GoogleAuthClient) => google.iam({ version, auth }),
  identitytoolkit: (version: 'v2', auth: GoogleAuthClient) => google.identitytoolkit({ version, auth }),
  keep: (version: 'v1', auth: GoogleAuthClient) => google.keep({ version, auth }),
  language: (version: 'v1', auth: GoogleAuthClient) => google.language({ version, auth }),
  logging: (version: 'v2', auth: GoogleAuthClient) => google.logging({ version, auth }),
  meet: (version: 'v2', auth: GoogleAuthClient) => google.meet({ version, auth }),
  monitoring: (version: 'v3', auth: GoogleAuthClient) => google.monitoring({ version, auth }),
  people: (version: 'v1', auth: GoogleAuthClient) => google.people({ version, auth }),
  pubsub: (version: 'v1', auth: GoogleAuthClient) => google.pubsub({ version, auth }),
  redis: (version: 'v1', auth: GoogleAuthClient) => google.redis({ version, auth }),
  run: (version: 'v2', auth: GoogleAuthClient) => google.run({ version, auth }),
  script: (version: 'v1', auth: GoogleAuthClient) => google.script({ version, auth }),
  searchconsole: (version: 'v1', auth: GoogleAuthClient) => google.searchconsole({ version, auth }),
  secretmanager: (version: 'v1', auth: GoogleAuthClient) => google.secretmanager({ version, auth }),
  serviceusage: (version: 'v1', auth: GoogleAuthClient) => google.serviceusage({ version, auth }),
  sheets: (version: 'v4', auth: GoogleAuthClient) => google.sheets({ version, auth }),
  slides: (version: 'v1', auth: GoogleAuthClient) => google.slides({ version, auth }),
  spanner: (version: 'v1', auth: GoogleAuthClient) => google.spanner({ version, auth }),
  speech: (version: 'v1', auth: GoogleAuthClient) => google.speech({ version, auth }),
  sqladmin: (version: 'v1beta4', auth: GoogleAuthClient) => google.sqladmin({ version, auth }),
  storage: (version: 'v1', auth: GoogleAuthClient) => google.storage({ version, auth }),
  tasks: (version: 'v1', auth: GoogleAuthClient) => google.tasks({ version, auth }),
  texttospeech: (version: 'v1', auth: GoogleAuthClient) => google.texttospeech({ version, auth }),
  translate: (version: 'v3', auth: GoogleAuthClient) => google.translate({ version, auth }),
  vault: (version: 'v1', auth: GoogleAuthClient) => google.vault({ version, auth }),
  vision: (version: 'v1', auth: GoogleAuthClient) => google.vision({ version, auth }),
  youtube: (version: 'v3', auth: GoogleAuthClient) => google.youtube({ version, auth }),
} as const;

type ApiName = keyof typeof factories;
type VersionFor<K extends ApiName> = Parameters<(typeof factories)[K]>[0];
type ClientFor<K extends ApiName> = ReturnType<(typeof factories)[K]>;

export function cachedGoogleClient<K extends ApiName>(
  api: K,
  version: VersionFor<K>,
  auth: GoogleAuthClient,
): ClientFor<K> {
  const accountId = getRequestAccount() ?? 'default';
  const token = (auth as TokenBearingAuth).credentials?.access_token ?? 'adc';
  const key = `${String(api)}:${version}:${accountId}:${token}`;
  const existing = clientCache.get(key);
  if (existing !== undefined) {
    clientCache.delete(key);
    clientCache.set(key, existing);
    return existing as ClientFor<K>;
  }
  const factory = factories[api] as (version: VersionFor<K>, auth: GoogleAuthClient) => ClientFor<K>;
  const client = factory(version, auth);
  if (clientCache.size >= MAX_CACHED_CLIENTS) {
    const oldest = clientCache.keys().next().value;
    if (oldest !== undefined) clientCache.delete(oldest);
  }
  clientCache.set(key, client);
  return client as ClientFor<K>;
}

/** Clear the client cache (tests / shutdown). */
export function clearGoogleClientCache(): void {
  clientCache.clear();
}
