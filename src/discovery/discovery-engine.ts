import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { McpPlatformError } from '../engine/errors.js';
import type { IntegrationModule } from '../integrations/types.js';

export const DISCOVERY_DIRECTORY_URL = 'https://discovery.googleapis.com/discovery/v1/apis';
export const DISCOVERY_DOC_URL = 'https://{api}.googleapis.com/$discovery/rest?version={version}';

export const ApprovedDiscoveryEntrySchema = z.object({
  toolName: z.string().regex(/^google_[a-z0-9_]+$/),
  apiName: z.string().min(1),
  version: z.string().min(1),
  methodId: z.string().min(1),
  httpMethod: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  rootUrl: z.string().url().refine((u) => { const p = new URL(u); return p.protocol === 'https:' && p.hostname.endsWith('.googleapis.com'); }, 'Must use https://*.googleapis.com'),
  pathTemplate: z.string().min(1).refine((p) => !p.includes('..') && !p.startsWith('http'), 'Invalid path template'),
  requiredScopes: z.array(z.string()).default([]),
  riskLevel: z.enum(['read', 'write', 'destructive', 'external_send']),
});

export const ApprovedManifestSchema = z.object({
  version: z.literal(1),
  entries: z.array(ApprovedDiscoveryEntrySchema).default([]),
});

export type ApprovedDiscoveryEntry = z.infer<typeof ApprovedDiscoveryEntrySchema>;
export type ApprovedManifest = z.infer<typeof ApprovedManifestSchema>;

export async function loadApprovedManifest(manifestPath: string): Promise<ApprovedManifest> {
  try {
    const raw = await readFile(manifestPath, 'utf8');
    return ApprovedManifestSchema.parse(JSON.parse(raw));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { version: 1, entries: [] };
    }
    throw error;
  }
}

export function buildSafeDiscoveryUrl(
  entry: ApprovedDiscoveryEntry,
  pathParams: Record<string, string>,
): string {
  let resolvedPath = entry.pathTemplate;
  for (const [key, value] of Object.entries(pathParams)) {
    if (value.includes('..') || value.includes('/') || value.includes('\\')) {
      throw new McpPlatformError('INVALID_ARGUMENT', `Unsafe path parameter value for "${key}".`);
    }
    resolvedPath = resolvedPath.replaceAll(`{${key}}`, () => encodeURIComponent(value));
  }
  if (/\{[^}]+\}/.test(resolvedPath)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'Missing required path parameter(s) for Discovery endpoint.');
  }
  const base = new URL(entry.rootUrl);
  const full = new URL(resolvedPath.replace(/^\//, ''), base);
  if (full.origin !== base.origin) {
    throw new McpPlatformError('POLICY_DENIED', 'Discovery URL origin mismatch detected (SSRF blocked).');
  }
  return full.toString();
}

export interface DiscoveryMetaOptions {
  fetchFn?: typeof fetch;
  /** Approved manifest path — consulted to compute approvedForExecution per API. */
  manifestPath?: string;
  /** On-disk cache directory for Discovery documents (DISCOVERY_CACHE_DIR). */
  cacheDir?: string;
  /** Cache TTL in milliseconds for cached discovery documents. */
  cacheTtlMs?: number;
}

interface DiscoveryDocument {
  id?: string;
  name?: string;
  version?: string;
  title?: string;
  description?: string;
  rootUrl?: string;
  auth?: { oauth2?: { scopes?: Record<string, string> } };
  resources?: Record<string, { methods?: Record<string, { id?: string; httpMethod?: string; path?: string; description?: string; scopes?: string[] }> }>;
  methods?: Record<string, { id?: string; httpMethod?: string; path?: string; description?: string }>;
}

async function readCachedDocument(
  cacheDir: string | undefined,
  apiName: string,
  version: string,
  ttlMs: number,
): Promise<DiscoveryDocument | undefined> {
  if (!cacheDir) return undefined;
  const file = `${cacheDir.replace(/\/+$/, '')}/${apiName.replace(/[^a-z0-9._-]/gi, '_')}-${version}.json`;
  try {
    const info = await stat(file);
    if (Date.now() - info.mtimeMs > ttlMs) return undefined;
    const raw = await readFile(file, 'utf8');
    return JSON.parse(raw) as DiscoveryDocument;
  } catch {
    return undefined;
  }
}

async function writeCachedDocument(cacheDir: string | undefined, apiName: string, version: string, doc: DiscoveryDocument): Promise<void> {
  if (!cacheDir) return;
  try {
    await mkdir(cacheDir, { recursive: true });
    const file = `${cacheDir.replace(/\/+$/, '')}/${apiName.replace(/[^a-z0-9._-]/gi, '_')}-${version}.json`;
    await writeFile(file, JSON.stringify(doc), { mode: 0o600 });
  } catch {
    // cache write failures are non-fatal
  }
}

export function createDiscoveryMetaModule(options: DiscoveryMetaOptions = {}): IntegrationModule {
  const fetchFn = options.fetchFn ?? fetch;
  const manifestPath = options.manifestPath;
  const cacheDir = options.cacheDir;
  const cacheTtlMs = options.cacheTtlMs ?? 24 * 3600_000;

  const approvedApiKeys = async (): Promise<Set<string>> => {
    if (!manifestPath) return new Set();
    try {
      const manifest = await loadApprovedManifest(manifestPath);
      return new Set(manifest.entries.map((e) => `${e.apiName}:${e.version}`));
    } catch {
      return new Set();
    }
  };

  return {
    id: 'discovery',
    category: 'meta',
    displayName: 'Google API Discovery (Read-Only)',
    mode: 'direct_rest',
    requiredScopes: [],
    tools: [
      {
        name: 'google_meta_discover_apis',
        service: 'meta',
        title: 'Discover Google APIs',
        description: 'List publicly discoverable Google APIs from Discovery Service v1. approvedForExecution reflects the current config/discovery-approved.json manifest.',
        inputSchema: z.object({
          nameFilter: z.string().optional(),
          preferredOnly: z.boolean().default(true),
          limit: z.number().int().min(1).max(50).default(20),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input) {
          const url = new URL(DISCOVERY_DIRECTORY_URL);
          if (input.preferredOnly) {
            url.searchParams.set('preferred', 'true');
          }
          if (input.nameFilter) {
            url.searchParams.set('name', input.nameFilter);
          }
          const res = await fetchFn(url);
          if (!res.ok) {
            throw new McpPlatformError('UPSTREAM_ERROR', `Discovery API returned HTTP ${res.status}`, {
              retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
            });
          }
          const body = (await res.json()) as {
            items?: Array<{
              id: string;
              name: string;
              version: string;
              title: string;
              description?: string;
              preferred?: boolean;
              labels?: string[];
            }>;
          };
          const approved = await approvedApiKeys();
          const filtered = (body.items ?? [])
            .filter((item) => !(item.labels ?? []).includes('deprecated'))
            .slice(0, input.limit);
          return {
            count: filtered.length,
            apis: filtered.map((item) => ({
              id: item.id,
              name: item.name,
              version: item.version,
              title: item.title,
              preferred: Boolean(item.preferred),
              approvedForExecution: approved.has(`${item.name}:${item.version}`),
            })),
          };
        },
      },
      {
        name: 'google_meta_inspect_api',
        service: 'meta',
        title: 'Inspect a Google API',
        description:
          'Fetch (and cache) the Discovery REST document of any Google API: resources, methods, HTTP verbs, paths, scopes and OAuth scope descriptions. Read-only discovery — no execution.',
        inputSchema: z.object({
          apiName: z.string().min(1).max(100).describe('API name, e.g. gmail, calendar, bigquery, translate.'),
          version: z.string().min(1).max(30).describe('API version, e.g. v1, v2, v1beta.'),
          maxMethods: z.number().int().min(1).max(500).default(80),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input) {
          const cached = await readCachedDocument(cacheDir, input.apiName, input.version, cacheTtlMs);
          const doc = cached ?? (await (async () => {
            const url = DISCOVERY_DOC_URL.replace('{api}', input.apiName).replace('{version}', input.version);
            const res = await fetchFn(url);
            if (!res.ok) {
              throw new McpPlatformError('UPSTREAM_ERROR', `Discovery document HTTP ${res.status} for ${input.apiName}/${input.version}`, {
                retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
              });
            }
            const parsed = (await res.json()) as DiscoveryDocument;
            await writeCachedDocument(cacheDir, input.apiName, input.version, parsed);
            return parsed;
          })());

          const methods: Array<{ resource?: string; id?: string; httpMethod?: string; path?: string; scopes?: string[] }> = [];
          for (const [resourceName, resource] of Object.entries(doc.resources ?? {})) {
            for (const [methodName, method] of Object.entries(resource.methods ?? {})) {
              if (methods.length >= input.maxMethods) break;
              methods.push({
                resource: resourceName,
                id: method.id ?? `${resourceName}.${methodName}`,
                httpMethod: method.httpMethod,
                path: method.path,
                scopes: method.scopes ?? [],
              });
            }
          }
          for (const [methodName, method] of Object.entries(doc.methods ?? {})) {
            if (methods.length >= input.maxMethods) break;
            methods.push({ id: method.id ?? methodName, httpMethod: method.httpMethod, path: method.path });
          }
          return {
            api: { id: doc.id, name: doc.name, version: doc.version, title: doc.title, description: doc.description?.slice(0, 500) },
            rootUrl: doc.rootUrl,
            oauthScopes: Object.entries(doc.auth?.oauth2?.scopes ?? {}).map(([scope, description]) => ({ scope, description })),
            methodCount: methods.length,
            methods,
            cached: Boolean(cached),
          };
        },
      },
    ],
  };
}
