import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { McpPlatformError } from '../engine/errors.js';
import type { IntegrationModule } from '../integrations/types.js';

export const DISCOVERY_DIRECTORY_URL = 'https://discovery.googleapis.com/discovery/v1/apis';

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

export function createDiscoveryMetaModule(fetchFn: typeof fetch = fetch): IntegrationModule {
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
        description:
          'List publicly discoverable Google APIs from Discovery Service v1. Unapproved APIs remain hidden from tools/list and disabled for execution.',
        inputSchema: z.object({
          nameFilter: z.string().optional(),
          preferredOnly: z.boolean().default(true),
          limit: z.number().int().min(1).max(50).default(20),
        }),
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
          const res = await fetchFn(url, { signal: ctx.abortSignal });
          if (!res.ok) {
            throw new McpPlatformError('UPSTREAM_ERROR', `Discovery API returned HTTP ${res.status}`, {
              retryable: res.status >= 500 || res.status === 429,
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
              approvedForExecution: false,
            })),
          };
        },
      },
    ],
  };
}
