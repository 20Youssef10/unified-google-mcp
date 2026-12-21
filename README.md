# Unified Google Ecosystem MCP Server

A modular, zero-framework TypeScript platform exposing **Google Workspace (20 services), Google Cloud Platform (25 modules), Firebase (10 modules), Maps Platform, YouTube, Gemini, Vertex AI, Cloud AI (Vision/Speech/TTS/NL), Analytics (GA4 + Search Console), Translate, Programmable Search, Books, Admin SDK & Vault, Developer Knowledge, official remote MCP proxying, and approval-gated Discovery APIs** through a single **Model Context Protocol (MCP) v2** interface — **335 curated tools across 63 modules** (219 exposed in the default READ_ONLY posture; **341 tools registered** with write-enabled plus approval-gated Discovery tools).

## Key Characteristics
- **Full MCP protocol surface:** tools **+ resources & resource templates** (Gmail threads, Drive files, Firestore documents, GCS objects...), **prompts** with argument autocompletion, **logging** stream, **progress notifications** for long-running calls, **resource subscriptions**, `listChanged` notifications, and **elicitation-based interactive confirmation** (with `_confirm` fallback). Built on `@modelcontextprotocol/server@2.6.0` implementing the `2026-07-28` spec with legacy `2025-11-25` fallback, over **STDIO** (local) and **Streamable HTTP** (self-hosted).
- **Zero HTTP Framework:** Node.js built-in `node:http` + `@modelcontextprotocol/node` (`2.1.3`).
- **Node.js `>=24` LTS, recommended `26.15.1+`:** pinned to include the CVE-2026-143945 security patch.
- **Full-stack Google coverage:** Workspace (Gmail + filters/vacation/send-as, Drive + permissions/comments/revisions, Docs/Sheets/Slides batchUpdate editing, Calendar RSVP/ACL/calendar CRUD, Tasks full CRUD, Chat spaces/messages, People contact CRUD, Forms batchUpdate/watches, Keep updates, Meet transcript detail, Apps Script execution & project editing, Groups CRUD, Admin SDK Directory/Reports, Vault, Classroom), Cloud (Storage bucket CRUD, BigQuery dataset/table/job management, Logging sinks/metrics, Monitoring time-series + alert policies, IAM policy read/set, Compute start/stop, Cloud Run scaling, Scheduler triggering, Cloud Tasks enqueue, Cloud Build, GKE node pools, Cloud DNS record changes, Vertex AI streaming + embeddings, Vision, Speech, Text-to-Speech, Natural Language, Error Reporting, Profiler, AlloyDB, Memorystore, VPC/firewall/LB/Armor inventory, Dataflow, Dataproc, Composer), and **Firebase** (Firestore update/batchWrite/aggregation/indexes, Rules publishing, Hosting channels, FCM multicast, project linking).
- **Official remote MCP proxy:** a generic bridge to Google's managed MCP servers — the 9 Workspace GA product servers plus BigQuery, Storage, Run, Compute, Firestore, Bigtable, Cloud SQL, Trace, Error Reporting, AlloyDB and more (`google_proxy_list_servers` / `google_proxy_list_tools` / `google_proxy_call_tool`).
- **Hybrid Integration Layer:** official remote MCP servers + curated direct REST adapters (`googleapis@191.0.0`) + approval-gated Discovery API `v1` tool generation with an inspection/caching engine and CLI.
- **Security First:** multi-account OAuth 2.0 + PKCE, AES-256-GCM encrypted token storage, ADC/service-account fallback, **per-user multi-token HTTP auth with RFC 9728 resource metadata discovery**, per-client rate limiting, optional read-response caching, `ENABLED_MODULES` **and `ENABLED_TOOLS` allowlists**, strict read/write separation, confirmation gates (elicitation or `_confirm`), untrusted-content marking, redacted Pino audit logs.

## Coverage

| Family | Services | Highlights |
| --- | --- | --- |
| Workspace | Gmail, Drive, Docs, Sheets, Calendar, Slides, Tasks, Chat, People, Forms, Keep, Meet, Apps Script, Google Groups, Admin SDK, Vault, Classroom | mail search/read/reply/labels + **filters, vacation responder, send-as, forwarding, batch label/trash**; Drive upload/download/share + **permissions, comments/replies, revisions, shared drives, move/rename**; Docs/Sheets/Slides **batchUpdate editing** (formatting, find-replace, tables, sheets CRUD, slide CRUD + notes); Calendar CRUD + **RSVP, ACLs, calendars, colors, recurring instances**; Tasks CRUD + **move/reorder + task list CRUD**; Chat **spaces, edits, threads**; People **contact CRUD + contact groups**; Forms **batchUpdate + watches**; Keep updates/archive; Meet **transcript/participant detail**; Apps Script **run + project/deployment editing**; Groups **create/delete + membership**; Admin Directory users/OUs/groups, audit activities, usage reports; Vault matters/exports; Classroom courses/coursework |
| Cloud | Storage, BigQuery, Logging, Pub/Sub, Run, Compute, IAM, Secret Manager, Firestore, Monitoring, Cloud SQL, Billing, Service Usage + Functions, Scheduler, Tasks, KMS, GKE, Artifact Registry, Build, DNS, Spanner, Bigtable, Vertex + Ops suite (Error Reporting, Profiler, AlloyDB, Memorystore, VPC/Firewall/LB/Armor, Dataflow, Dataproc, Composer) + Cloud AI (Vision, NL, Speech, TTS) | bucket/object CRUD + copy + IAM; **dataset/table lifecycle, job status/cancel, SQL query**; log queries + **sinks, log-based metrics**; **time-series queries, alert policy create/delete**; **project IAM get/set (etag-guarded)**; instance start/stop; **Cloud Run scaling**; Scheduler triggering; Cloud Tasks enqueue; **Cloud Build trigger**; GKE node pools + resize; **DNS record changes**; Vertex AI **streaming generation + embeddings**; Vision OCR/labels/landmarks; sentiment/entity analysis; transcription; TTS |
| Firebase | Management, Firestore, RTDB, Auth admin, Remote Config, FCM, Hosting, Rules, App Distribution | + **document patch, batchWrite, aggregation queries, index inventory**; **Rules ruleset source create/get + release**; Hosting channels; **FCM multicast (≤50 tokens)**; **GCP project linking (addFirebase)** |
| Maps | Geocoding, Routes, Places + **Street View metadata, Weather, Air Quality, Pollen** | + panorama metadata, current conditions, pollen forecast |
| Media | YouTube Data API v3 | + **playlist create/append, comments, playlist item removal** |
| AI | Gemini API + Vertex AI | + **server-streamed generation (SSE aggregated), token counting, Files API inventory, image generation**; Vertex streaming + embeddings |
| Analytics | GA4 Data + Admin, Search Console | run_report (dimensions/metrics/filters), account/property inventory; sites list, search analytics query |
| Services | Translate (v2 + v3 glossaries), Programmable Search, Books | + glossary create/list/get/delete |
| Developer | Developer Knowledge MCP + **official remote MCP proxy (27 endpoints)** | search_documents/get_documents/answer_query; generic proxy discovery/invocation |
| Meta/Workflow | health, module/tool listing, Discovery inspection, Workflow | workspace digest, meeting brief, cloud inventory sweeps |

An **approval-gated Discovery engine** generates tools for any of Google's ~300 REST APIs from `config/discovery-approved.json` — 6 vetted entries ship as examples, managed through the `discovery` CLI with on-disk document caching.

## Quick Start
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
npm run auth -- presets                     # list scope presets
npm run auth -- login --account work --preset everything-ro
npm run auth -- login --account gcp --preset gcp-platform-read
npm run auth -- login --account firebase --preset firebase-read
npm run auth -- list
npm run auth -- revoke --account work
```
Headless/service deployments can instead set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account key (ADC fallback) — OAuth account resolution is tried first, ADC second.

### Multi-user HTTP deployments
```bash
# Each alias binds requests to the stored Google account of that name
MCP_HTTP_BEARER_TOKENS="alice:<token-1>,bob:<token-2>" npm run start:http
```
Unauthorized requests get `401` + `WWW-Authenticate` pointing at `/.well-known/oauth-protected-resource` (RFC 9728) so OAuth-capable MCP clients can discover the resource. `MCP_RATE_LIMIT_RPM` adds a per-client request budget; `MCP_READ_CACHE_TTL_MS` enables short-lived response caching for read tools.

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
See `examples/` for Claude Desktop, VS Code and Cursor snippets (STDIO and Streamable HTTP). Clients with prompts/resources/completions support light up the full protocol surface; every client gets the tool set either way.

## Documentation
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
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)

## Licence
MIT
