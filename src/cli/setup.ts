import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { loadConfig } from '../config/env.js';
import { SCOPE_PRESETS } from '../auth/types.js';
import { EncryptedFileTokenStore } from '../auth/encrypted-token-store.js';
import { SERVER_VERSION } from '../version.js';
import {
  CLIENT_DEFINITIONS,
  getClientDefinition,
  resolveClientConfigPath,
  renderClientConfig,
  clientEntryForMerge,
  mergeJsonServerConfig,
  type ClientConfigOptions,
  type ClientDefinition,
  type ClientScope,
  type ClientTransport,
} from './client-configs.js';

const CONFIG_ENV_KEYS = [
  'GOOGLE_MCP_MASTER_KEY',
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GOOGLE_OAUTH_REDIRECT_URI',
  'GOOGLE_API_KEY',
  'GOOGLE_GEMINI_API_KEY',
  'GOOGLE_CSE_CX',
  'GOOGLE_CSE_KEY',
  'GOOGLE_CLOUD_PROJECT',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'READ_ONLY',
  'REQUIRE_CONFIRMATION',
  'MCP_DEFERRED_TOOLS',
  'ENABLED_MODULES',
  'ENABLED_TOOLS',
  'MCP_PROXY_ENABLED',
  'MCP_HTTP_OAUTH_GOOGLE_PRESET',
  'LOG_LEVEL',
] as const;

const SECRET_KEY_PATTERN = /KEY|SECRET|TOKEN|PASSWORD/i;

interface ParsedFlags {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseFlags(argv: readonly string[]): ParsedFlags {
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

function flagBool(flags: Record<string, string | boolean>, key: string): boolean {
  return flags[key] === true || flags[key] === 'true' || flags[key] === '1';
}

function parseDotEnv(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  return parseDotEnv(readFileSync(path, 'utf8'));
}

function extractFirstBearerToken(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const first = raw.split(',')[0] ?? '';
  const sep = first.lastIndexOf(':');
  return sep > 0 ? first.slice(sep + 1).trim() : first.trim();
}

function buildClientOptions(
  definition: ClientDefinition,
  flags: Record<string, string | boolean>,
  env: NodeJS.ProcessEnv,
  cwd: string,
): ClientConfigOptions {
  const transport = (flagString(flags, 'transport') ?? 'stdio') as ClientTransport;
  if (transport !== 'stdio' && transport !== 'http') {
    throw new Error('--transport must be "stdio" or "http".');
  }
  if (!definition.transports.includes(transport)) {
    throw new Error(definition.httpNote ?? `Client "${definition.id}" does not support --transport ${transport}.`);
  }
  const serverName = flagString(flags, 'name') ?? 'google-ecosystem';
  const local = flagBool(flags, 'local');
  const command = flagString(flags, 'command') ?? (local ? process.execPath : 'npx');
  const entryPath = flagString(flags, 'entry') ?? (process.argv[1] ? resolve(process.argv[1]) : 'dist/index.js');
  const args = flagString(flags, 'args')
    ? flagString(flags, 'args')!.split(' ').filter(Boolean)
    : local
      ? [entryPath]
      : ['-y', `unified-google-mcp@${SERVER_VERSION}`];
  const noSecrets = flagBool(flags, 'no-secrets');
  const envOut: Record<string, string> = {};
  for (const key of CONFIG_ENV_KEYS) {
    const value = env[key];
    if (value === undefined || value === '') continue;
    envOut[key] = noSecrets && SECRET_KEY_PATTERN.test(key) ? `<${key}>` : value;
  }
  if (!envOut.GOOGLE_MCP_MASTER_KEY) envOut.GOOGLE_MCP_MASTER_KEY = '<GOOGLE_MCP_MASTER_KEY>';
  if (!envOut.GOOGLE_OAUTH_CLIENT_ID) envOut.GOOGLE_OAUTH_CLIENT_ID = '<GOOGLE_OAUTH_CLIENT_ID>';
  if (!envOut.GOOGLE_OAUTH_CLIENT_SECRET) envOut.GOOGLE_OAUTH_CLIENT_SECRET = '<GOOGLE_OAUTH_CLIENT_SECRET>';

  const publicUrl = env.MCP_HTTP_PUBLIC_URL?.replace(/\/+$/, '');
  const url = flagString(flags, 'url') ?? (publicUrl ? `${publicUrl}/mcp` : 'http://127.0.0.1:8080/mcp');
  const tokenRaw = flagString(flags, 'token') ?? env.MCP_HTTP_BEARER_TOKEN ?? extractFirstBearerToken(env.MCP_HTTP_BEARER_TOKENS);
  const token = noSecrets ? '<bearer-token>' : (tokenRaw ?? '<bearer-token>');

  // HTTP entries do not need the local env map; stdio entries do.
  const stdioEnv = transport === 'stdio' ? envOut : {};
  void cwd;
  return {
    transport,
    serverName,
    command,
    args,
    env: stdioEnv,
    url,
    token,
  };
}

function writePrivateFile(path: string, contents: string, force: boolean): void {
  if (existsSync(path) && force) {
    const backup = `${path}.bak`;
    writeFileSync(backup, readFileSync(path), { mode: 0o600 });
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, contents, { mode: 0o600 });
  renameSync(tmp, path);
  chmodSync(path, 0o600);
}

function tomlSectionKey(serverName: string): string {
  return /^[A-Za-z0-9_-]+$/.test(serverName) ? serverName : JSON.stringify(serverName);
}

function writeTomlConfig(path: string, serverName: string, rendered: string, force: boolean): void {
  const key = tomlSectionKey(serverName);
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const sectionHeader = `[mcp_servers.${key}]`;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sectionRegex = new RegExp(`^\\[mcp_servers\\.${escaped}(?:\\.env)?\\]\\n[\\s\\S]*?(?=^\\[|\\s*$)`, 'm');
  if (existing.includes(sectionHeader)) {
    if (!force) {
      throw new Error(`Server "${serverName}" already exists in ${path}. Re-run with --force to replace that section.`);
    }
    const replaced = existing.replace(sectionRegex, rendered.trimEnd() + '\n\n').replace(/\n{3,}/g, '\n\n');
    writePrivateFile(path, replaced, false);
    return;
  }
  const prefix = existing.trim().length > 0 ? existing.replace(/\s*$/, '\n\n') : '';
  writePrivateFile(path, `${prefix}${rendered}`.replace(/\n{3,}/g, '\n\n'), force);
}

function writeYamlConfig(
  definition: ClientDefinition,
  scope: ClientScope,
  path: string,
  options: ClientConfigOptions,
  rendered: string,
  force: boolean,
): void {
  if (definition.id === 'continue' && scope === 'user') {
    throw new Error('Continue user config is a shared YAML list; use --scope project (standalone .continue/mcpServers/*.yaml) or paste the printed entry into ~/.continue/config.yaml.');
  }
  if (!existsSync(path)) {
    writePrivateFile(path, rendered, force);
    return;
  }
  const existing = readFileSync(path, 'utf8');
  if (definition.id === 'continue') {
    if (!force) throw new Error(`Config already exists at ${path}. Re-run with --force to replace it.`);
    writePrivateFile(path, rendered, false);
    return;
  }
  // Goose: append/replace the named extension block under extensions:.
  const namePattern = new RegExp(`^  ${options.serverName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`, 'm');
  if (namePattern.test(existing)) {
    if (!force) {
      throw new Error(`Extension "${options.serverName}" already exists in ${path}. Re-run with --force to replace that block.`);
    }
    const blockRegex = new RegExp(`^  ${options.serverName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\n(?:    .*\\n?)*`, 'm');
    const entry = rendered.replace(/^extensions:\n/, '');
    writePrivateFile(path, existing.replace(blockRegex, entry), false);
    return;
  }
  if (!existing.trimStart().startsWith('extensions:')) {
    writePrivateFile(path, `${existing.replace(/\s*$/, '\n')}extensions:\n${rendered.replace(/^extensions:\n/, '')}`, force);
    return;
  }
  const entry = rendered.replace(/^extensions:\n/, '');
  writePrivateFile(path, `${existing.replace(/\s*$/, '\n')}${entry}`, force);
}

function writeClientConfig(
  definition: ClientDefinition,
  path: string,
  scope: ClientScope,
  options: ClientConfigOptions,
  rendered: string,
  force: boolean,
): void {
  if (definition.writeSupported === false) {
    throw new Error(`Client "${definition.id}" has no documented on-disk config path; use --print and paste the snippet into its UI.`);
  }
  if (definition.format === 'json' || definition.format === 'jsonc') {
    const existing = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    const entry = clientEntryForMerge(definition, options);
    const merged = mergeJsonServerConfig(existing, definition.rootPath ?? [], options.serverName, entry, { force });
    writePrivateFile(path, merged, force);
    return;
  }
  if (definition.format === 'toml') {
    writeTomlConfig(path, options.serverName, rendered, force);
    return;
  }
  if (definition.format === 'yaml') {
    writeYamlConfig(definition, scope, path, options, rendered, force);
    return;
  }
  throw new Error(`Unsupported config format: ${definition.format}`);
}

const CLIENTS_USAGE = [
  'Google Ecosystem MCP — Supported MCP clients',
  '',
  'Usage:',
  '  unified-google-mcp clients [--json]',
  '',
  'Each client has a setup target:',
  '  unified-google-mcp setup --client <id> [--scope project|user] [--transport stdio|http] [--write]',
  '',
].join('\n');

export function listClients(home = homedir(), platform: NodeJS.Platform = process.platform): Array<Record<string, unknown>> {
  return CLIENT_DEFINITIONS.map((client) => ({
    id: client.id,
    name: client.name,
    format: client.format,
    transports: client.transports,
    defaultScope: client.defaultScope,
    projectPath: client.projectPath ?? null,
    userPath: client.userPath ? client.userPath(home, platform) : null,
    writeSupported: client.writeSupported !== false,
    docsUrl: client.docsUrl,
    ...(client.notes ? { notes: client.notes } : {}),
  }));
}

export function runClientsCli(argv: readonly string[]): void {
  const { flags } = parseFlags(argv);
  const clients = listClients();
  if (flagBool(flags, 'json')) {
    process.stdout.write(JSON.stringify(clients, null, 2) + '\n');
    return;
  }
  if (flags.help === true) {
    process.stdout.write(CLIENTS_USAGE);
    return;
  }
  process.stdout.write(`${CLIENTS_USAGE}\n`);
  for (const client of clients) {
    const transports = (client.transports as string[]).join('/');
    process.stdout.write(
      `- ${String(client.id).padEnd(16)} ${String(client.name).padEnd(38)} ${String(client.format).padEnd(5)} ${transports.padEnd(10)} ${client.projectPath ?? client.userPath ?? '(UI)'}\n`,
    );
  }
}

export interface SetupCliResult {
  client: string;
  path?: string;
  written: boolean;
  snippet: string;
  transport: ClientTransport;
}

export function runSetup(argv: readonly string[], options: { env?: NodeJS.ProcessEnv; cwd?: string; home?: string; platform?: NodeJS.Platform } = {}): SetupCliResult {
  const { flags } = parseFlags(argv);
  if (flags.help === true || flagBool(flags, 'list')) {
    process.stdout.write(CLIENTS_USAGE);
    return { client: '', written: false, snippet: '', transport: 'stdio' };
  }
  const clientId = flagString(flags, 'client');
  if (!clientId) {
    throw new Error('Missing --client <id>. Run "unified-google-mcp clients" to list supported clients.');
  }
  const definition = getClientDefinition(clientId);
  if (!definition) {
    throw new Error(`Unknown client "${clientId}". Run "unified-google-mcp clients" to list supported clients.`);
  }
  const cwd = options.cwd ?? process.cwd();
  const home = options.home ?? homedir();
  const platform = options.platform ?? process.platform;
  const scope = (flagString(flags, 'scope') ?? definition.defaultScope) as ClientScope;
  if (scope !== 'project' && scope !== 'user') {
    throw new Error('--scope must be "project" or "user".');
  }
  const envFile = flagString(flags, 'env-file') ?? join(cwd, '.env');
  const env: NodeJS.ProcessEnv = { ...readEnvFile(envFile), ...(options.env ?? process.env) };
  const configOptions = buildClientOptions(definition, flags, env, cwd);
  const snippet = renderClientConfig(definition, configOptions);
  const write = flagBool(flags, 'write');
  const force = flagBool(flags, 'force');
  let targetPath: string | undefined;
  if (write || flagString(flags, 'config')) {
    targetPath = resolveClientConfigPath(definition, scope, {
      cwd,
      home,
      platform,
      ...(flagString(flags, 'config') ? { overridePath: flagString(flags, 'config') } : {}),
    });
  }
  if (write) {
    if (!targetPath) throw new Error('Could not resolve a config path for this client/scope.');
    writeClientConfig(definition, targetPath, scope, configOptions, snippet, force);
    process.stdout.write(`Wrote ${definition.name} config: ${targetPath} (mode 0600)\n`);
    if (flagBool(flags, 'print')) process.stdout.write(`\n${snippet}`);
  } else {
    if (targetPath) process.stdout.write(`Target config path (${scope}): ${targetPath}\n\n`);
    process.stdout.write(snippet);
  }
  process.stdout.write(
    '\nNext steps:\n' +
      `  1. ${configOptions.transport === 'http' ? 'Start the server: npx -y unified-google-mcp@' + SERVER_VERSION + ' --transport http' : 'Authenticate (if not using ADC/API key): npx -y unified-google-mcp@' + SERVER_VERSION + ' auth login --preset workspace-read'}\n` +
      '  2. Run: npx -y unified-google-mcp doctor\n' +
      '  3. Restart/reload your MCP client.\n' +
      (configOptions.transport === 'stdio' ? '  Note: generated stdio config may contain credentials; the file is written with mode 0600.\n' : ''),
  );
  return { client: definition.id, ...(targetPath ? { path: targetPath } : {}), written: write, snippet, transport: configOptions.transport };
}

export interface DoctorCheck {
  id: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  hint?: string;
}

export interface DoctorReport {
  ok: boolean;
  version: string;
  checks: DoctorCheck[];
}

export async function runDoctor(
  options: {
    env?: NodeJS.ProcessEnv;
    home?: string;
    platform?: NodeJS.Platform;
    cwd?: string;
    httpUrl?: string;
    client?: string;
  } = {},
): Promise<DoctorReport> {
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const platform = options.platform ?? process.platform;
  const checks: DoctorCheck[] = [];
  const add = (id: string, status: DoctorCheck['status'], detail: string, hint?: string): void => {
    checks.push({ id, status, detail, ...(hint ? { hint } : {}) });
  };

  const nodeMajor = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (nodeMajor >= 24) add('node', 'pass', `Node.js ${process.versions.node}`);
  else add('node', 'fail', `Node.js ${process.versions.node} is below the required >=24`, 'Install Node.js 24 LTS or 26 LTS (see docs/setup.md).');

  let config: ReturnType<typeof loadConfig> | undefined;
  try {
    config = loadConfig(env);
    add('config', 'pass', 'Environment configuration is valid');
  } catch (err) {
    add('config', 'fail', `Environment configuration invalid: ${err instanceof Error ? err.message : String(err)}`, 'Fix the listed environment variable(s) or copy .env.example.');
  }

  if (config) {
    const masterKey = config.GOOGLE_MCP_MASTER_KEY;
    if (masterKey && masterKey.length >= 16) add('master_key', 'pass', 'GOOGLE_MCP_MASTER_KEY is set');
    else add('master_key', 'warn', 'GOOGLE_MCP_MASTER_KEY is not set', 'Required for encrypted token storage and OAuth login: openssl rand -base64 32.');

    const hasId = Boolean(config.GOOGLE_OAUTH_CLIENT_ID);
    const hasSecret = Boolean(config.GOOGLE_OAUTH_CLIENT_SECRET);
    if (hasId && hasSecret) add('oauth_client', 'pass', 'Google OAuth client credentials are set');
    else if (hasId || hasSecret) add('oauth_client', 'fail', 'Only one of GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET is set', 'Set both values from a Desktop OAuth client in Google Cloud Console.');
    else add('oauth_client', 'warn', 'Google OAuth client credentials are not set', 'Needed for interactive auth login; ADC or API keys may be used instead for some modules.');

    if (masterKey && config.GOOGLE_MCP_TOKEN_STORE_PATH && existsSync(config.GOOGLE_MCP_TOKEN_STORE_PATH)) {
      try {
        const store = new EncryptedFileTokenStore(config.GOOGLE_MCP_TOKEN_STORE_PATH, masterKey);
        const accounts = await store.listAccounts();
        add('token_store', 'pass', `Encrypted token store readable (${accounts.length} account${accounts.length === 1 ? '' : 's'} stored)`);
      } catch (err) {
        add('token_store', 'fail', `Token store unreadable: ${err instanceof Error ? err.message : String(err)}`, 'Check GOOGLE_MCP_MASTER_KEY matches the store, or re-run auth login.');
      }
    } else if (!config.GOOGLE_MCP_TOKEN_STORE_PATH || !existsSync(config.GOOGLE_MCP_TOKEN_STORE_PATH)) {
      add('token_store', 'warn', 'No encrypted token store found yet', 'Run "unified-google-mcp auth login --preset workspace-read" or use ADC/API keys.');
    } else {
      add('token_store', 'warn', 'Token store not checked (master key missing)');
    }

    const apiKey = config.GOOGLE_API_KEY ?? config.GOOGLE_GEMINI_API_KEY;
    if (apiKey) add('api_key', 'pass', 'GOOGLE_API_KEY / GOOGLE_GEMINI_API_KEY is set');
    else add('api_key', 'warn', 'No API key set (optional)', 'Set GOOGLE_API_KEY for Maps/Gemini/YouTube/Translate/Books families.');

    if (config.GOOGLE_APPLICATION_CREDENTIALS) {
      if (existsSync(config.GOOGLE_APPLICATION_CREDENTIALS)) add('adc', 'pass', 'GOOGLE_APPLICATION_CREDENTIALS file exists');
      else add('adc', 'fail', `GOOGLE_APPLICATION_CREDENTIALS not found: ${config.GOOGLE_APPLICATION_CREDENTIALS}`, 'Fix the path or unset it.');
    } else {
      const adcPath = platform === 'win32'
        ? join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'gcloud', 'application_default_credentials.json')
        : join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'gcloud', 'application_default_credentials.json');
      if (existsSync(adcPath)) add('adc', 'pass', 'Application Default Credentials file found');
      else add('adc', 'warn', 'No Application Default Credentials configured (optional)', 'Run "gcloud auth application-default login" or set GOOGLE_APPLICATION_CREDENTIALS.');
    }

    if (config.MCP_HTTP_OAUTH_GOOGLE_SCOPES && config.MCP_HTTP_OAUTH_GOOGLE_SCOPES.length > 0) {
      add('oauth_preset', 'pass', 'MCP_HTTP_OAUTH_GOOGLE_SCOPES overrides the preset');
    } else if (SCOPE_PRESETS[config.MCP_HTTP_OAUTH_GOOGLE_PRESET]) {
      add('oauth_preset', 'pass', `HTTP OAuth preset: ${config.MCP_HTTP_OAUTH_GOOGLE_PRESET}`);
    } else {
      add('oauth_preset', 'fail', `Unknown MCP_HTTP_OAUTH_GOOGLE_PRESET "${config.MCP_HTTP_OAUTH_GOOGLE_PRESET}"`, 'Run "unified-google-mcp auth presets" for valid preset ids.');
    }

    if (config.MCP_RATE_LIMIT_BACKEND === 'upstash' && (!config.UPSTASH_REDIS_REST_URL || !config.UPSTASH_REDIS_REST_TOKEN)) {
      add('rate_limit', 'fail', 'MCP_RATE_LIMIT_BACKEND=upstash requires UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN');
    } else if (config.MCP_RATE_LIMIT_BACKEND === 'upstash') {
      add('rate_limit', 'pass', 'Shared Upstash Redis rate limiter configured');
    } else {
      add('rate_limit', 'pass', `In-memory rate limiter (RPM=${config.MCP_RATE_LIMIT_RPM})`);
    }

    if (config.MCP_HTTP_OAUTH_STATE_BACKEND === 'file' && !config.MCP_HTTP_OAUTH_STATE_PATH) {
      add('oauth_state', 'fail', 'MCP_HTTP_OAUTH_STATE_BACKEND=file requires MCP_HTTP_OAUTH_STATE_PATH');
    } else if (config.MCP_HTTP_OAUTH_STATE_BACKEND === 'upstash' && (!config.UPSTASH_REDIS_REST_URL || !config.UPSTASH_REDIS_REST_TOKEN)) {
      add('oauth_state', 'fail', 'MCP_HTTP_OAUTH_STATE_BACKEND=upstash requires UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN');
    } else if (config.MCP_HTTP_OAUTH_STATE_BACKEND === 'firestore' && !config.MCP_HTTP_OAUTH_FIRESTORE_PROJECT) {
      add('oauth_state', 'fail', 'MCP_HTTP_OAUTH_STATE_BACKEND=firestore requires MCP_HTTP_OAUTH_FIRESTORE_PROJECT');
    } else if (config.MCP_HTTP_OAUTH_STATE_BACKEND) {
      add('oauth_state', 'pass', `OAuth state backend: ${config.MCP_HTTP_OAUTH_STATE_BACKEND}`);
    } else if (config.MCP_HTTP_OAUTH_STATE_PATH) {
      add('oauth_state', 'pass', `OAuth state file: ${config.MCP_HTTP_OAUTH_STATE_PATH}`);
    } else if (config.MCP_HTTP_OAUTH_SERVER_ENABLED) {
      add('oauth_state', 'warn', 'OAuth authorization-server state is in-memory only', 'Set MCP_HTTP_OAUTH_STATE_PATH or a shared backend for restart-safe OAuth sessions.');
    } else {
      add('oauth_state', 'pass', 'OAuth authorization server disabled; no external state backend configured');
    }

    add('posture', 'pass', `READ_ONLY=${config.READ_ONLY} REQUIRE_CONFIRMATION=${config.REQUIRE_CONFIRMATION} MCP_DEFERRED_TOOLS=${config.MCP_DEFERRED_TOOLS}`);
  }

  if (options.client) {
    const definition = getClientDefinition(options.client);
    if (!definition) {
      add('client_config', 'fail', `Unknown client "${options.client}"`);
    } else {
      try {
        const path = resolveClientConfigPath(definition, definition.defaultScope, { home, platform });
        if (existsSync(path)) add('client_config', 'pass', `${definition.name} config found: ${path}`);
        else add('client_config', 'warn', `${definition.name} config not found at ${path}`, `Run: unified-google-mcp setup --client ${definition.id} --write`);
      } catch (err) {
        add('client_config', 'warn', err instanceof Error ? err.message : String(err));
      }
    }
  }

  if (options.httpUrl) {
    try {
      const res = await fetch(`${options.httpUrl.replace(/\/+$/, '')}/healthz`, { redirect: 'error', signal: AbortSignal.timeout(3_000) });
      if (res.ok) add('http', 'pass', `HTTP /healthz reachable (${res.status})`);
      else add('http', 'fail', `HTTP /healthz returned ${res.status}`);
    } catch (err) {
      add('http', 'fail', `HTTP probe failed: ${err instanceof Error ? err.message : String(err)}`, 'Start the HTTP server and verify MCP_HTTP_PUBLIC_URL / --url.');
    }
  }

  const ok = !checks.some((check) => check.status === 'fail');
  return { ok, version: SERVER_VERSION, checks };
}

export async function runDoctorCli(argv: readonly string[]): Promise<void> {
  const { flags } = parseFlags(argv);
  if (flags.help === true) {
    process.stdout.write(
      [
        'Google Ecosystem MCP — Doctor',
        '',
        'Usage:',
        '  unified-google-mcp doctor [--json] [--http-url <url>] [--client <id>]',
        '',
        'Checks Node.js version, configuration, credentials, token store readability, OAuth preset, distributed backends, and optional client/HTTP reachability. Never prints secret values.',
        '',
      ].join('\n'),
    );
    return;
  }
  const report = await runDoctor({
    ...(flagString(flags, 'http-url') ? { httpUrl: flagString(flags, 'http-url') } : {}),
    ...(flagString(flags, 'client') ? { client: flagString(flags, 'client') } : {}),
  });
  if (flagBool(flags, 'json')) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write(`Unified Google Ecosystem MCP doctor (v${report.version})\n`);
    for (const check of report.checks) {
      const icon = check.status === 'pass' ? '[ok]' : check.status === 'warn' ? '[warn]' : '[fail]';
      process.stdout.write(`${icon.padEnd(7)} ${check.id}: ${check.detail}\n`);
      if (check.hint) process.stdout.write(`        hint: ${check.hint}\n`);
    }
    process.stdout.write(report.ok ? '\nAll required checks passed.\n' : '\nSome required checks failed.\n');
  }
  if (!report.ok) process.exitCode = 1;
}
