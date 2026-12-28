import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { resolve as pathResolve, sep as pathSep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpPlatformError } from '../engine/errors.js';
import { MAX_UPSTREAM_BODY_BYTES, readJsonCapped } from '../integrations/rest-helpers.js';
import type { IntegrationModule } from '../integrations/types.js';

export const DISCOVERY_DIRECTORY_URL = 'https://discovery.googleapis.com/discovery/v1/apis';

/** Discovery API names are strict slugs (e.g. gmail, customsearch, gamesConfiguration, prod_tt_sasportal). */
export const DISCOVERY_API_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;
/** Discovery versions (v1, v2, v1beta, v2.0-beta). */
export const DISCOVERY_VERSION_PATTERN = /^[a-z0-9._-]+$/;

/**
 * Build (and validate) the Discovery document URL for one API/version.
 * apiName and version must pass strict character allowlists and are
 * percent-encoded — a crafted name (host redirects, path traversal, #
 * fragments) can never steer the request away from *.googleapis.com.
 */
export function buildDiscoveryDocUrl(apiName: string, version: string): string {
  if (!DISCOVERY_API_NAME_PATTERN.test(apiName)) {
    throw new McpPlatformError('INVALID_ARGUMENT', `apiName "${apiName}" must match /^[a-zA-Z0-9_-]+$/ (e.g. gmail, bigquery).`);
  }
  if (!DISCOVERY_VERSION_PATTERN.test(version)) {
    throw new McpPlatformError('INVALID_ARGUMENT', `version "${version}" must match /^[a-z0-9._-]+$/ (e.g. v1, v1beta).`);
  }
  const url = new URL(`https://${apiName}.googleapis.com/$discovery/rest`);
  url.searchParams.set('version', version);
  if (url.hostname !== `${apiName}.googleapis.com` || url.protocol !== 'https:') {
    throw new McpPlatformError('INVALID_ARGUMENT', 'Constructed Discovery URL failed the *.googleapis.com origin assertion.');
  }
  return url.toString();
}

/** Contained cache path for one Discovery document (never traverses outside cacheDir). */
function cachedDocumentPath(cacheDir: string, apiName: string, version: string): string {
  const safeApi = apiName.replace(/[^a-z0-9._-]/gi, '_');
  const safeVersion = version.replace(/[^a-z0-9._-]/gi, '_');
  const root = pathResolve(cacheDir);
  const file = pathResolve(root, `${safeApi}-${safeVersion}.json`);
  if (file !== root && !file.startsWith(root + pathSep)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'Discovery cache path escaped the cache directory.');
  }
  return file;
}

/**
 * Read-only methods that Google exposes over POST/PUT (S-12). A `riskLevel:
 * 'read'` entry is only allowed for these explicitly reviewed exceptions —
 * everything else must use GET, so a DELETE cannot be labelled read.
 */
export const READ_ONLY_NON_GET_METHODS: ReadonlySet<string> = new Set([
  'logging.entries.list',
  // Reviewed read-only POST "compute/query" methods (no state mutation):
  // these Google APIs expose their read surface exclusively over POST.
  'acceleratedmobilepageurl.ampUrls.batchGet',
  'areainsights.computeInsights',
  'chromeuxreport.records.queryHistoryRecord',
  'chromeuxreport.records.queryRecord',
  'merchantapi.accounts.reports.search',
  'playgrouping.apps.tokens.verify',
  'playintegrity.decodeIntegrityToken',
  'trafficdirector.discovery.client_status',
  'travelimpactmodel.flights.computeScope3DetailedFlightEmissions',
  'travelimpactmodel.flights.computeTypicalFlightEmissions',
]);

export const ApprovedDiscoveryEntrySchema = z
  .object({
    toolName: z.string().regex(/^google_[a-z0-9_]+$/),
    apiName: z.string().regex(DISCOVERY_API_NAME_PATTERN, 'apiName must be [a-zA-Z0-9_-] (the Discovery API slug)'),
    version: z.string().regex(DISCOVERY_VERSION_PATTERN, 'version must be [a-z0-9._-]'),
    methodId: z.string().min(1),
    httpMethod: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    rootUrl: z.string().url().refine((u) => { const p = new URL(u); return p.protocol === 'https:' && p.hostname.endsWith('.googleapis.com'); }, 'Must use https://*.googleapis.com'),
    pathTemplate: z.string().min(1).refine((p) => !p.includes('..') && !p.startsWith('http'), 'Invalid path template'),
    requiredScopes: z.array(z.string()).default([]),
    riskLevel: z.enum(['read', 'write', 'destructive', 'external_send']),
  })
  .superRefine((entry, ctx) => {
    if (
      entry.riskLevel === 'read' &&
      entry.httpMethod !== 'GET' &&
      !READ_ONLY_NON_GET_METHODS.has(entry.methodId)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['riskLevel'],
        message: `riskLevel "read" requires httpMethod GET unless methodId is a reviewed read-only exception (${[...READ_ONLY_NON_GET_METHODS].join(', ')}).`,
      });
    }
  });

export const ApprovedManifestSchema = z.object({
  version: z.literal(1),
  entries: z.array(ApprovedDiscoveryEntrySchema).default([]),
});

export type ApprovedDiscoveryEntry = z.infer<typeof ApprovedDiscoveryEntrySchema>;
export type ApprovedManifest = z.infer<typeof ApprovedManifestSchema>;

/**
 * Path to the manifest shipped inside the npm package (works for `npx unified-google-mcp`
 * or global installs where `./config/discovery-approved.json` does not exist in cwd).
 */
export function bundledManifestPath(): string {
  return fileURLToPath(new URL('../../config/discovery-approved.json', import.meta.url));
}

export async function loadApprovedManifest(manifestPath: string): Promise<ApprovedManifest> {
  let resolvedPath = manifestPath;
  if (manifestPath === './config/discovery-approved.json' && !existsSync(manifestPath)) {
    const bundled = bundledManifestPath();
    if (existsSync(bundled)) resolvedPath = bundled;
  }
  try {
    const raw = await readFile(resolvedPath, 'utf8');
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
    if (value.includes('..') || value.includes('?') || value.includes('#') || value.includes('\\') || value.startsWith('//')) {
      throw new McpPlatformError('INVALID_ARGUMENT', `Unsafe path parameter value for "${key}".`);
    }
    // Google Discovery uses `{+name}` / `{+parent}` for resource paths that
    // may contain slashes (e.g. "projects/p/locations/us/instances/i").
    // Encode each segment individually so a caller cannot inject traversal,
    // query strings, fragments, or switch origin.
    if (value.includes('/')) {
      const encoded = value
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      resolvedPath = resolvedPath.replaceAll(`{+${key}}`, () => encoded);
    } else {
      const encoded = encodeURIComponent(value);
      resolvedPath = resolvedPath.replaceAll(`{${key}}`, () => encoded);
      resolvedPath = resolvedPath.replaceAll(`{+${key}}`, () => encoded);
    }
  }
  if (/\{[^}]+\}/.test(resolvedPath)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'Missing required path parameter(s) for Discovery endpoint.');
  }
  const base = new URL(entry.rootUrl);
  // BUG-12: preserve path prefixes (e.g. https://host/api) when resolving
  // relative path templates by ensuring the base pathname ends with '/'.
  if (!base.pathname.endsWith('/')) base.pathname = `${base.pathname}/`;
  const full = new URL(resolvedPath.replace(/^\/+/, ''), base);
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
  let file: string;
  try {
    file = cachedDocumentPath(cacheDir, apiName, version);
  } catch {
    return undefined;
  }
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
    const file = cachedDocumentPath(cacheDir, apiName, version);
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

  const discoverApisSchema = z.object({
    nameFilter: z.string().optional(),
    preferredOnly: z.boolean().default(true),
    limit: z.number().int().min(1).max(50).default(20),
  });
  const inspectApiSchema = z.object({
    apiName: z.string().regex(DISCOVERY_API_NAME_PATTERN).max(100).describe('API name, e.g. gmail, calendar, bigquery, translate.'),
    version: z.string().regex(DISCOVERY_VERSION_PATTERN).max(30).describe('API version, e.g. v1, v2, v1beta.'),
    maxMethods: z.number().int().min(1).max(500).default(80),
  });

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
        inputSchema: discoverApisSchema,
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          const url = new URL(DISCOVERY_DIRECTORY_URL);
          if (input.preferredOnly) {
            url.searchParams.set('preferred', 'true');
          }
          if (input.nameFilter) {
            url.searchParams.set('name', input.nameFilter);
          }
          // T-011: propagate the engine-supplied abort signal (timeout /
          // caller cancellation) so a cancelled request stops the socket
          // instead of idling until Node's default timeout.
          const res = await fetchFn(url, {
            redirect: 'error', signal: ctx.abortSignal });
          if (!res.ok) {
            throw new McpPlatformError('UPSTREAM_ERROR', `Discovery API returned HTTP ${res.status}`, {
              retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
            });
          }
          const body = await readJsonCapped<{
            items?: Array<{
              id: string;
              name: string;
              version: string;
              title: string;
              description?: string;
              preferred?: boolean;
              labels?: string[];
            }>;
          }>(res, MAX_UPSTREAM_BODY_BYTES, 'Discovery directory response');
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
        inputSchema: inspectApiSchema,
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'extended',
        async handler(input, ctx) {
          const cached = await readCachedDocument(cacheDir, input.apiName, input.version, cacheTtlMs);
          const doc = cached ?? (await (async () => {
            const url = buildDiscoveryDocUrl(input.apiName, input.version); // validates before fetch
            // T-011: forward the abort signal on the document fetch too.
            const res = await fetchFn(url, {
              redirect: 'error', signal: ctx.abortSignal });
            if (!res.ok) {
              throw new McpPlatformError('UPSTREAM_ERROR', `Discovery document HTTP ${res.status} for ${input.apiName}/${input.version}`, {
                retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
              });
            }
            const parsed = await readJsonCapped<DiscoveryDocument>(res, MAX_UPSTREAM_BODY_BYTES, 'Discovery document response');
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
