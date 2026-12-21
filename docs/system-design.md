# System Design & Module Contracts

## 1. Proposed Directory Structure

```text
.
├── .github/workflows/ci.yml
├── docs/                          # Requirements, architecture, roadmap, guides
├── config/                        # Declarative example configs & approved discovery manifests
├── src/
│   ├── index.ts                   # Entrypoint selector (stdio / http / cli)
│   ├── config/                    # Env + JSON config loader & Zod schema
│   ├── logging/                   # Pino structured logger with redaction rules
│   ├── server/                    # MCP v2 server assembly (create-server, meta module)
│   ├── transport/                 # stdio runner & node:http Streamable HTTP runner
│   ├── registry/                  # Unified Tool Registry, tiers, namespaces
│   ├── engine/                    # Execution Engine, retry, rate limit, error normalisation, streaming chunk reporter
│   ├── security/                  # Policy enforcement, confirmation guard, prompt-injection helpers
│   ├── auth/                      # OAuth 2.0 PKCE, multi-account manager, CredentialProvider, TokenStore, OAuth 2.1 authorization server (RFC 8414/7591/7592/6749+PKCE/7009)
│   ├── integrations/
│   │   ├── types.ts               # IntegrationModule & ToolDefinition contracts
│   │   ├── mcp-proxy/             # Official Google remote MCP client adapter
│   │   ├── workspace/             # gmail, drive, docs-sheets-calendar, extended (Slides/Tasks/Chat/People/Forms), keep, meet, script, groups
│   │   ├── cloud/                 # gcp (Storage/BigQuery/Logging), gcp-extended (Platform), gcp-suite (Functions/Scheduler/Tasks/KMS/GKE/Artifact Registry/Build/DNS/Spanner/Bigtable/Vertex), gcp-ops, cloud-ai, cloud-extras, documentai, vertex-jobs, cloud-trace
│   │   ├── firebase/              # management, firestore, rtdb, auth, remoteconfig, messaging, hosting, rules, appdistribution
│   │   ├── maps/                  # Maps, Places, Routes, Geocoding
│   │   ├── media/                 # YouTube Data API v3
│   │   ├── ai/                    # Gemini API (Interactions, API key)
│   │   ├── services/              # Translate, Programmable Search, Books
│   │   └── developer/             # Developer Knowledge MCP proxy
│   ├── discovery/                 # Discovery v1 fetcher, parser, schema generator, approval store
│   ├── workflows/                 # workspace-report + cloud-inventory cross-service workflows
│   └── cli/                       # Auth, presets, and account commands
├── test/                          # Unit, protocol, security, and mocked integration suites
├── scripts/                       # smoke-stdio, smoke-http, count-modes
├── examples/                       # Claude Desktop / VS Code / Cursor client configs
├── .env.example
├── .nvmrc
├── Dockerfile
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

## 2. Core Contracts (TypeScript Design Signatures)

- **`IntegrationModule`**: Declares `id`, `category`, `displayName`, `mode` (`official_mcp` | `direct_rest` | `hybrid` | `generated`), `requiredScopes`, `tools`, `healthCheck()`, and `register(context)`.
- **`ToolDefinition<TInput, TOutput>`**: Declares:
  - `name`: `google_<service>_<action>` (snake_case, max 64 chars).
  - `description`: AI-friendly summary including side effects and required confirmations.
  - `inputSchema` / `outputSchema`: Zod v4 schemas.
  - `requiredScopes`: string array mapped to Google OAuth scopes.
  - `riskLevel`: `'read' | 'write' | 'destructive' | 'external_send'`.
  - `tier`: `'core' | 'extended' | 'generated'`.
  - `handler(input, ctx)`: returns normalised output or structured `McpToolError`.
- **`CredentialProvider`**: Resolves authenticated `OAuth2Client`, bearer token, or IAM headers for a given `(accountId, requiredScopes)`.
- **`TokenStore`**: `get(accountId)`, `set(accountId, bundle)`, `delete(accountId)`, `listAccounts()` — implemented by `EncryptedFileTokenStore` in v1.
- **`ExecutionContext`**: Provides `accountId`, `requestId`, `abortSignal`, `logger` (child Pino logger with redaction), `confirmed` boolean, and `credentials`.

## 3. Error Normalisation

All upstream errors (Google REST `GaxiosError`, official MCP RPC errors, network timeouts, rate limits) are mapped into a consistent envelope:

| Category | HTTP / Upstream Source | Retryable | Returned Code |
| --- | --- | --- | --- |
| Auth missing / revoked | `401` / `invalid_grant` | No | `AUTH_REQUIRED` |
| Missing scope / IAM | `403` `insufficientPermissions` | No | `SCOPE_DENIED` |
| Quota / Rate limit | `429` / `userRateLimitExceeded` | Yes (exp backoff + jitter) | `RATE_LIMITED` |
| Invalid input | Zod failure / `400` | No | `INVALID_ARGUMENT` |
| Not found | `404` | No | `NOT_FOUND` |
| Upstream transient | `500`–`504` | Yes (bounded) | `UPSTREAM_ERROR` |
| Policy / Confirmation | Guard refusal | No | `CONFIRMATION_REQUIRED` / `POLICY_DENIED` |

## 4. Transport Design (Zero Framework)

- **STDIO mode (`src/transport/stdio.ts`):** Uses `serveStdio()` from `@modelcontextprotocol/server`. Logs strictly to `stderr` (never `stdout`, which carries JSON-RPC frames).
- **HTTP mode (`src/transport/http.ts`):** Uses `node:http` `createServer()` with `@modelcontextprotocol/node` adapting incoming requests to `createMcpHandler()`. Exposes only `/mcp` (Streamable HTTP) and `/healthz` (returning service status + `process.version` without secrets). Includes request body size caps, strict `Host`/`Origin` checks, optional Bearer API token / OAuth verification for remote clients, and graceful `SIGTERM`/`SIGINT` shutdown.
