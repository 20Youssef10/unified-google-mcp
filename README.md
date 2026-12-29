# Unified Google Ecosystem MCP Server

A modular, zero-framework TypeScript platform exposing **Google Workspace (20 services), Google Cloud Platform (28 modules), Firebase (10 modules), Maps Platform, YouTube, Gemini, Vertex AI, Cloud AI (Vision/Speech/TTS/NL/Document AI), Cloud Trace, Analytics (GA4 + Search Console), Translate, Programmable Search, Books, Admin SDK & Vault, Developer Knowledge, non-Discovery Google Platforms (Photos Picker, Maps Route Optimization/Aerial View/Map Tiles/Static/Isochrones, Model Armor, Cloud Quotas, Google Ads v26), official remote MCP proxying, and approval-gated Discovery APIs** through a single **Model Context Protocol (MCP) v2** interface — **661 curated tools across 81 modules** (1120 exposed in the default READ_ONLY posture — 277 read-only curated + 843 read-only Discovery; **2133 total registered with write-enabled and every opt-in enabled = 661 curated + the 1472 approval-gated Discovery tools** (default write-enabled is 2124 — the 9 Cloud secret/IAM-key and Crashlytics opt-in tools stay off until explicitly enabled)). Billable generative/speech/vision/OCR/BigQuery-query calls are classified `write` so READ_ONLY never incurs spend (H-03). Programmable Search, Cloud Translation and YouTube comment listing are also `write` (M-06, H-10) because their APIs accept only write-capable/sensitive scopes or bill per use; the four generic `batchUpdate` tools are `destructive` (H-14).

## Key Characteristics
- **Full MCP protocol surface:** tools **+ resources & resource templates** (Gmail threads, Drive files, Firestore documents, GCS objects, calendar-scoped events...), **prompts** (8 recipes incl. log-based alerting and cross-service audit digests, with argument autocompletion), **logging** stream, **progress notifications** for long-running calls, **resource subscriptions**, `listChanged` notifications, **MCP Tasks extension** (`io.modelcontextprotocol/tasks`: `tasks/list`/`get`/`cancel`/`result` plus the `google_task_*` tools for Vertex batch prediction and tuning LROs), **streaming tool results** (`_stream: true` delivers each generation chunk live on the legacy `notifications/message` channel **and** the non-deprecated `google/tool_chunk` vendor notification while the aggregated result is still returned), **`outputSchema` declarations** on every tool, **W3C `traceparent` capture** into audit logs, and **elicitation-based interactive confirmation** (with `_confirm` fallback). Built on `@modelcontextprotocol/server@2.6.0` implementing the `2026-07-28` spec with legacy `2025-11-25` fallback, over **STDIO** (local) and **Streamable HTTP** (self-hosted).
- **Progressive tool discovery:** `google_meta_search_tools` (keyword catalogue search), `google_meta_get_tool_schema` (exact input schema on demand) and `google_meta_invoke_tool` (policy-gated invocation by name) keep the context window small; with `MCP_DEFERRED_TOOLS=true` only the meta surface is exposed over MCP while all 661 curated tools stay reachable through the facade.
- **Zero HTTP Framework:** Node.js built-in `node:http` + `@modelcontextprotocol/node` (`2.1.3`).
- **Node.js 24 LTS or 26 LTS (`>=24` enforced in `package.json`):** CI and Docker pin 26.15.1 (includes the CVE-2026-143945 security patch).
- **Full-stack Google coverage:** Workspace (Gmail + filters/vacation/send-as, Drive + permissions/comments/revisions, Docs/Sheets/Slides batchUpdate editing, Calendar RSVP/ACL/calendar CRUD, Tasks full CRUD, Chat spaces/messages, People contact CRUD, Forms batchUpdate/watches, Keep updates, Meet transcript detail, Apps Script execution & project editing, Groups CRUD, Admin SDK Directory/Reports, Vault, Classroom + coursework/submission grading), Cloud (Storage bucket CRUD, BigQuery dataset/table/job management, Logging sinks/metrics, Monitoring time-series + alert policies, IAM policy read/set, Compute start/stop, Cloud Run scaling, Scheduler triggering, Cloud Tasks enqueue, Cloud Build, GKE node pools, Cloud DNS record changes, Vertex AI streaming/embeddings/batch prediction/tuning, Cloud Trace span queries + ingestion, Document AI processing + batch pipelines, Vision, Speech, Text-to-Speech, Natural Language, Error Reporting, Profiler, AlloyDB, Memorystore, VPC/firewall/LB/Armor inventory, Dataflow, Dataproc, Composer), and **Firebase** (Firestore update/batchWrite/aggregation/indexes, Rules publishing, Hosting channels, FCM multicast, project linking).
- **Official remote MCP proxy:** a generic bridge to Google's managed MCP servers — 95 global endpoints (Workspace GA product servers plus BigQuery, Storage, Run, Compute, Firestore, Bigtable, Cloud SQL, Trace, Error Reporting, AlloyDB and more) plus allowlisted regional endpoint templates resolved with an explicit `region` (`google_proxy_list_servers` / `google_proxy_list_tools` / `google_proxy_call_tool`).
- **Hybrid Integration Layer:** official remote MCP servers + curated direct REST adapters (`googleapis@191.0.0`) + approval-gated Discovery API `v1` tool generation with an inspection/caching engine and CLI.
- **Security First:** multi-account OAuth 2.0 + PKCE, AES-256-GCM encrypted token storage, ADC/service-account fallback, **per-user multi-token HTTP auth with RFC 9728 resource metadata discovery**, **a full OAuth 2.1 authorization server for HTTP deployments** (RFC 8414 metadata, **CIMD client-metadata onboarding incl. signed RS256/ES256 software statements** + RFC 7591/7592 dynamic registration as the deprecated legacy path, authorization-code + PKCE relayed to Google, refresh tokens, RFC 7009 revocation, and **persistable state via `MCP_HTTP_OAUTH_STATE_PATH`** — `MCP_HTTP_OAUTH_SERVER_ENABLED`), per-client rate limiting, **scoped read-response caching with 30-day Workspace data clamp and revocation/disconnect purge hooks** (Workspace 2027 external-agent rules), `ENABLED_MODULES` **and `ENABLED_TOOLS` allowlists**, strict read/write separation, confirmation gates (elicitation or `_confirm`, including a `confirm` tier for high-blast-radius writes), untrusted-content marking, redacted Pino audit logs.

## Coverage

| Family | Services | Highlights |
| --- | --- | --- |
| Workspace | Gmail, Drive, Docs, Sheets, Calendar, Slides, Tasks, Chat, People, Forms, Keep, Meet, Apps Script, Google Groups, Admin SDK, Vault, Classroom | mail search/read/reply/labels + **filters, vacation responder, send-as, forwarding, batch label/trash**; Drive upload/download/share + **permissions, comments/replies, revisions, shared drives, move/rename**; Docs/Sheets/Slides **batchUpdate editing** (formatting, find-replace, tables, sheets CRUD, slide CRUD + notes); Calendar CRUD + **RSVP, ACLs, calendars, colors, recurring instances**; Tasks CRUD + **move/reorder + task list CRUD**; Chat **spaces, edits, threads**; People **contact CRUD + contact groups**; Forms **batchUpdate + watches**; Keep updates/archive; Meet **transcript/participant detail**; Apps Script **run + project/deployment editing**; Groups **create/delete + membership**; Admin Directory users/OUs/groups, audit activities, usage reports; Vault matters/exports; Classroom courses/coursework + **coursework create/update, student submissions, grading, returning** |
| Cloud | Storage, BigQuery, Logging, Pub/Sub, Run, Compute, IAM, Secret Manager, Firestore, Monitoring, Cloud SQL, Billing, Service Usage + Functions, Scheduler, Tasks, KMS, GKE, Artifact Registry, Build, DNS, Spanner, Bigtable, Vertex + Ops suite (Error Reporting, Profiler, AlloyDB, Memorystore, VPC/Firewall/LB/Armor, Dataflow, Dataproc, Composer, Cloud Trace) + Cloud AI (Vision, NL, Speech, TTS, Document AI) | bucket/object CRUD + copy + IAM; **dataset/table lifecycle, job status/cancel, SQL query**; log queries + **sinks, log-based metrics**; **time-series queries, alert policy create/delete**; **project IAM get/set (etag-guarded)**; instance start/stop; **Cloud Run scaling**; Scheduler triggering; Cloud Tasks enqueue; **Cloud Build trigger**; GKE node pools + resize; **DNS record changes**; Vertex AI **streaming generation + embeddings + batch prediction + supervised tuning jobs**; **Cloud Trace span queries + span ingestion**; Vision OCR/labels/landmarks; sentiment/entity analysis; transcription; TTS; **Document AI processors, inline processing + batch pipelines** |
| Firebase | Management, Firestore, RTDB, Auth admin, Remote Config, FCM, Hosting, Rules, App Distribution | + **document patch, batchWrite, aggregation queries, index inventory**; **Rules ruleset source create/get + release**; Hosting channels; **FCM multicast (≤50 tokens)**; **GCP project linking (addFirebase)** |
| Maps | Geocoding, Routes, Places + **Street View metadata, Weather, Air Quality, Pollen** | + panorama metadata, current conditions, pollen forecast |
| Media | YouTube Data API v3 | + **playlist create/append, comments, playlist item removal** |
| AI | Gemini API + Vertex AI | + **server-streamed generation (SSE aggregated, live `_stream` chunk events), token counting, Files API inventory, image generation**; Vertex streaming + embeddings + **batch prediction + tuning** |
| Analytics | GA4 Data + Admin, Search Console | run_report (dimensions/metrics/filters), account/property inventory; sites list, search analytics query |
| Services | Translate (v2 + v3 glossaries), Programmable Search, Books | + glossary create/list/get/delete |
| Developer | Developer Knowledge MCP + **official remote MCP proxy (95 global endpoints + allowlisted regional templates incl. AlloyDB, Agent Registry, API Keys, Cloud Billing, Cloud SQL, Vertex toolsets)** | search_documents/get_documents/answer_query; generic proxy discovery/invocation with optional `region` |
| Meta/Workflow | health, module/tool listing, **tool search/schema/invoke facade, MCP tasks**, Discovery inspection, Workflow | workspace digest, meeting brief, cloud inventory sweeps; **`google_task_get`/`google_task_list`/`google_task_cancel`** |

An **approval-gated Discovery engine** generates tools for any of Google's ~300 REST APIs from `config/discovery-approved.json` — **1472 approved entries ship by default** (843 read-only, 513 write, 116 destructive confirmation-gated; the read-only 843 are registered in `READ_ONLY=true`), managed through the `discovery` CLI with on-disk document caching.

## Quick Start

### From npm (recommended, no clone required)
```bash
# Inspect the CLI, version and supported coding agents / MCP clients
npx -y unified-google-mcp@latest --version
npx -y unified-google-mcp@latest --help
npx -y unified-google-mcp@latest clients

# Generate/write config for your client (reads .env + process env; --write uses mode 0600)
npx -y unified-google-mcp@latest setup --client cursor --write
npx -y unified-google-mcp@latest setup --client claude-code --transport http --print

# Authenticate (Google OAuth Desktop client; or use ADC / GOOGLE_API_KEY instead)
GOOGLE_MCP_MASTER_KEY="..." GOOGLE_OAUTH_CLIENT_ID="..." GOOGLE_OAUTH_CLIENT_SECRET="..." \
  npx -y unified-google-mcp@latest auth login --preset workspace-read --account default

# Diagnose Node, config, credentials, token store and optional HTTP health
npx -y unified-google-mcp@latest doctor

# Run over STDIO (default; what MCP clients launch) or Streamable HTTP
npx -y unified-google-mcp@latest
npx -y unified-google-mcp@latest --transport http --host 127.0.0.1 --port 8080
```
The npm package ships `config/discovery-approved.json` inside the package and falls back to the bundled manifest when run outside a source checkout (e.g. `npx` or global install), so `npx` works without cloning the repository. `setup` supports Claude Desktop/Code, Cursor, VS Code, Copilot CLI, Windsurf, Cline, Codex, Gemini CLI, Qwen, OpenCode, Zed, Continue, Junie, Kiro, Roo, Kilo Code, Goose, Crush, Warp, Factory Droid, Amazon Q, Amp, Trae, JetBrains and a generic MCP client — see [Client Configuration](docs/clients.md) and [Quick Start](docs/quickstart.md).

### From source
```bash
cp .env.example .env
# Populate GOOGLE_MCP_MASTER_KEY, OAuth credentials, and (for HTTP) bearer tokens
npm ci
npm run build
npm test

# Authenticate an account (local PKCE loopback flow)
npm run auth -- login --account work --preset workspace-read

# Run locally over STDIO
npm run start:stdio

# Run self-hosted over Streamable HTTP
npm run start:http
```

### Authenticating
```bash
npx -y unified-google-mcp@latest auth presets                     # list scope presets
npx -y unified-google-mcp@latest auth login --account work --preset everything-ro
npx -y unified-google-mcp@latest auth login --account gcp --preset gcp-platform-read
npx -y unified-google-mcp@latest auth login --account firebase --preset firebase-read
npx -y unified-google-mcp@latest auth list
npx -y unified-google-mcp@latest auth revoke --account work
```
Headless/service deployments can instead set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account key (ADC fallback) — OAuth account resolution is tried first, ADC second. The ADC fallback only applies to the `default` account alias (single-user local / headless deployments): on authenticated multi-user deployments the request-bound account always wins over `_account`, and explicitly naming an unknown stored alias fails closed with `AUTH_REQUIRED`. API-key families (Maps, YouTube public search, Gemini, Translate, Books, Programmable Search) use `GOOGLE_API_KEY` and optional dedicated keys.

### Multi-user HTTP deployments
```bash
# Each alias binds requests to the stored Google account of that name
MCP_HTTP_BEARER_TOKENS="alice:<token-1>,bob:<token-2>" npm run start:http
```
Unauthorized requests get `401` + `WWW-Authenticate` pointing at `/.well-known/oauth-protected-resource` (RFC 9728) so OAuth-capable MCP clients can discover the resource. `MCP_RATE_LIMIT_RPM` adds a per-client request budget; `MCP_READ_CACHE_TTL_MS` enables short-lived response caching for read tools (scoped per account+service, never exceeding the 30-day Workspace external-agent limit, purged on revocation/disconnect). Set `MCP_DEFERRED_TOOLS=true` to expose only the compact discovery facade over MCP instead of the full tool catalogue.

### Full OAuth 2.1 authorization server (HTTP)

> **Security warning — open registration.** `MCP_HTTP_OAUTH_SERVER_ENABLED=true`
> currently accepts open, unauthenticated client registration (CIMD and RFC 7591
> DCR) with arbitrary HTTPS redirect URIs. Any internet-facing deployment MUST
> sit behind a trusted network or an allowlisting proxy until signed software
> statements (`MCP_HTTP_OAUTH_REQUIRE_SIGNED_STATEMENTS=true`) and/or
> `MCP_HTTP_OAUTH_ALLOWED_REDIRECT_HOSTS` are configured. See `SECURITY.md` and
> `docs/deployment.md`.

```bash
MCP_HTTP_OAUTH_SERVER_ENABLED=true \
GOOGLE_OAUTH_CLIENT_ID=<gcp-oauth-client-id> \
GOOGLE_OAUTH_CLIENT_SECRET=<secret> \
GOOGLE_MCP_MASTER_KEY=<key> \
GOOGLE_OAUTH_REDIRECT_URI=https://your-host/oauth/callback/google \
npm run start:http
```
MCP clients then perform standard OAuth-capable discovery and login: `/.well-known/oauth-authorization-server` (RFC 8414) advertises spec-compliant **CIMD onboarding** (`client_id` is an HTTPS URL; the authorization server fetches and validates the metadata document at that URL, and `POST /oauth/client-metadata` remains a vendor extension for opaque ids) with optional RS256/ES256-signed software statements verified against the server's TRUSTED publisher JWKS (`MCP_HTTP_OAUTH_SOFTWARE_STATEMENT_JWKS`; client-supplied `jwks` documents are never trusted), plus the legacy `POST /oauth/register` (RFC 7591 DCR) → `GET /oauth/authorize` (authorization-code + PKCE, relayed to Google consent) → Google callback at `/oauth/callback/google` → `POST /oauth/token` (PKCE-verified). Issued bearer tokens are accepted on `/mcp` and bind each request to the Google account the user authorized; refresh grants and `POST /oauth/revoke` (RFC 7009, which also revokes the upstream Google grant and purges that account's cached reads) are supported; `authorize` and `token` require an RFC 8707 `resource` matching the canonical MCP resource URI and issued tokens are audience-bound, and RFC 7592 client management is available on `/oauth/register/{client_id}`. Google scopes requested during consent come from `MCP_HTTP_OAUTH_GOOGLE_PRESET` (default `everything-ro`) or `MCP_HTTP_OAUTH_GOOGLE_SCOPES`; token lifetime is `MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS` (default 3600). For restart-safe deployments, set `MCP_HTTP_OAUTH_STATE_PATH=<file>` — authorization-server state (clients, codes, issued tokens) is persisted AES-256-GCM-encrypted under the master key and restored on boot; set `MCP_HTTP_OAUTH_STATE_BACKEND=upstash` (with `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`) or `firestore` (with `MCP_HTTP_OAUTH_FIRESTORE_PROJECT`) for encrypted shared persistence. `MCP_RATE_LIMIT_BACKEND=upstash` enables shared sliding-window rate limiting across replicas.

### Discovery CLI
```bash
npm run discovery -- list --filter drive        # browse Google's API directory
npm run discovery -- inspect gmail v1          # resources, methods, scopes (cached)
npm run discovery -- manifest list|validate    # audit the approval manifest
npm run discovery -- manifest add --tool-name google_x --api books --version v1 \
    --method-id books.volumes.get --http-method GET \
    --root-url https://www.googleapis.com/ --path books/v1/volumes/{volumeId} --risk read
```

## Client configuration
Use `npx -y unified-google-mcp@latest setup --client <id> --write` (or `--print`) to generate a correct config for your coding agent / MCP client, and `npx -y unified-google-mcp@latest clients` to list targets and paths. See [docs/clients.md](docs/clients.md) for the full client matrix (formats, paths, remote key differences, env interpolation and caveats), [examples/](examples/README.md) for copy-ready configs, and [docs/quickstart.md](docs/quickstart.md) / [docs/troubleshooting.md](docs/troubleshooting.md) for setup and diagnostics. Clients with prompts/resources/completions support light up the full protocol surface; every client gets the tool set either way. Coding agents can load [skills/unified-google-mcp/SKILL.md](skills/unified-google-mcp/SKILL.md) or read [llms.txt](llms.txt).

## Documentation
- [Quick Start](docs/quickstart.md)
- [Client Configuration](docs/clients.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Requirements](docs/requirements.md)
- [Architecture & Diagrams](docs/architecture.md)
- [System Design & Contracts](docs/system-design.md)
- [Security Architecture](docs/security-architecture.md)
- [Integration Catalogue](docs/integration-catalog.md)
- [Dynamic API Discovery Design](docs/api-discovery-design.md)
- [Implementation Roadmap](docs/implementation-roadmap.md)
- [Setup Guide](docs/setup.md)
- [Development Guide](docs/development.md)
- [Deployment Guide](docs/deployment.md)
- [npm Publishing & Release](docs/npm-publishing.md)
- [Coverage Gap Closure](docs/gap-closure.md)
- [Agent Summary (llms.txt)](llms.txt)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)

## Licence
MIT
