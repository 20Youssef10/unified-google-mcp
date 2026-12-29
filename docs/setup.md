# Setup Guide

> **Fastest path:** see [Quick Start](quickstart.md) for `npx -y unified-google-mcp@latest setup --client <id> --write` and `doctor`, and [Client Configuration](clients.md) for every supported coding agent / MCP client.

## 1. Prerequisites
- **Node.js `26.15.1` LTS recommended** (or any `>=24` LTS; Node 24 is unaffected by CVE-2026-143945). If using `nvm`:
  ```bash
  nvm install 26.15.1
  nvm use
  ```
- **npm** (bundled with Node.js).
- A **Google Cloud project** you control for OAuth credentials and enabling APIs.

## 2. Google Cloud & OAuth Setup
1. Create or select a project in the Google Cloud Console.
2. Enable only the APIs you intend to use. Typical sets:
   - **Workspace:** Gmail, Drive, Docs, Sheets, Slides, Calendar, Tasks, Chat, People (People API), Forms, **Keep, Meet, Apps Script, Cloud Identity**, **Admin SDK (Directory & Reports), Google Vault, Google Classroom**.
   - **Cloud:** Cloud Storage, BigQuery, Cloud Logging, Pub/Sub, Cloud Run, Compute Engine, IAM (Cloud Resource Manager), Secret Manager, Cloud Firestore, Cloud Monitoring, Cloud SQL Admin, Cloud Billing, Service Usage, **Cloud Functions, Cloud Scheduler, Cloud Tasks, Cloud KMS, Kubernetes Engine, Artifact Registry, Cloud Build, Cloud DNS, Spanner, Bigtable Admin, Vertex AI, Cloud Vision, Cloud Natural Language, Speech-to-Text, Text-to-Speech, Cloud Error Reporting, Cloud Profiler, AlloyDB, Memorystore for Redis, Dataflow, Dataproc, Cloud Composer, Translate API**.
   - **Firebase:** Firebase Management API, Cloud Firestore, Firebase Realtime Database, Identity Toolkit, Firebase Remote Config, Firebase Cloud Messaging API (v1), Firebase Hosting, Firebase Rules, Firebase App Distribution.
   - **Analytics:** Google Analytics Data API + Google Analytics Admin API, Google Search Console API.
3. Configure **Google Auth Platform > Branding**:
   - Choose **Internal** (Workspace org) or **External (Testing)** and add your Google account(s) under **Test users** (avoids restricted-scope verification for personal/internal use up to 100 test users).
4. Create an **OAuth 2.0 Client ID** (Desktop app for local `stdio` loopback flow).
5. Copy `.env.example` to `.env` and populate `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and a generated `GOOGLE_MCP_MASTER_KEY`. Never commit `.env`.

## 3. Scope Recommendations
- Start with `READ_ONLY=true` and non-sensitive scopes such as `drive.file` wherever per-file access suffices.
- **Preset defaults differ intentionally:** local `npm run auth -- login` defaults to `workspace-read` (least privilege), whereas the HTTP OAuth authorization server defaults `MCP_HTTP_OAUTH_GOOGLE_PRESET` to `everything-ro`. Pass `--preset` or set the env var explicitly to align them.
- Treat `gmail.readonly`, `gmail.modify`, `gmail.send (the Gmail settings scope is gmail.settings.basic)`, `drive`, and `drive.readonly` as **restricted scopes**.

## 4. Multi-user HTTP tokens (optional)
For shared HTTP deployments set `MCP_HTTP_BEARER_TOKENS="alias1:token1,alias2:token2"` — each alias binds requests to the stored Google account of that name, so clients never need `_account`. Unauthorized requests get `401` with `WWW-Authenticate` pointing to `/.well-known/oauth-protected-resource` (RFC 9728). Tune `MCP_RATE_LIMIT_RPM` (per-client request budget) and `MCP_READ_CACHE_TTL_MS` (read response caching) as needed.

## 5. Account Connection
Authenticate accounts via the built-in CLI (e.g., personal and work aliases) using the PKCE loopback login:

```bash
npm run auth -- login --account work --preset workspace-read
npm run auth -- login --account firebase --preset firebase-read
npm run auth -- presets   # list all presets incl. firebase-admin / gcp-platform-read
```

Notes for specific families:
- **Google Groups** listing requires a Workspace customer resource (`customers/{customer_id}` — find it in Admin console → Account settings); consumer accounts without an organisation cannot enumerate groups.
- **Meet** tools are read-only over the `meetings.space.readonly` scope (conference records for spaces the user joined or created).
- **Firebase Realtime Database** instance listing (`google_firebase_rtdb_list_instances`) needs the **numeric project number** in its `project` argument; data tools take the instance `databaseUrl` directly.


## 6. API Keys (optional but recommended)
Set `GOOGLE_API_KEY` to power the API-key-authenticated families: Maps Platform, YouTube public search, Translate, Books, Developer Knowledge MCP, and Gemini (or a dedicated `GOOGLE_GEMINI_API_KEY`). For Programmable Search, also set `GOOGLE_CSE_CX` (your engine id) and optionally `GOOGLE_CSE_KEY`. Aerial View, Map Tiles and Isochrones send the key in the `X-Goog-Api-Key` header; legacy Static Maps and Street View Static require the `key` query parameter upstream. **`google_maps_optimize_tours` is OAuth-only** (`https://www.googleapis.com/auth/cloud-platform`) because the Route Optimization API rejects API keys — log in with a preset that includes `cloud-platform` (e.g. `everything-ro` for read-only or an explicit `--scopes` list) before calling it.

## 7. Service-account / headless mode
Set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account key file and (optionally) `GOOGLE_CLOUD_PROJECT`. When no interactive OAuth account is stored for the requested alias, the execution engine falls back to Application Default Credentials — ideal for Cloud tooling, the Firebase admin surfaces (Management, Firestore, RTDB, Remote Config, FCM, Hosting, Rules, App Distribution), and CI. OAuth accounts are always preferred when present.

## 8. Verify your install
```bash
npm run build && npm test && node scripts/smoke-stdio.mjs
```
The smoke script boots the built server over STDIO, lists tools (**661 curated tools across 81 modules; 1,120 exposed in default READ_ONLY (including 843 read-only Discovery entries); 2,124 default write-enabled; 2,133 total registered with all opt-ins; 1,472 approval-gated Discovery entries**), asserts the full protocol surface (capabilities, resources + templates, prompts, completions, tasks, structured output) and fail-closed behaviour (no credentials => AUTH_REQUIRED; destructive tool without `_confirm` => CONFIRMATION_REQUIRED, with interactive elicitation attempted first). `node scripts/smoke-http.mjs` additionally validates multi-user bearer tokens, the RFC 9728 resource-metadata endpoint, the OAuth 2.1 authorization-server endpoints (RFC 8414 metadata, CIMD/DCR, authorize relay to Google, token error handling) and resources/prompts over HTTP. The `discovery` CLI (`npm run discovery -- help`) manages the approval manifest. For package/CLI verification run `node scripts/verify-package.mjs`; CI also builds the Docker image and checks `/healthz` + `HEALTHCHECK` on a non-default port.


### Operator reliability & governance controls (P3 #18)

| Variable | Default | Effect |
| --- | --- | --- |
| `MCP_POLICY_FILE` | unset | Path to JSON per-tool rules (`effect` allow/deny/confirm, `maxArgumentBytes`, `denyArgPatterns`); hot-reloaded; invalid files deny all calls. |
| `MCP_DRY_RUN` | `false` | Mutating tools return a plan (`{ dryRun: true, planArgs }`) instead of executing. |
| `MCP_IDEMPOTENCY_TTL_MS` | `300000` | Window in which a repeated `_idempotencyKey` replays the earlier mutating result. |
| `MCP_CIRCUIT_BREAKER_FAILURES` / `MCP_CIRCUIT_BREAKER_COOLDOWN_MS` | `0` / `30000` | Open a per-service circuit after N upstream failures for the cooldown window (`0` disables). |
| `MCP_AUDIT_SINK_PATH` | unset | Best-effort JSONL audit sink path for long-term retention. |
| `MCP_METRICS_ENABLED` | `false` | Exposes Prometheus `/metrics` (requires bearer auth like `/mcp`). |
| `MCP_OTLP_ENDPOINT` | unset | Periodic OTLP/HTTP JSON metrics push (every 60 s). |
| `MCP_MAX_BODY_BYTES` | `1048576` | Request body size limit on `/mcp` (413 before JSON parse). |

`/healthz` is liveness only; `/readyz` checks token-store accessibility for readiness probes.

### Distributed rate limiting & OAuth state backends

| Variable | Default | Effect |
| --- | --- | --- |
| `MCP_RATE_LIMIT_BACKEND` | `memory` | `upstash` uses a shared atomic sliding-window Redis script via Upstash REST. |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | unset | Upstash Redis REST endpoint and token (required for `upstash` rate limiting and `MCP_HTTP_OAUTH_STATE_BACKEND=upstash`). |
| `MCP_HTTP_OAUTH_STATE_BACKEND` | unset (file if path set) | `file`, `upstash` or `firestore` OAuth state persistence (AES-256-GCM encrypted snapshot). |
| `MCP_HTTP_OAUTH_FIRESTORE_PROJECT` / `_DATABASE` / `_COLLECTION` / `_DOCUMENT` | unset / `(default)` / `unified-google-mcp` / `oauth-as-state` | Firestore REST document location for OAuth state; uses ADC (`roles/datastore.user` or equivalent). |

`OAuthAuthorizationServer` still keeps live clients/tokens in process memory; shared backends persist snapshots and shared rate limiting works across replicas, while active-active OAuth authorization-server deployments should use sticky sessions or external coordination.
