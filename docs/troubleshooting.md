# Troubleshooting

Start with the built-in diagnostics:

```bash
npx -y unified-google-mcp@latest doctor
npx -y unified-google-mcp@latest doctor --json
npx -y unified-google-mcp@latest doctor --client cursor
npx -y unified-google-mcp@latest doctor --http-url http://127.0.0.1:8080
```

`doctor` never prints secret values and exits non-zero when a required check fails.

## Setup & client issues

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Client shows no server / tools | Wrong config path or format; client not restarted | Run `clients` and `setup --client <id> --print`, confirm the path and keys (VS Code uses `servers`, OpenCode V2 uses `mcp.servers`, Codex uses TOML `[mcp_servers.*]`), then fully restart/reload the client. |
| `npx` not found from GUI app | Minimal GUI PATH | Run `setup --client <id> --local --write` or install globally and set the command to `unified-google-mcp`. |
| Setup says server already exists | Existing entry and no `--force` | Re-run with `--force` (a `.bak` backup is created) or choose a different `--name`. |
| Project config rejected | Client requires folder trust | Trust the project in the client (Claude Code, Codex, Copilot CLI, Junie) or use `--scope user`. |
| Remote HTTP entry not recognised | Wrong remote key for client | See the remote key table in [docs/clients.md](clients.md#remote-key-differences-important-when-hand-editing); e.g. Windsurf uses `serverUrl`, Gemini/Qwen use `httpUrl`, Cursor/Junie omit `type`. |
| Claude Desktop ignores HTTP URL | Desktop file supports STDIO only | Add the URL as a Custom Connector in Claude settings, or use STDIO locally. |

## Node & configuration

| Error | Fix |
| --- | --- |
| `Node.js >=24` required | Install Node.js 24 LTS or 26 LTS; check `node --version`. |
| `GOOGLE_MCP_MASTER_KEY must be at least 16 characters` | Set a strong key (`openssl rand -base64 32`) in the client `env` or `.env`. |
| Environment validation errors (`ZodError`) | Run `doctor`; fix the named variable or compare with `.env.example`. |
| `--transport must be "stdio" or "http"` | Use `--transport stdio` or `--transport http`. |

## Authentication & tokens

| Error / symptom | Cause | Fix |
| --- | --- | --- |
| `AUTH_REQUIRED` / no stored OAuth account | Account not logged in, or explicit alias unknown | `npx -y unified-google-mcp@latest auth login --account <alias> --preset <preset>`; `auth list` to verify. Explicit non-`default` aliases never fall back to ADC. |
| `Corrupt encrypted token store` / decrypt error | Wrong `GOOGLE_MCP_MASTER_KEY` or corrupt file | Restore the correct master key; if lost, remove the old store and re-run `auth login`. |
| `invalid_grant` | Refresh token revoked/expired or replayed | Re-authenticate the account with `auth login`. |
| ADC not found | No service-account/ADC credentials | `gcloud auth application-default login` or set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account JSON path. |
| OAuth callback mismatch warning | `GOOGLE_OAUTH_REDIRECT_URI` differs from public URL | Set `GOOGLE_OAUTH_REDIRECT_URI=https://<host>/oauth/callback/google` and register that URI in Google Cloud Console. |
| HTTP OAuth login fails with CIMD/SSRF error | CIMD client URL resolves to private/loopback/reserved IP or localhost | Use a publicly resolvable HTTPS metadata URL; private/internal hosts are intentionally blocked. |

## Scopes & permissions

| Error | Cause | Fix |
| --- | --- | --- |
| `SCOPE_DENIED` | Stored token lacks the required Google scope | Re-authenticate with a preset that covers the API: `auth presets`; e.g. `everything-ro` for broad read, `gcp-platform-read`, `firebase-read`, or `--scopes` for custom. |
| Write tool returns `POLICY_DENIED` | `READ_ONLY=true` (default) or `ENABLED_TOOLS`/policy file blocks it | Restart with `--allow-writes` or `READ_ONLY=false` only if the user intends write access; review `MCP_POLICY_FILE` and `ENABLED_TOOLS`. |
| `CONFIRMATION_REQUIRED` | `destructive`/`external_send` (or confirm-tier) tool without approval | Show the action to the user; retry with `_confirm: true` only after explicit approval (or answer the elicitation form). |
| `tasks/cancel` returns `POLICY_DENIED` | `READ_ONLY=true` blocks task cancellation | Re-run with write mode if cancellation is required. |
| `google_maps_optimize_tours` returns `AUTH_REQUIRED`/401 | Route Optimization rejects API keys and needs OAuth `cloud-platform` | Login with a preset/scope including `https://www.googleapis.com/auth/cloud-platform`. |
| Static Maps / Street View fail with API key error | These legacy endpoints require the `key` query parameter | Set `GOOGLE_API_KEY`; the curated tools keep query-key auth for these two endpoints (Aerial View/Map Tiles/Isochrones use `X-Goog-Api-Key`). |
| `AUTH_REQUIRED` for Maps/Gemini/YouTube | `GOOGLE_API_KEY` (or dedicated key) missing | Set `GOOGLE_API_KEY` / `GOOGLE_GEMINI_API_KEY` in the client env. |

## Rate limits, caching & reliability

| Error | Cause | Fix |
| --- | --- | --- |
| HTTP `429 Too Many Requests` | Per-client budget `MCP_RATE_LIMIT_RPM` exceeded | Wait for `Retry-After`; raise the budget or set `MCP_RATE_LIMIT_RPM=0` only if appropriate. |
| HTTP `503 Rate limiter backend unavailable` | `MCP_RATE_LIMIT_BACKEND=upstash` backend unreachable/bad credentials | Check `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` and network; limiter fails closed by design. |
| `Circuit breaker open for service ...` | Repeated upstream failures tripped `MCP_CIRCUIT_BREAKER_FAILURES` | Wait for cooldown or investigate upstream errors; configure threshold/cooldown via env. |
| Repeated calls replay old result | `_idempotencyKey` reused | Use a fresh idempotency key for a new mutation. |
| Tool timeout | Upstream slow or `MCP_TOOL_TIMEOUT_MS` too low | Increase timeout for long operations; prefer streaming/task tools for long-running work. |
| Audit records missing | Process killed before flush or audit sink path unwritable | Check `MCP_AUDIT_SINK_PATH` permissions; graceful SIGTERM/SIGINT flushes buffered records. |

## HTTP, OAuth server & Docker

| Symptom | Fix |
| --- | --- |
| HTTP server won't start with OAuth enabled | Check `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_MCP_MASTER_KEY`, `MCP_HTTP_PUBLIC_URL`, `GOOGLE_OAUTH_REDIRECT_URI`, and `MCP_RATE_LIMIT_RPM` (must be >0 when OAuth server is enabled). |
| OAuth client registration rejected | Configure `MCP_HTTP_OAUTH_ALLOWED_REDIRECT_HOSTS`, signed statements (`MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS` + `MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS`), and keep redirect URIs HTTPS or loopback HTTP. |
| OAuth tokens invalid after restart | Set `MCP_HTTP_OAUTH_STATE_PATH` (file) or `MCP_HTTP_OAUTH_STATE_BACKEND=upstash|firestore` with the required credentials. |
| Multiple replicas share OAuth sessions inconsistently | `OAuthAuthorizationServer` keeps live clients/tokens in process memory; use sticky sessions or a shared state backend, and note distributed adapters persist snapshots rather than synchronising every in-memory mutation. Shared rate limiting works across replicas via `MCP_RATE_LIMIT_BACKEND=upstash`. |
| Docker healthcheck fails with custom `PORT` | The image honours `${PORT:-8080}` in `HEALTHCHECK`; ensure `/app/.data` is writable by the non-root `mcp` user when mounting volumes and check `docker logs`. |
| `/readyz` fails | Token-store path inaccessible/not writable; verify `.data` permissions or mount. |

## MCP protocol & streaming

| Symptom | Fix |
| --- | --- |
| Client sees garbled output / JSON-RPC parse errors on STDIO | Logs must stay on stderr. Run `npx -y unified-google-mcp@latest` manually and ensure nothing writes to stdout; do not wrap the server in a script that logs to stdout. |
| `MCP_DEFERRED_TOOLS=true` but tool not found | Use `google_meta_search_tools` → `google_meta_get_tool_schema` → `google_meta_invoke_tool`; only the meta surface is registered directly. |
| Streaming tool returns no live chunks | Client must pass `_stream: true`; chunks arrive on `notifications/message` and `google/tool_chunk`, with the aggregated result still returned. |
| Resource read fails with `AUTH_REQUIRED`/`SCOPE_DENIED` | Resources call underlying read tools; authenticate and grant the relevant scopes first. |

## Discovery manifest

| Symptom | Fix |
| --- | --- |
| `discovery manifest validate` fails | Copy `config/discovery-approved.json` into your working directory and fix the reported schema issues; `npx` uses the bundled manifest automatically for read-only `list`/`validate`. |
| `discovery manifest add` says no writable manifest | Run from a checkout/cwd containing `config/discovery-approved.json` (mutating commands never write inside `node_modules`). |
| Generated Discovery tool not registered | Verify the manifest entry was added, the API/version is valid, and `ENABLED_MODULES`/`READ_ONLY` allow its risk level and tier. |

Still stuck? Run `npx -y unified-google-mcp@latest doctor --json` and include the output (it contains no secrets) plus the exact error when reporting an issue.
