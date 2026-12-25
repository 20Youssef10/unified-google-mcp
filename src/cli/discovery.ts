import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { loadConfig } from '../config/env.js';
import {
  ApprovedDiscoveryEntrySchema,
  ApprovedManifestSchema,
  DISCOVERY_DIRECTORY_URL,
  bundledManifestPath,
  loadApprovedManifest,
  READ_ONLY_NON_GET_METHODS,
  buildDiscoveryDocUrl,
} from '../discovery/discovery-engine.js';

const USAGE = [
  'Google Ecosystem MCP — Discovery CLI',
  '',
  'Usage:',
  '  google-ecosystem-mcp discovery list [--filter <name>] [--limit 20]',
  '  google-ecosystem-mcp discovery inspect <api> <version> [--max-methods 80]',
  '  google-ecosystem-mcp discovery manifest list',
  '  google-ecosystem-mcp discovery manifest validate',
  '  google-ecosystem-mcp discovery manifest add --tool-name <google_x> --api <name> --version <v> \\',
  '         --method-id <api.resource.method> --http-method <GET|POST|PUT|PATCH|DELETE> \\',
  '         --root-url <https://*.googleapis.com/> --path <template> [--scopes csv] [--risk read|write|destructive|external_send]',
  '  google-ecosystem-mcp discovery manifest remove --tool-name <google_x>',
  '',
  'The manifest gates generated Discovery tools: only listed entries become',
  'callable google_* tools at server startup (validated against the schema).',
  '',
].join('\n');

function parseFlags(argv: readonly string[]): { positionals: string[]; flags: Record<string, string | boolean> } {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else if (arg.length > 0) {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function flagString(flags: Record<string, string | boolean>, key: string): string | undefined {
  const value = flags[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export async function runDiscoveryCli(argv: readonly string[]): Promise<void> {
  const config = loadConfig();
  const { positionals, flags } = parseFlags(argv);

  const command = positionals[0] ?? 'help';
  if (command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(USAGE);
    return;
  }

  if (command === 'list') {
    const url = new URL(DISCOVERY_DIRECTORY_URL);
    url.searchParams.set('preferred', 'true');
    const filter = flagString(flags, 'filter');
    if (filter !== undefined) {
      url.searchParams.set('name', filter);
    }
    // LOW-004: the Discovery Directory v1 endpoint has no `limit` query
    // parameter — slicing happens locally after the response arrives.
    const limitRaw = Number.parseInt(flagString(flags, 'limit') ?? '20', 10);
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? limitRaw : 20;
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      throw new Error(`Discovery API HTTP ${res.status}`);
    }
    const body = (await res.json()) as { items?: Array<{ id: string; title: string; version: string; preferred?: boolean }> };
    const items = (body.items ?? []).slice(0, limit);
    for (const item of items) {
      process.stdout.write(`- ${item.id} — ${item.title}${item.preferred ? ' [preferred]' : ''}\n`);
    }
    process.stdout.write(`(${items.length} APIs)\n`);
    return;
  }

  if (command === 'inspect') {
    const api = positionals[1] ?? '';
    const version = positionals[2] ?? '';
    if (!api || !version) {
      throw new Error('Usage: discovery inspect <api> <version>');
    }
    // LOW-004: the documented --max-methods flag was ignored; it now bounds
    // the printed method listing (truncation is reported).
    const maxMethodsRaw = Number.parseInt(flagString(flags, 'max-methods') ?? '80', 10);
    const maxMethods = Number.isInteger(maxMethodsRaw) && maxMethodsRaw > 0 ? maxMethodsRaw : 80;
    const url = buildDiscoveryDocUrl(api, version); // validates + percent-encodes
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      throw new Error(`Discovery document HTTP ${res.status} for ${api}/${version}`);
    }
    const doc = (await res.json()) as {
      id?: string;
      title?: string;
      resources?: Record<string, { methods?: Record<string, { httpMethod?: string; path?: string }> }>;
    };
    process.stdout.write(`${doc.id ?? api} — ${doc.title ?? ''}\n`);
    let printed = 0;
    let truncated = false;
    for (const [resourceName, resource] of Object.entries(doc.resources ?? {})) {
      for (const [methodName, method] of Object.entries(resource.methods ?? {})) {
        if (printed >= maxMethods) {
          truncated = true;
          break;
        }
        process.stdout.write(`  ${resourceName}.${methodName}  ${method.httpMethod ?? ''} ${method.path ?? ''}\n`);
        printed += 1;
      }
      if (truncated) break;
    }
    if (truncated) {
      process.stdout.write(`  (method listing truncated at ${maxMethods} — pass --max-methods to change)\n`);
    }
    return;
  }

  if (command === 'manifest') {
    const manifestPath = config.DISCOVERY_APPROVED_MANIFEST;
    const resolvedPath = existsSync(manifestPath) ? manifestPath : bundledManifestPath();
    const sub = positionals[1] ?? 'list';

    if (sub === 'list') {
      const manifest = await loadApprovedManifest(manifestPath);
      process.stdout.write(`Manifest: ${resolvedPath} (v${manifest.version})\n`);
      for (const entry of manifest.entries) {
        process.stdout.write(
          `- ${entry.toolName}: ${entry.apiName}/${entry.version} ${entry.httpMethod} ${entry.pathTemplate} [${entry.riskLevel}]\n`,
        );
      }
      process.stdout.write(`(${manifest.entries.length} approved entries)\n`);
      return;
    }

    if (sub === 'validate') {
      const manifest = await loadApprovedManifest(manifestPath);
      const result = ApprovedManifestSchema.safeParse(manifest);
      if (!result.success) {
        process.stdout.write(`INVALID manifest:\n${JSON.stringify(result.error.issues, null, 2)}\n`);
        process.exitCode = 1;
        return;
      }
      process.stdout.write(`VALID — ${result.data.entries.length} entries conform to the approval schema.\n`);
      return;
    }

    if (sub === 'add') {
      const toolName = flagString(flags, 'tool-name');
      const apiName = flagString(flags, 'api');
      const version = flagString(flags, 'version');
      const methodId = flagString(flags, 'method-id');
      const httpMethod = flagString(flags, 'http-method');
      const rootUrl = flagString(flags, 'root-url');
      const path = flagString(flags, 'path');
      const scopes = flagString(flags, 'scopes') ?? '';
      const explicitRisk = flagString(flags, 'risk');
      const required = { toolName, apiName, version, methodId, httpMethod, rootUrl, path };
      for (const [key, value] of Object.entries(required)) {
        if (!value) {
          throw new Error(`Missing --${key.replace(/([A-Z])/g, '-$1').toLowerCase()} flag.`);
        }
      }
      // S-12: derive the default risk from the HTTP method and require an
      // explicit --risk for non-GET methods so a DELETE can never silently
      // default to "read".
      const method = httpMethod!.toUpperCase();
      const derivedRisk = method === 'GET' ? 'read' : method === 'DELETE' ? 'destructive' : 'write';
      if (!explicitRisk && method !== 'GET') {
        throw new Error(
          `--risk is required for ${method} methods (suggested: ${derivedRisk}). Pass --risk read only for a reviewed read-only exception.`,
        );
      }
      const risk = explicitRisk ?? derivedRisk;
      if (risk === 'read' && method !== 'GET' && !READ_ONLY_NON_GET_METHODS.has(methodId!)) {
        process.stderr.write(
          `Warning: --risk read with ${method} is not a reviewed read-only exception; the manifest schema will reject it.\n`,
        );
      }
      const candidate = {
        toolName,
        apiName,
        version,
        methodId,
        httpMethod,
        rootUrl,
        pathTemplate: path,
        requiredScopes: scopes.split(',').map((s) => s.trim()).filter(Boolean),
        riskLevel: risk,
      };
      const parsed = ApprovedDiscoveryEntrySchema.parse(candidate);
      // A default relative path in an npx/global install would resolve to the
      // bundled manifest inside node_modules (read-only); require an explicit
      // local manifest for mutations instead. Explicit custom paths still start
      // fresh on ENOENT (MED-005).
      if (manifestPath === './config/discovery-approved.json' && !existsSync(manifestPath)) {
        throw new Error(`No writable manifest at ${manifestPath}. Copy config/discovery-approved.json from the package into your working directory first.`);
      }
      // loadApprovedManifest throws on corrupt JSON or schema mismatch (MED-005).
      let manifest: { version: 1; entries: Array<typeof parsed> };
      try {
        manifest = await loadApprovedManifest(manifestPath);
      } catch (err) {
        throw new Error(
          `Cannot parse the existing manifest at ${manifestPath} (it is corrupt or fails schema validation); fix it manually before adding entries: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
      if (manifest.entries.some((e) => e.toolName === parsed.toolName)) {
        throw new Error(`Entry "${parsed.toolName}" already exists (remove it first).`);
      }
      manifest.entries.push(parsed);
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
      process.stdout.write(`Added ${parsed.toolName} to ${manifestPath}. Restart the server to expose the tool.\n`);
      return;
    }

    if (sub === 'remove') {
      const toolName = flagString(flags, 'tool-name');
      if (!toolName) {
        throw new Error('Missing --tool-name.');
      }
      const manifest = await loadApprovedManifest(manifestPath);
      const before = manifest.entries.length;
      manifest.entries = manifest.entries.filter((e) => e.toolName !== toolName);
      if (manifest.entries.length === before) {
        throw new Error(`No entry named "${toolName}".`);
      }
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
      process.stdout.write(`Removed ${toolName} from ${manifestPath}.\n`);
      return;
    }

    throw new Error(`Unknown manifest sub-command "${sub}". See "discovery help".`);
  }

  throw new Error(`Unknown command "${command}". See "discovery help".`);
}

