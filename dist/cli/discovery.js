import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '../config/env.js';
import { ApprovedDiscoveryEntrySchema, ApprovedManifestSchema, DISCOVERY_DIRECTORY_URL, } from '../discovery/discovery-engine.js';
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
function parseFlags(argv) {
    const positionals = [];
    const flags = {};
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i] ?? '';
        if (arg.startsWith('--')) {
            const key = arg.slice(2);
            const next = argv[i + 1];
            if (next !== undefined && !next.startsWith('--')) {
                flags[key] = next;
                i += 1;
            }
            else {
                flags[key] = true;
            }
        }
        else if (arg.length > 0) {
            positionals.push(arg);
        }
    }
    return { positionals, flags };
}
function flagString(flags, key) {
    const value = flags[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
export async function runDiscoveryCli(argv) {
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
        url.searchParams.set('limit', flagString(flags, 'limit') ?? '20');
        const res = await fetch(url);
        if (!res.ok) {
            throw new Error(`Discovery API HTTP ${res.status}`);
        }
        const body = (await res.json());
        for (const item of body.items ?? []) {
            process.stdout.write(`- ${item.id} — ${item.title}${item.preferred ? ' [preferred]' : ''}\n`);
        }
        process.stdout.write(`(${body.items?.length ?? 0} APIs)\n`);
        return;
    }
    if (command === 'inspect') {
        const api = positionals[1] ?? '';
        const version = positionals[2] ?? '';
        if (!api || !version) {
            throw new Error('Usage: discovery inspect <api> <version>');
        }
        const url = `https://${api}.googleapis.com/$discovery/rest?version=${version}`;
        const res = await fetch(url);
        if (!res.ok) {
            throw new Error(`Discovery document HTTP ${res.status} for ${api}/${version}`);
        }
        const doc = (await res.json());
        process.stdout.write(`${doc.id ?? api} — ${doc.title ?? ''}\n`);
        for (const [resourceName, resource] of Object.entries(doc.resources ?? {})) {
            for (const [methodName, method] of Object.entries(resource.methods ?? {})) {
                process.stdout.write(`  ${resourceName}.${methodName}  ${method.httpMethod ?? ''} ${method.path ?? ''}\n`);
            }
        }
        return;
    }
    if (command === 'manifest') {
        const manifestPath = config.DISCOVERY_APPROVED_MANIFEST;
        const sub = positionals[1] ?? 'list';
        if (sub === 'list') {
            const raw = await readFile(manifestPath, 'utf8');
            const manifest = ApprovedManifestSchema.parse(JSON.parse(raw));
            process.stdout.write(`Manifest: ${manifestPath} (v${manifest.version})\n`);
            for (const entry of manifest.entries) {
                process.stdout.write(`- ${entry.toolName}: ${entry.apiName}/${entry.version} ${entry.httpMethod} ${entry.pathTemplate} [${entry.riskLevel}]\n`);
            }
            process.stdout.write(`(${manifest.entries.length} approved entries)\n`);
            return;
        }
        if (sub === 'validate') {
            const raw = await readFile(manifestPath, 'utf8');
            const result = ApprovedManifestSchema.safeParse(JSON.parse(raw));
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
            const risk = flagString(flags, 'risk') ?? 'read';
            const required = { toolName, apiName, version, methodId, httpMethod, rootUrl, path };
            for (const [key, value] of Object.entries(required)) {
                if (!value) {
                    throw new Error(`Missing --${key.replace(/([A-Z])/g, '-$1').toLowerCase()} flag.`);
                }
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
            let manifest = { version: 1, entries: [] };
            try {
                manifest = ApprovedManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
            }
            catch {
                // missing file → start fresh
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
            const manifest = ApprovedManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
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
//# sourceMappingURL=discovery.js.map