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
  admin_directory_v1: (version: 'directory_v1', auth: GoogleAuthClient | string) => google.admin({ version, auth }),
  admin_reports_v1: (version: 'reports_v1', auth: GoogleAuthClient | string) => google.admin({ version, auth }),
  aiplatform: (version: 'v1', auth: GoogleAuthClient | string) => google.aiplatform({ version, auth }),
  alloydb: (version: 'v1', auth: GoogleAuthClient | string) => google.alloydb({ version, auth }),
  analyticsadmin: (version: 'v1beta', auth: GoogleAuthClient | string) => google.analyticsadmin({ version, auth }),
  analyticsdata: (version: 'v1beta', auth: GoogleAuthClient | string) => google.analyticsdata({ version, auth }),
  artifactregistry: (version: 'v1', auth: GoogleAuthClient | string) => google.artifactregistry({ version, auth }),
  bigquery: (version: 'v2', auth: GoogleAuthClient | string) => google.bigquery({ version, auth }),
  bigtableadmin: (version: 'v2', auth: GoogleAuthClient | string) => google.bigtableadmin({ version, auth }),
  calendar: (version: 'v3', auth: GoogleAuthClient | string) => google.calendar({ version, auth }),
  chat: (version: 'v1', auth: GoogleAuthClient | string) => google.chat({ version, auth }),
  classroom: (version: 'v1', auth: GoogleAuthClient | string) => google.classroom({ version, auth }),
  cloudbilling: (version: 'v1', auth: GoogleAuthClient | string) => google.cloudbilling({ version, auth }),
  cloudbuild: (version: 'v1', auth: GoogleAuthClient | string) => google.cloudbuild({ version, auth }),
  clouderrorreporting: (version: 'v1beta1', auth: GoogleAuthClient | string) => google.clouderrorreporting({ version, auth }),
  cloudfunctions: (version: 'v2', auth: GoogleAuthClient | string) => google.cloudfunctions({ version, auth }),
  cloudidentity: (version: 'v1', auth: GoogleAuthClient | string) => google.cloudidentity({ version, auth }),
  cloudkms: (version: 'v1', auth: GoogleAuthClient | string) => google.cloudkms({ version, auth }),
  cloudprofiler: (version: 'v2', auth: GoogleAuthClient | string) => google.cloudprofiler({ version, auth }),
  cloudresourcemanager: (version: 'v3', auth: GoogleAuthClient | string) => google.cloudresourcemanager({ version, auth }),
  cloudscheduler: (version: 'v1', auth: GoogleAuthClient | string) => google.cloudscheduler({ version, auth }),
  cloudtasks: (version: 'v2', auth: GoogleAuthClient | string) => google.cloudtasks({ version, auth }),
  cloudtrace_v1: (version: 'v1', auth: GoogleAuthClient | string) => google.cloudtrace({ version, auth }),
  cloudtrace_v2: (version: 'v2', auth: GoogleAuthClient | string) => google.cloudtrace({ version, auth }),
  composer: (version: 'v1', auth: GoogleAuthClient | string) => google.composer({ version, auth }),
  compute: (version: 'v1', auth: GoogleAuthClient | string) => google.compute({ version, auth }),
  container: (version: 'v1', auth: GoogleAuthClient | string) => google.container({ version, auth }),
  dataflow: (version: 'v1b3', auth: GoogleAuthClient | string) => google.dataflow({ version, auth }),
  dataproc: (version: 'v1', auth: GoogleAuthClient | string) => google.dataproc({ version, auth }),
  dns_v1: (version: 'v1', auth: GoogleAuthClient | string) => google.dns({ version, auth }),
  dns_v2: (version: 'v2', auth: GoogleAuthClient | string) => google.dns({ version, auth }),
  docs: (version: 'v1', auth: GoogleAuthClient | string) => google.docs({ version, auth }),
  documentai: (version: 'v1', auth: GoogleAuthClient | string) => google.documentai({ version, auth }),
  drive: (version: 'v3', auth: GoogleAuthClient | string) => google.drive({ version, auth }),
  fcm: (version: 'v1', auth: GoogleAuthClient | string) => google.fcm({ version, auth }),
  firebase: (version: 'v1beta1', auth: GoogleAuthClient | string) => google.firebase({ version, auth }),
  firebaseappdistribution: (version: 'v1', auth: GoogleAuthClient | string) => google.firebaseappdistribution({ version, auth }),
  firebasedatabase: (version: 'v1beta', auth: GoogleAuthClient | string) => google.firebasedatabase({ version, auth }),
  firebasehosting: (version: 'v1beta1', auth: GoogleAuthClient | string) => google.firebasehosting({ version, auth }),
  firebaserules: (version: 'v1', auth: GoogleAuthClient | string) => google.firebaserules({ version, auth }),
  firestore: (version: 'v1', auth: GoogleAuthClient | string) => google.firestore({ version, auth }),
  forms: (version: 'v1', auth: GoogleAuthClient | string) => google.forms({ version, auth }),
  gmail: (version: 'v1', auth: GoogleAuthClient | string) => google.gmail({ version, auth }),
  iam: (version: 'v1', auth: GoogleAuthClient | string) => google.iam({ version, auth }),
  identitytoolkit: (version: 'v2', auth: GoogleAuthClient | string) => google.identitytoolkit({ version, auth }),
  keep: (version: 'v1', auth: GoogleAuthClient | string) => google.keep({ version, auth }),
  language: (version: 'v1', auth: GoogleAuthClient | string) => google.language({ version, auth }),
  logging: (version: 'v2', auth: GoogleAuthClient | string) => google.logging({ version, auth }),
  meet: (version: 'v2', auth: GoogleAuthClient | string) => google.meet({ version, auth }),
  monitoring: (version: 'v3', auth: GoogleAuthClient | string) => google.monitoring({ version, auth }),
  people: (version: 'v1', auth: GoogleAuthClient | string) => google.people({ version, auth }),
  pubsub: (version: 'v1', auth: GoogleAuthClient | string) => google.pubsub({ version, auth }),
  redis: (version: 'v1', auth: GoogleAuthClient | string) => google.redis({ version, auth }),
  run: (version: 'v2', auth: GoogleAuthClient | string) => google.run({ version, auth }),
  script: (version: 'v1', auth: GoogleAuthClient | string) => google.script({ version, auth }),
  searchconsole: (version: 'v1', auth: GoogleAuthClient | string) => google.searchconsole({ version, auth }),
  secretmanager: (version: 'v1', auth: GoogleAuthClient | string) => google.secretmanager({ version, auth }),
  serviceusage: (version: 'v1', auth: GoogleAuthClient | string) => google.serviceusage({ version, auth }),
  sheets: (version: 'v4', auth: GoogleAuthClient | string) => google.sheets({ version, auth }),
  slides: (version: 'v1', auth: GoogleAuthClient | string) => google.slides({ version, auth }),
  spanner: (version: 'v1', auth: GoogleAuthClient | string) => google.spanner({ version, auth }),
  speech: (version: 'v1', auth: GoogleAuthClient | string) => google.speech({ version, auth }),
  sqladmin: (version: 'v1beta4', auth: GoogleAuthClient | string) => google.sqladmin({ version, auth }),
  storage: (version: 'v1', auth: GoogleAuthClient | string) => google.storage({ version, auth }),
  tasks: (version: 'v1', auth: GoogleAuthClient | string) => google.tasks({ version, auth }),
  texttospeech: (version: 'v1', auth: GoogleAuthClient | string) => google.texttospeech({ version, auth }),
  translate: (version: 'v3', auth: GoogleAuthClient | string) => google.translate({ version, auth }),
  vault: (version: 'v1', auth: GoogleAuthClient | string) => google.vault({ version, auth }),
  vision: (version: 'v1', auth: GoogleAuthClient | string) => google.vision({ version, auth }),
  youtube: (version: 'v3', auth: GoogleAuthClient | string) => google.youtube({ version, auth }),
} as const;

type ApiName = keyof typeof factories;
type VersionFor<K extends ApiName> = Parameters<(typeof factories)[K]>[0];
type ClientFor<K extends ApiName> = ReturnType<(typeof factories)[K]>;

export function cachedGoogleClient<K extends ApiName>(
  api: K,
  version: VersionFor<K>,
  auth: GoogleAuthClient | string,
): ClientFor<K> {
  const accountId = getRequestAccount() ?? 'default';
  const token = typeof auth === 'string' ? auth : ((auth as TokenBearingAuth).credentials?.access_token ?? 'adc');
  const key = `${String(api)}:${version}:${accountId}:${token}`;
  const existing = clientCache.get(key);
  if (existing !== undefined) {
    clientCache.delete(key);
    clientCache.set(key, existing);
    return existing as ClientFor<K>;
  }
  const factory = factories[api] as (version: VersionFor<K>, auth: GoogleAuthClient | string) => ClientFor<K>;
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
