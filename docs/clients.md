# Client Configuration (Coding Agents & MCP Clients)

`unified-google-mcp` speaks standard MCP over **STDIO** (local) and **Streamable HTTP** (remote/self-hosted). The `setup` CLI generates the right config shape and path for each client so you do not have to remember format differences.

## Quick commands

```bash
# List every supported client with paths and transports
npx -y unified-google-mcp@latest clients
npx -y unified-google-mcp@latest clients --json

# Generate / write config (reads .env and process env)
npx -y unified-google-mcp@latest setup --client claude-code --write
npx -y unified-google-mcp@latest setup --client codex --transport http --print
npx -y unified-google-mcp@latest setup --client cursor --local --print
npx -y unified-google-mcp@latest setup --client vscode --no-secrets --print

# Verify environment + optional client config / HTTP health
npx -y unified-google-mcp@latest doctor --client cursor
npx -y unified-google-mcp@latest doctor --http-url http://127.0.0.1:8080 --json
```

`setup` writes only with `--write`; by default it prints the snippet and target path. `--write` merges into existing JSON/JSONC configs, preserves sibling entries, refuses to overwrite an existing server entry unless `--force` is passed, saves a `.bak` backup, and writes files with mode `0600`. Generated stdio configs may contain credentials — use `--no-secrets` for placeholders or keep real config files out of version control.

## Supported clients

| Client | Setup ID | Format | Project path | User path | Transports | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Claude Desktop | `claude-desktop` | JSON | — | macOS `~/Library/Application Support/Claude/claude_desktop_config.json`; Windows `%APPDATA%\Claude\claude_desktop_config.json`; Linux `~/.config/Claude/claude_desktop_config.json` | stdio | Remote HTTP servers are added as **Custom Connectors** in Claude settings (URL + OAuth), not in this file. |
| Claude Code | `claude-code` | JSON | `.mcp.json` | `~/.claude.json` | stdio/http | Remote entries require `"type":"http"`; project files are trust-gated. |
| Cursor | `cursor` | JSON | `.cursor/mcp.json` | `~/.cursor/mcp.json` | stdio/http | Remote entries use `url` + `headers`; supports `${env:VAR}` interpolation and `envFile`. |
| VS Code (editor MCP) | `vscode` | JSON | `.vscode/mcp.json` | profile `mcp.json` (editor-managed) | stdio/http | Uses top-level `"servers"` and `type:"stdio"` / `type:"http"`. Editor-managed format is deprecated in favour of the native Copilot harness (use `copilot-cli` for portable `mcpServers`). |
| GitHub Copilot CLI | `copilot-cli` | JSON | `.mcp.json` | `~/.copilot/mcp-config.json` | stdio/http | Uses `mcpServers`; `type:"local"` for stdio, `type:"http"` for remote; supports `${VAR}`. |
| Windsurf (Cascade / Devin) | `windsurf` | JSON | — | `~/.config/devin/mcp_config.json` (legacy `~/.codeium/windsurf/mcp_config.json`) | stdio/http | Remote entries use `serverUrl` (or `url`) + `headers`. Global only. |
| Cline | `cline` | JSON | — | `~/.cline/data/settings/cline_mcp_settings.json` (CLI) or VS Code globalStorage `cline_mcp_settings.json` | stdio/http | Remote entries use `"type":"streamableHttp"` (omitting `type` defaults to legacy SSE). |
| OpenAI Codex CLI | `codex` | TOML | `.codex/config.toml` (trusted projects) | `~/.codex/config.toml` | stdio/http | Sections `[mcp_servers.<name>]`; stdio uses `command`/`args`/`env`; remote uses `url` + `http_headers`. |
| Gemini CLI | `gemini-cli` | JSON | `.gemini/settings.json` | `~/.gemini/settings.json` | stdio/http | Remote entries use `httpUrl` + `headers`; `url` is legacy SSE. |
| Qwen Code | `qwen` | JSON | `.qwen/settings.json` | `~/.qwen/settings.json` | stdio/http | Mirrors Gemini CLI (`httpUrl` + `headers`). |
| OpenCode | `opencode` | JSONC | `opencode.json(c)` | `~/.config/opencode/opencode.json(c)` | stdio/http | V2 nests servers under `mcp.servers.<name>`; stdio uses `type:"local"` with a `command` array + `environment`; remote uses `type:"remote"` + `oauth:false` for bearer auth. |
| Zed | `zed` | JSON | `.zed/settings.json` | `~/.config/zed/settings.json` | stdio/http | Uses top-level `context_servers`; remote entries use `url` + `headers`. |
| Continue | `continue` | YAML | `.continue/mcpServers/<name>.yaml` (standalone) | `~/.continue/config.yaml` | stdio/http | `mcpServers` is a YAML list; project scope writes a standalone auto-discovered file. |
| JetBrains Junie | `junie` | JSON | `.junie/mcp/mcp.json` | `~/.junie/mcp/mcp.json` | stdio/http | Remote entries use `url` + `headers` with **no** `type` field. |
| Kiro | `kiro` | JSON | `.kiro/settings/mcp.json` | `~/.kiro/settings/mcp.json` | stdio/http | `mcpServers`; `${VAR}` expansion must be allow-listed in Kiro. |
| Roo Code | `roo` | JSON | `.roo/mcp.json` | VS Code globalStorage `mcp_settings.json` | stdio/http | Remote entries require `type:"streamable-http"` or `"sse"`. |
| Kilo Code | `kilocode` | JSONC | `kilo.jsonc` / `.kilo/kilo.jsonc` | `~/.config/kilo/kilo.jsonc` | stdio/http | Flat `mcp` map; `command` is an array, env is `environment`, remote uses `type:"remote"`. |
| Goose (Block) | `goose` | YAML | — | `~/.config/goose/config.yaml` | stdio/http | Global YAML `extensions`; stdio uses `cmd`/`args`/`envs`; remote uses `type: streamable_http` + `uri`. |
| Crush (Charm) | `crush` | JSON | `crush.json` | `~/.config/crush/crush.json` | stdio/http | Flat `mcp` map; stdio `type:"stdio"`, remote `type:"http"`. |
| Warp | `warp` | JSON | `.warp/.mcp.json` | `~/.warp/.mcp.json` | stdio/http | Standard `mcpServers` shape. |
| Factory Droid | `factory-droid` | JSON | `.factory/mcp.json` | `~/.factory/mcp.json` | stdio/http | Standard `mcpServers` shape. |
| Amazon Q Developer CLI | `amazon-q` | JSON | `.amazonq/mcp.json` | `~/.aws/amazonq/mcp.json` | stdio/http | Standard `mcpServers` shape; newer versions also support `cli-agents/*.json`. |
| Amp (Sourcegraph) | `amp` | JSON | `.amp/settings.json` | `~/.config/amp/settings.json` | stdio/http | Entries live under top-level `"amp.mcpServers"`. |
| Trae | `trae` | JSON | `.trae/mcp.json` | `~/.trae/mcp.json` | stdio/http | Standard `mcpServers` shape (global path community-documented). |
| JetBrains AI Assistant | `jetbrains` | JSON snippet | — | — | stdio/http | Paste into **Settings → Tools → AI Assistant → Model Context Protocol (MCP)**. No documented on-disk path. |
| Generic MCP client | `generic` | JSON snippet | — | — | stdio/http | Standard `mcpServers` JSON; adjust remote key names for your client. |

Copy-ready examples live in [`examples/`](../examples/README.md). Formats and paths were verified against official client documentation in December 2026; client formats change occasionally — run `setup --print` and check your client's docs if a client updates its schema.

## Client-specific notes

### STDIO vs Streamable HTTP

- **STDIO** is the default for local agents. `setup` generates `npx -y unified-google-mcp@<version>` (or `node <entry>` with `--local`) and passes credentials in `env`/`environment`/`envs` (per client format).
- **Streamable HTTP** requires a running server (`npx -y unified-google-mcp@latest --transport http --host 127.0.0.1 --port 8080`) and either a static bearer token (`MCP_HTTP_BEARER_TOKEN` / `MCP_HTTP_BEARER_TOKENS`) or the built-in OAuth 2.1 authorization server (`MCP_HTTP_OAUTH_SERVER_ENABLED=true`). The endpoint is `http://<host>:<port>/mcp`; `setup --transport http` emits the client-specific key (`url`, `type:"http"`, `serverUrl`, `httpUrl`, `httpUrl`+`headers`, etc.) and `Authorization: Bearer <token>` header.

### Remote key differences (important when hand-editing)

| Client family | Remote entry shape |
| --- | --- |
| Claude Code, VS Code, Copilot CLI, Warp, Roo | `{"type":"http","url":"...","headers":{...}}` |
| Cursor, Junie, Kiro, Zed, Trae, Factory Droid, Amazon Q | `{"url":"...","headers":{...}}` (no `type`) |
| Windsurf | `{"serverUrl":"...","headers":{...}}` |
| Cline | `{"type":"streamableHttp","url":"...","headers":{...}}` |
| Gemini CLI, Qwen | `{"httpUrl":"...","headers":{...}}` |
| OpenCode | `{"type":"remote","url":"...","headers":{...},"oauth":false}` |
| Kilo Code | `{"type":"remote","url":"...","headers":{...},"oauth":false}` |
| Codex | `url = "..."` + `http_headers = { Authorization = "Bearer ..." }` in TOML |
| Continue | `type: streamable-http`, `url:`, `requestOptions.headers.Authorization` |
| Goose | `type: streamable_http`, `uri:`, `headers` |
| Crush | `{"type":"http","url":"...","headers":{...}}` |

### Environment variable interpolation

`setup --write` embeds the values available from `.env`/process env (or placeholders with `--no-secrets`). If you prefer references to environment variables, use each client's syntax:

- Claude Code, Copilot CLI, Kiro, Warp: `${VAR}` (and `${VAR:-default}` in Claude Code)
- Cursor, Windsurf, Roo, VS Code editor: `${env:VAR}`
- OpenCode, Kilo Code: `{env:VAR}`
- Gemini CLI, Qwen: `$VAR` / `${VAR}` inside `env` values
- Continue: `${{ secrets.VAR }}`
- Codex: `env_vars = ["VAR"]` / `bearer_token_env_var = "VAR"` (preferred over literal `http_headers`)
- Claude Desktop, Zed, Junie, Cline, Goose, Crush, Trae, Amp: literal values (keep files private)

### Client caveats

- **Claude Desktop** has no remote HTTP config in `claude_desktop_config.json`; add a Custom Connector with the URL `https://your-host/mcp` (OAuth) or use a local STDIO proxy.
- **VS Code** has two formats in 2026: the editor-managed `.vscode/mcp.json` (`servers` + `type`) and the portable native Copilot harness (`mcpServers` in `~/.copilot/mcp-config.json` or `.mcp.json`). Use `vscode` or `copilot-cli` accordingly.
- **Windsurf** is migrating its config directory from `~/.codeium/windsurf/` to `~/.config/devin/`; `setup` targets the new path.
- **OpenCode V2** nests servers under `mcp.servers`; older V1 configs used a flat `mcp` map.
- **Continue** project scope writes `.continue/mcpServers/unified-google-mcp.yaml`; for `~/.continue/config.yaml` (user scope), paste the printed list entry manually.
- **Goose** uses global YAML only and does not support SSE; use `streamable_http`.
- **JetBrains AI Assistant** is configured through the IDE UI; `setup` prints a paste-ready JSON snippet. **Junie** uses a file and omits `type` for remote entries.
- **Codex project scope** (`.codex/config.toml`) only applies in trusted projects.
- **Project configs** may be committed and shared, but they must not contain real secrets — use `--no-secrets` plus environment references, or keep credentials in user scope.

## Manual generic config

```json
{
  "mcpServers": {
    "google-ecosystem": {
      "command": "npx",
      "args": ["-y", "unified-google-mcp@latest"],
      "env": {
        "GOOGLE_MCP_MASTER_KEY": "<GOOGLE_MCP_MASTER_KEY>",
        "GOOGLE_OAUTH_CLIENT_ID": "<GOOGLE_OAUTH_CLIENT_ID>",
        "GOOGLE_OAUTH_CLIENT_SECRET": "<GOOGLE_OAUTH_CLIENT_SECRET>",
        "GOOGLE_API_KEY": "<GOOGLE_API_KEY>",
        "READ_ONLY": "true",
        "REQUIRE_CONFIRMATION": "true"
      }
    }
  }
}
```

If your client cannot launch `npx` (for example some GUI apps with a minimal PATH), use `--local` to emit an absolute `node` command pointing at the installed `dist/index.js`, or install globally with `npm install -g unified-google-mcp` and use `unified-google-mcp` as the command.

See [Troubleshooting](troubleshooting.md) if a client does not show the server or tools.
