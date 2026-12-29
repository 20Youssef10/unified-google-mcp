import { homedir } from 'node:os';
import { join } from 'node:path';

export type ClientTransport = 'stdio' | 'http';
export type ClientScope = 'project' | 'user';
export type ClientConfigFormat = 'json' | 'jsonc' | 'toml' | 'yaml';

export interface ClientConfigOptions {
  transport: ClientTransport;
  serverName: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  token?: string;
}

export interface ClientDefinition {
  id: string;
  name: string;
  format: ClientConfigFormat;
  transports: ClientTransport[];
  defaultScope: ClientScope;
  projectPath?: string;
  userPath?: (home: string, platform: NodeJS.Platform) => string;
  /** JSON root path where server entries live (e.g. ['mcpServers']). */
  rootPath?: string[];
  /** Standalone YAML file content (Continue server block files). */
  standaloneYaml?: boolean;
  docsUrl: string;
  notes?: string;
  /** False when the client is configured through UI only (JetBrains AI Assistant). */
  writeSupported?: boolean;
  httpNote?: string;
  render: (options: ClientConfigOptions) => string;
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

function tomlKey(value: string): string {
  return /^[A-Za-z0-9_-]+$/.test(value) ? value : tomlString(value);
}

function stdioEntry(options: ClientConfigOptions): Record<string, unknown> {
  return {
    command: options.command,
    args: options.args,
    ...(Object.keys(options.env).length > 0 ? { env: options.env } : {}),
  };
}

function authHeaders(options: ClientConfigOptions): Record<string, string> {
  return options.token ? { Authorization: `Bearer ${options.token}` } : {};
}

function mcpServersJson(
  options: ClientConfigOptions,
  remote: (options: ClientConfigOptions) => Record<string, unknown>,
): string {
  const entry = options.transport === 'stdio' ? stdioEntry(options) : remote(options);
  return json({ mcpServers: { [options.serverName]: entry } });
}

function simpleMcpServers(
  options: ClientConfigOptions,
  httpStyle: 'url' | 'type-http' | 'serverUrl' | 'httpUrl' | 'streamable-http' | 'streamableHttp' | 'local-http',
): string {
  return mcpServersJson(options, (opts) => {
    switch (httpStyle) {
      case 'serverUrl':
        return { serverUrl: opts.url, headers: authHeaders(opts) };
      case 'httpUrl':
        return { httpUrl: opts.url, headers: authHeaders(opts) };
      case 'streamable-http':
        return { type: 'streamable-http', url: opts.url, headers: authHeaders(opts) };
      case 'streamableHttp':
        return { type: 'streamableHttp', url: opts.url, headers: authHeaders(opts) };
      case 'type-http':
        return { type: 'http', url: opts.url, headers: authHeaders(opts) };
      case 'local-http':
        return { type: 'http', url: opts.url, headers: authHeaders(opts) };
      case 'url':
      default:
        return { url: opts.url, headers: authHeaders(opts) };
    }
  });
}

function renderClaudeDesktop(options: ClientConfigOptions): string {
  return mcpServersJson(options, () => {
    throw new Error('Claude Desktop uses custom connectors for remote HTTP servers; use --transport stdio or add the URL in Claude settings.');
  });
}

function renderClaudeCode(options: ClientConfigOptions): string {
  return mcpServersJson(options, (opts) => ({
    type: 'http',
    url: opts.url,
    headers: authHeaders(opts),
  }));
}

function renderVscode(options: ClientConfigOptions): string {
  const entry = options.transport === 'stdio'
    ? { type: 'stdio', ...stdioEntry(options) }
    : { type: 'http', url: options.url, headers: authHeaders(options) };
  return json({ servers: { [options.serverName]: entry } });
}

function renderOpencode(options: ClientConfigOptions): string {
  const entry = options.transport === 'stdio'
    ? { type: 'local', command: [options.command, ...options.args], ...(Object.keys(options.env).length > 0 ? { environment: options.env } : {}) }
    : { type: 'remote', url: options.url, headers: authHeaders(options), oauth: false };
  return json({ mcp: { servers: { [options.serverName]: entry } } });
}

function renderKilo(options: ClientConfigOptions): string {
  const entry = options.transport === 'stdio'
    ? { type: 'local', command: [options.command, ...options.args], ...(Object.keys(options.env).length > 0 ? { environment: options.env } : {}), enabled: true }
    : { type: 'remote', url: options.url, headers: authHeaders(options), oauth: false };
  return json({ mcp: { [options.serverName]: entry } });
}

function renderCrush(options: ClientConfigOptions): string {
  const entry = options.transport === 'stdio'
    ? { type: 'stdio', command: options.command, args: options.args, ...(Object.keys(options.env).length > 0 ? { env: options.env } : {}) }
    : { type: 'http', url: options.url, headers: authHeaders(options) };
  return json({ mcp: { [options.serverName]: entry } });
}

function renderZed(options: ClientConfigOptions): string {
  const entry = options.transport === 'stdio' ? stdioEntry(options) : { url: options.url, headers: authHeaders(options) };
  return json({ context_servers: { [options.serverName]: entry } });
}

function renderAmp(options: ClientConfigOptions): string {
  const entry = options.transport === 'stdio' ? stdioEntry(options) : { url: options.url, headers: authHeaders(options) };
  return json({ 'amp.mcpServers': { [options.serverName]: entry } });
}

function renderCodex(options: ClientConfigOptions): string {
  const section = `mcp_servers.${tomlKey(options.serverName)}`;
  if (options.transport === 'stdio') {
    const lines = [
      `[${section}]`,
      `command = ${tomlString(options.command)}`,
      `args = [${options.args.map(tomlString).join(', ')}]`,
    ];
    const envEntries = Object.entries(options.env);
    if (envEntries.length > 0) {
      lines.push('', `[${section}.env]`);
      for (const [key, value] of envEntries) lines.push(`${tomlKey(key)} = ${tomlString(value)}`);
    }
    return lines.join('\n') + '\n';
  }
  const lines = [`[${section}]`, `url = ${tomlString(options.url)}`];
  if (options.token) lines.push(`http_headers = { Authorization = ${tomlString(`Bearer ${options.token}`)} }`);
  return lines.join('\n') + '\n';
}

function renderContinue(options: ClientConfigOptions): string {
  if (options.transport === 'stdio') {
    return [
      `name: ${yamlString(options.serverName)}`,
      'version: 0.0.1',
      'schema: v1',
      'mcpServers:',
      `  - name: ${yamlString(options.serverName)}`,
      '    type: stdio',
      `    command: ${yamlString(options.command)}`,
      `    args: [${options.args.map(yamlString).join(', ')}]`,
      ...(Object.keys(options.env).length > 0
        ? ['    env:', ...Object.entries(options.env).map(([k, v]) => `      ${k}: ${yamlString(v)}`)]
        : []),
      '',
    ].join('\n');
  }
  return [
    `name: ${yamlString(options.serverName)}`,
    'version: 0.0.1',
    'schema: v1',
    'mcpServers:',
    `  - name: ${yamlString(options.serverName)}`,
    '    type: streamable-http',
    `    url: ${yamlString(options.url)}`,
    ...(options.token
      ? ['    requestOptions:', '      headers:', `        Authorization: ${yamlString(`Bearer ${options.token}`)}`]
      : []),
    '',
  ].join('\n');
}

function renderGoose(options: ClientConfigOptions): string {
  const lines = ['extensions:'];
  if (options.transport === 'stdio') {
    lines.push(
      `  ${options.serverName}:`,
      '    type: stdio',
      `    name: ${yamlString(options.serverName)}`,
      '    enabled: true',
      `    cmd: ${yamlString(options.command)}`,
      `    args: [${options.args.map(yamlString).join(', ')}]`,
      ...(Object.keys(options.env).length > 0
        ? ['    envs:', ...Object.entries(options.env).map(([k, v]) => `      ${k}: ${yamlString(v)}`)]
        : ['    envs: {}']),
      '',
    );
  } else {
    lines.push(
      `  ${options.serverName}:`,
      '    type: streamable_http',
      `    name: ${yamlString(options.serverName)}`,
      '    enabled: true',
      `    uri: ${yamlString(options.url)}`,
      ...(options.token
        ? ['    headers:', `      Authorization: ${yamlString(`Bearer ${options.token}`)}`]
        : ['    headers: {}']),
      '',
    );
  }
  return lines.join('\n');
}

function renderJetBrains(options: ClientConfigOptions): string {
  const entry = options.transport === 'stdio' ? stdioEntry(options) : { url: options.url, headers: authHeaders(options) };
  return json({ mcpServers: { [options.serverName]: entry } });
}

const claudeDesktopUserPath = (home: string, platform: NodeJS.Platform): string => {
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  if (platform === 'win32') return join(home, 'AppData', 'Roaming', 'Claude', 'claude_desktop_config.json');
  return join(home, '.config', 'Claude', 'claude_desktop_config.json');
};

export const CLIENT_DEFINITIONS: readonly ClientDefinition[] = [
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    format: 'json',
    transports: ['stdio'],
    defaultScope: 'user',
    userPath: claudeDesktopUserPath,
    rootPath: ['mcpServers'],
    docsUrl: 'https://modelcontextprotocol.io/quickstart/user',
    httpNote: 'Claude Desktop remote servers are added as Custom Connectors in Settings (URL + OAuth), not in claude_desktop_config.json.',
    render: renderClaudeDesktop,
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.mcp.json',
    userPath: (home) => join(home, '.claude.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://code.claude.com/docs/en/mcp',
    notes: 'Project .mcp.json is shared with the repo; user scope lives in ~/.claude.json. Remote entries require type:"http".',
    render: renderClaudeCode,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.cursor/mcp.json',
    userPath: (home) => join(home, '.cursor', 'mcp.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://cursor.com/docs/mcp',
    render: (o) => simpleMcpServers(o, 'url'),
  },
  {
    id: 'vscode',
    name: 'VS Code (Copilot / editor MCP)',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.vscode/mcp.json',
    rootPath: ['servers'],
    docsUrl: 'https://code.visualstudio.com/docs/agents/reference/mcp-configuration',
    notes: 'Uses the editor-managed "servers" format; for the portable native Copilot harness use the copilot-cli target (.mcp.json / ~/.copilot/mcp-config.json).',
    render: renderVscode,
  },
  {
    id: 'copilot-cli',
    name: 'GitHub Copilot CLI',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.mcp.json',
    userPath: (home) => join(home, '.copilot', 'mcp-config.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers',
    render: (o) => simpleMcpServers(o, 'local-http'),
  },
  {
    id: 'windsurf',
    name: 'Windsurf (Cascade / Devin)',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'user',
    userPath: (home) => join(home, '.config', 'devin', 'mcp_config.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://docs.windsurf.com/plugins/cascade/mcp',
    notes: 'Uses ~/.config/devin/mcp_config.json; older installs may read ~/.codeium/windsurf/mcp_config.json.',
    render: (o) => simpleMcpServers(o, 'serverUrl'),
  },
  {
    id: 'cline',
    name: 'Cline',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'user',
    userPath: (home) => join(home, '.cline', 'data', 'settings', 'cline_mcp_settings.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://docs.cline.bot/mcp/mcp-overview',
    notes: 'Remote entries use type:"streamableHttp" (omitting type defaults to legacy SSE).',
    render: (o) => simpleMcpServers(o, 'streamableHttp'),
  },
  {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    format: 'toml',
    transports: ['stdio', 'http'],
    defaultScope: 'user',
    projectPath: '.codex/config.toml',
    userPath: (home) => join(home, '.codex', 'config.toml'),
    docsUrl: 'https://developers.openai.com/codex/mcp',
    render: renderCodex,
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.gemini/settings.json',
    userPath: (home) => join(home, '.gemini', 'settings.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md',
    render: (o) => simpleMcpServers(o, 'httpUrl'),
  },
  {
    id: 'qwen',
    name: 'Qwen Code',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.qwen/settings.json',
    userPath: (home) => join(home, '.qwen', 'settings.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://qwenlm.github.io/qwen-code-docs/en/users/features/mcp',
    render: (o) => simpleMcpServers(o, 'httpUrl'),
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    format: 'jsonc',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: 'opencode.json',
    userPath: (home) => join(home, '.config', 'opencode', 'opencode.json'),
    rootPath: ['mcp', 'servers'],
    docsUrl: 'https://opencode.ai/docs/mcp-servers',
    notes: 'OpenCode V2 nests servers under mcp.servers; local command is an array and env lives in "environment".',
    render: renderOpencode,
  },
  {
    id: 'zed',
    name: 'Zed',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.zed/settings.json',
    userPath: (home) => join(home, '.config', 'zed', 'settings.json'),
    rootPath: ['context_servers'],
    docsUrl: 'https://zed.dev/docs/ai/mcp',
    render: renderZed,
  },
  {
    id: 'continue',
    name: 'Continue',
    format: 'yaml',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.continue/mcpServers/unified-google-mcp.yaml',
    userPath: (home) => join(home, '.continue', 'config.yaml'),
    standaloneYaml: true,
    docsUrl: 'https://docs.continue.dev/customize/deep-dives/mcp',
    notes: 'Project scope writes a standalone .continue/mcpServers/*.yaml file (auto-discovered).',
    render: renderContinue,
  },
  {
    id: 'junie',
    name: 'JetBrains Junie',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.junie/mcp/mcp.json',
    userPath: (home) => join(home, '.junie', 'mcp', 'mcp.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://junie.jetbrains.com/docs/junie-cli-mcp-configuration.html',
    notes: 'Remote entries use url + headers with no type field.',
    render: (o) => simpleMcpServers(o, 'url'),
  },
  {
    id: 'kiro',
    name: 'Kiro',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.kiro/settings/mcp.json',
    userPath: (home) => join(home, '.kiro', 'settings', 'mcp.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://kiro.dev/docs/mcp/configuration',
    render: (o) => simpleMcpServers(o, 'url'),
  },
  {
    id: 'roo',
    name: 'Roo Code',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.roo/mcp.json',
    rootPath: ['mcpServers'],
    docsUrl: 'https://docs.roocode.com/features/mcp/using-mcp-in-roo',
    render: (o) => simpleMcpServers(o, 'streamable-http'),
  },
  {
    id: 'kilocode',
    name: 'Kilo Code',
    format: 'jsonc',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: 'kilo.jsonc',
    userPath: (home) => join(home, '.config', 'kilo', 'kilo.jsonc'),
    rootPath: ['mcp'],
    docsUrl: 'https://kilocode.ai/docs/features/mcp/using-mcp-in-kilo-code',
    notes: 'Flat mcp map; command is an array and env is "environment".',
    render: renderKilo,
  },
  {
    id: 'goose',
    name: 'Goose (Block)',
    format: 'yaml',
    transports: ['stdio', 'http'],
    defaultScope: 'user',
    userPath: (home) => join(home, '.config', 'goose', 'config.yaml'),
    docsUrl: 'https://goose-docs.ai/docs/guides/config-files',
    notes: 'Global YAML config only; stdio uses cmd/args/envs, HTTP uses type streamable_http + uri.',
    render: renderGoose,
  },
  {
    id: 'crush',
    name: 'Crush (Charm)',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: 'crush.json',
    userPath: (home) => join(home, '.config', 'crush', 'crush.json'),
    rootPath: ['mcp'],
    docsUrl: 'https://github.com/charmbracelet/crush',
    render: renderCrush,
  },
  {
    id: 'warp',
    name: 'Warp',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.warp/.mcp.json',
    userPath: (home) => join(home, '.warp', '.mcp.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://docs.warp.dev/agent-platform/warps-agent/agent-context/mcp',
    render: (o) => simpleMcpServers(o, 'type-http'),
  },
  {
    id: 'factory-droid',
    name: 'Factory Droid',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.factory/mcp.json',
    userPath: (home) => join(home, '.factory', 'mcp.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://docs.factory.ai/cli/configuration/mcp',
    render: (o) => simpleMcpServers(o, 'url'),
  },
  {
    id: 'amazon-q',
    name: 'Amazon Q Developer CLI',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.amazonq/mcp.json',
    userPath: (home) => join(home, '.aws', 'amazonq', 'mcp.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://docs.aws.amazon.com/amazonq/latest/qdeveloper-ug/qdev-mcp.html',
    render: (o) => simpleMcpServers(o, 'url'),
  },
  {
    id: 'amp',
    name: 'Amp (Sourcegraph)',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.amp/settings.json',
    userPath: (home) => join(home, '.config', 'amp', 'settings.json'),
    rootPath: ['amp.mcpServers'],
    docsUrl: 'https://ampcode.com/docs/customize/mcp',
    render: renderAmp,
  },
  {
    id: 'trae',
    name: 'Trae',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'project',
    projectPath: '.trae/mcp.json',
    userPath: (home) => join(home, '.trae', 'mcp.json'),
    rootPath: ['mcpServers'],
    docsUrl: 'https://docs.trae.ai/ide/add-mcp-servers',
    render: (o) => simpleMcpServers(o, 'url'),
  },
  {
    id: 'jetbrains',
    name: 'JetBrains AI Assistant (UI snippet)',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'user',
    writeSupported: false,
    docsUrl: 'https://www.jetbrains.com/help/ai-assistant/mcp.html',
    notes: 'Paste into Settings | Tools | AI Assistant | Model Context Protocol (MCP). No documented on-disk config path.',
    render: renderJetBrains,
  },
  {
    id: 'generic',
    name: 'Generic MCP client (JSON snippet)',
    format: 'json',
    transports: ['stdio', 'http'],
    defaultScope: 'user',
    writeSupported: false,
    docsUrl: 'https://modelcontextprotocol.io/docs/concepts/transports',
    notes: 'Standard mcpServers JSON snippet for any MCP-capable client not listed above.',
    render: (o) => simpleMcpServers(o, 'type-http'),
  },
];

export function getClientDefinition(id: string): ClientDefinition | undefined {
  return CLIENT_DEFINITIONS.find((client) => client.id === id);
}

export function resolveClientConfigPath(
  definition: ClientDefinition,
  scope: ClientScope,
  options: { cwd?: string; home?: string; platform?: NodeJS.Platform; overridePath?: string } = {},
): string {
  if (options.overridePath) return options.overridePath;
  const cwd = options.cwd ?? process.cwd();
  const home = options.home ?? homedir();
  const platform = options.platform ?? process.platform;
  if (scope === 'project') {
    if (!definition.projectPath) {
      throw new Error(`Client "${definition.id}" has no project-level configuration file; use --scope user or --config <path>.`);
    }
    return join(cwd, definition.projectPath);
  }
  if (!definition.userPath) {
    throw new Error(`Client "${definition.id}" has no documented user-level configuration file; use --scope project or --config <path>.`);
  }
  return definition.userPath(home, platform);
}

/** JSONC comment stripper (handles // and block comments outside strings). */
export function stripJsonComments(source: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] ?? '';
    const next = source[i + 1] ?? '';
    if (lineComment) {
      if (ch === '\n') {
        lineComment = false;
        out += ch;
      }
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '/' && next === '/') {
      lineComment = true;
      i += 1;
    } else if (ch === '/' && next === '*') {
      blockComment = true;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

/** Merge a server entry into an existing JSON/JSONC object at rootPath. */
export function mergeJsonServerConfig(
  existingRaw: string | undefined,
  rootPath: string[],
  serverName: string,
  entry: unknown,
  options: { force?: boolean } = {},
): string {
  let parsed: Record<string, unknown> = {};
  if (existingRaw && existingRaw.trim().length > 0) {
    const candidate: unknown = JSON.parse(stripJsonComments(existingRaw));
    if (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate)) {
      throw new Error('Existing config file is not a JSON object; refusing to overwrite it.');
    }
    parsed = candidate as Record<string, unknown>;
  }
  let cursor: Record<string, unknown> = parsed;
  for (const segment of rootPath) {
    const next = cursor[segment];
    if (next === undefined) {
      const created: Record<string, unknown> = {};
      cursor[segment] = created;
      cursor = created;
    } else if (next !== null && typeof next === 'object' && !Array.isArray(next)) {
      cursor = next as Record<string, unknown>;
    } else {
      throw new Error(`Existing config key "${rootPath.join('.')}" is not an object; refusing to overwrite it.`);
    }
  }
  if (cursor[serverName] !== undefined && !options.force) {
    throw new Error(`Server "${serverName}" already exists in the config. Re-run with --force to replace that entry.`);
  }
  cursor[serverName] = entry;
  return JSON.stringify(parsed, null, 2) + '\n';
}

/** Extract the entry object for a JSON-style client definition. */
export function renderClientConfig(definition: ClientDefinition, options: ClientConfigOptions): string {
  if (!definition.transports.includes(options.transport)) {
    throw new Error(
      definition.httpNote ?? `Client "${definition.id}" does not support transport "${options.transport}".`,
    );
  }
  return definition.render(options);
}

export function clientEntryForMerge(definition: ClientDefinition, options: ClientConfigOptions): Record<string, unknown> {
  const rendered = renderClientConfig(definition, options);
  if (definition.format === 'json' || definition.format === 'jsonc') {
    const parsed = JSON.parse(rendered) as Record<string, unknown>;
    let cursor: Record<string, unknown> = parsed;
    for (const segment of definition.rootPath ?? []) {
      cursor = cursor[segment] as Record<string, unknown>;
    }
    return (cursor[options.serverName] ?? {}) as Record<string, unknown>;
  }
  throw new Error('clientEntryForMerge only supports JSON/JSONC clients.');
}
