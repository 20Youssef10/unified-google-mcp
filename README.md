# Unified Google Ecosystem MCP Server

A modular, zero-framework TypeScript platform exposing **Google Workspace (14 services), Google Cloud Platform (15 modules), Firebase (9 modules), Maps Platform, YouTube, Gemini, Vertex AI, Translate, Programmable Search, Books, Developer Knowledge, and approval-gated Discovery APIs** through a single **Model Context Protocol (MCP) v2** interface — **170 curated tools across 47 modules** (134 exposed in the default READ_ONLY posture; **173 tools registered** including approval-gated Discovery tools with read/write enabled).

## Key Characteristics
- **MCP SDK v2 (`@modelcontextprotocol/server@2.6.0`):** Implements the current `2026-07-28` MCP specification (stateless core + legacy `2025-11-25` fallback) over both **STDIO** (local) and **Streamable HTTP** (self-hosted). Tools return both text and `structuredContent`.
- **Zero HTTP Framework:** Uses Node.js built-in `node:http` with `@modelcontextprotocol/node` (`2.1.3`).
- **Node.js `>=24` LTS, recommended `26.15.1+`:** Active LTS line pinned to include the CVE-2026-143945 security patch (V8 `JSON.parse` use-after-free affecting Node 26.0.0–26.15.0; Node 24 is not affected).
- **Full-stack Google coverage:** Workspace (Gmail, Drive, Docs, Sheets, Calendar, Slides, Tasks, Chat, People, Forms, **Keep, Meet, Apps Script, Google Groups**), Cloud (Storage, BigQuery, Logging, Pub/Sub, Cloud Run, Compute, IAM, Secret Manager, Firestore, Monitoring, Cloud SQL, Billing, Service Usage, **Functions, Scheduler, Tasks, KMS, GKE, Artifact Registry, Cloud Build, Cloud DNS, Spanner, Bigtable, Vertex AI**), and **Firebase (Management, Firestore, Realtime Database, Auth admin, Remote Config, Cloud Messaging, Hosting, Rules, App Distribution)**.
- **Hybrid Integration Layer:** Combines official Google-managed remote MCP servers, curated direct REST adapters (`googleapis@191.0.0`), and approval-gated Discovery API `v1` tool generation.
- **Security First:** Multi-account OAuth 2.0 + PKCE, AES-256-GCM encrypted token storage, service-account/ADC fallback for headless deployments, fail-closed Bearer auth on HTTP, `RAW` Sheets default against formula injection, strict read/write separation, confirmation gates, Realtime Database path-traversal guards, and redacted Pino audit logs.

## Coverage

| Family | Services | Highlights |
| --- | --- | --- |
| Workspace | Gmail, Drive, Docs, Sheets, Calendar, Slides, Tasks, Chat, People, Forms, Keep, Meet, Apps Script, Google Groups | search/read mail bodies & attachments, reply/draft/labels, upload/download/share Drive files, insert text into Docs, append/clear Sheets ranges, events CRUD + free/busy + Meet links, tasks CRUD, Chat send message, contacts, form responses, Keep notes CRUD, Meet conference records/participants/transcripts, Apps Script source & deployments, Google Groups + memberships |
| Cloud | Storage, BigQuery, Logging + Platform + extended suite: Functions, Scheduler, Tasks (queues), KMS, GKE, Artifact Registry, Cloud Build, Cloud DNS, Spanner, Bigtable, Vertex AI | bucket/object CRUD, SQL queries w/ dry-run & byte caps, streaming inserts, log queries, topic list/publish, service/instance inventory, service accounts, secrets (metadata only), Firestore documents, alert policies, enabled APIs, function/cluster/zone/instance/repo/build inventory, KMS key rings & crypto keys (metadata only), Vertex AI Gemini `generateContent` |
| Firebase | Management, Firestore, Realtime Database, Authentication, Remote Config, Cloud Messaging, Hosting, Rules, App Distribution | Firebase project/app inventory, Admin SDK config, Firestore collections/documents/structured queries, RTDB REST read/write/delete with path guards, auth project config & tenants, Remote Config template get/publish with ETags, FCM send (confirmation-gated), Hosting sites & releases, Rules rulesets & releases, App Distribution releases |
| Maps | Geocoding, Routes API, Places API (New) | forward/reverse geocode, directions + distance matrix (Routes v2), text/nearby search, place details, timezone, elevation, address validation |
| Media | YouTube Data API v3 | search, video/channel details, playlist items, comments, subscriptions |
| AI | Gemini API (Interactions) + Vertex AI (Cloud) | generate (system instruction, temperature, JSON schema), list models, text embeddings; Vertex AI Gemini on publisher models |
| Services | Translate, Programmable Search, Books | translate + list languages, web search (CSE), volumes search/details |
| Developer | Developer Knowledge MCP (official remote server) | search_documents, get_documents, answer_query |
| Meta/Workflow | health, module/tool listing, Discovery | project report, meeting brief, daily digest workflows + cloud project inventory sweep |

Additionally, an **approval-gated Discovery engine** can generate tools for any of Google's ~300 REST APIs from `config/discovery-approved.json` (three entries ship as examples: PageSpeed audits, Translate language listing, Books volume lookup).

## Quick Start
```bash
cp .env.example .env
# Populate GOOGLE_MCP_MASTER_KEY, OAuth credentials, and (for HTTP) MCP_HTTP_BEARER_TOKEN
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
Headless/service deployments can instead set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account key (ADC fallback) — OAuth account resolution is tried first, ADC second. Service accounts are the natural fit for the Firebase admin modules and the full GCP suite.

## Client configuration
See `examples/` for Claude Desktop, VS Code and Cursor snippets (STDIO and Streamable HTTP).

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
