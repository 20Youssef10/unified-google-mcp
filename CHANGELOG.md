# Changelog

All notable changes to this project are documented in this file. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.6.0] — 2026-12-20

The **review-response release**: scoped meta-parameter schemas, accurate `idempotentHint`, per-(account, service) cache invalidation, progressive tool discovery, MCP Tasks for long-running operations, `outputSchema` declarations, OAuth authorization-server state persistence, CIMD onboarding, and the Workspace 2027 purge hooks. The curated tool surface grows from 357 to **363 tools across 67 modules** (230 exposed in the default READ_ONLY posture, **389 total registered including the 26 approval-gated Discovery tools**).

### Fixed — P0 audit fixes
- **Scoped meta-parameter schemas:** `_confirm` now only exists on mutating tools (reads never need it) and `_stream` only on the two streaming tools (`google_gemini_generate_stream`, `google_vertex_generate_content_stream`); `_account` stays global with a one-line description. Read-only tools no longer carry confirmation/streaming description tokens on every `tools/list` turn.
- **Calendar resource template bug:** `calendar://calendars/{calendarId}/events/{eventId}` is now a registered template (any calendar addressable as a resource); the old `calendar://events/{eventId}` shorthand is fixed to always resolve to the primary calendar instead of reading a `calendarId` the URI never carried.
- **Scoped cache invalidation:** a successful mutating call now clears only the cached reads of the **same service for the same account** (`ResponseCache.invalidateService`) instead of nuking every cached response for every user and service.
- **`idempotentHint` accuracy:** reads and genuinely idempotent writes (`update_*`, `set_*`, `put`, `move`, `rename`, `archive`, `trash`, `delete`, `cancel`, `rsvp`, ...) are hinted idempotent; `create`/`insert`/`add`/`send`/`upload`/`generate`/`submit`/`start` are not.
- **Streaming after elicitation:** the confirmation-retry execution re-attaches `notifyStreamChunk`, so `_stream: true` tools keep delivering chunks when the call follows an approved confirmation form.
- **Changelog honesty:** the v0.4.0 "server now requests LLM sampling" claim is corrected — sampling was never wired up; only elicitation is.

### Added — Progressive tool discovery (context-window scaling)
- **`google_meta_search_tools`:** keyword search across tool names, services, titles and descriptions returning compact descriptors (no schemas).
- **`google_meta_get_tool_schema`:** the exact JSON Schema input contract of one tool, on demand.
- **`google_meta_invoke_tool`:** executes any registered tool by name through the exact same policy-gated pipeline (the target tool's risk level, scopes, confirmation gates and audit apply; READ_ONLY postures only reach `[read]` targets; confirmation flows through `ctx.confirmed`).
- **`MCP_DEFERRED_TOOLS=true`** exposes only the meta discovery surface over MCP — `tools/list` drops from hundreds of schemas to a handful while the full 363-tool surface stays reachable through the invoke facade.

### Added — MCP Tasks (2026-07-28) for long-running operations
- Vertex batch prediction and supervised tuning job creation tools now return a durable **`task` handle** in their result; **`google_task_get`** polls the underlying Google operation through the standard read-tool pipeline (folding the observed state — and failures — into the task record), **`google_task_list`** lists handles with status filters, and **`google_task_cancel`** maps to the service's cancel tool before marking the handle cancelled.

### Added — MCP `2026-07-28` parity
- **`outputSchema`** is declared on every tool (the normalised result/error envelope: `ok/service/tool/data`, `pagination`, `task`, `cache`), so clients can validate structured responses up front.
- **Cache metadata:** cache hits return `cache: {hit, ttlMs, scope}` in the structured result (`ttlMs` is the effective TTL after the 30-day clamp).
- **Non-deprecated stream channel:** `_stream` chunks are emitted on **both** the legacy `notifications/message` channel (compatibility) and a structured vendor notification **`google/tool_chunk`**.
- **W3C Trace Context (SEP-414):** `traceparent`/`tracestate`/`baggage` HTTP headers are captured per request and correlated into every tool audit log entry.
- **CIMD (Client ID Metadata Documents):** `POST /oauth/client-metadata` onboards clients from a self-asserted metadata document (caller-chosen `client_id`, PKCE public clients), optionally carrying an **RS256/ES256-signed software statement** verified against the supplied `jwks`; RFC 8414 metadata advertises `client_metadata_endpoint`, and RFC 7591 dynamic registration remains available as the deprecated legacy path. DCR-registered client ids cannot be hijacked through CIMD, and statement-bound clients only accept signed updates.

### Added — OAuth AS state persistence & Workspace 2027 compliance
- **`MCP_HTTP_OAUTH_STATE_PATH`** persists authorization-server state (registered clients, pending codes, issued tokens) through a pluggable `OAuthStateStore`; the bundled `FileOAuthStateStore` is AES-256-GCM encrypted under `GOOGLE_MCP_MASTER_KEY` with 0600 perms and atomic writes — OAuth sessions now survive restarts and can be shared across replicas. Implement Redis/Firestore/Secret-Manager backends against the same interface.
- **Workspace 2027 external-agent hooks:** no cached entry can outlive 30 days (`WORKSPACE_DATA_MAX_AGE_MS` clamp); `purgeWorkspace`/`purgeAccount` run on token revocation, client deletion and HTTP shutdown (disconnect).

### Changed
- **Proxy catalogue completeness:** `PROXYABLE_CLOUD_ENDPOINTS` now wires the Agent Registry, AlloyDB, API Keys and Cloud Billing endpoints that were listed but unreachable through `google_proxy_list_servers`/`call_tool`.
- Server version bumped to 0.6.0; server instructions updated for search-first discovery, task handles and the dual stream channel.
- Response cache entries are scoped (`accountId` + `service`) with `purgeAccount`/`purgeWorkspace` support exposed for transports and the OAuth AS.

### Project & Docs
- 23 new tests (169 total): schema scoping, idempotent hints, outputSchema, calendar templates (scoped + primary), scoped invalidation/purges/30-day clamp, search/schema/invoke facade incl. confirmation pass-through and deferred mode, the full LRO task lifecycle (create → poll → complete → cancel, poll failures, non-LRO ignore), cache-hit metadata, dual-channel stream notifications, OAuth AS persistence round-trip (incl. wrong-master-key refusal), CIMD onboarding (unsigned, RS256 + ES256 signed statements, tampered signatures, DCR-hijack rejection) and revocation purge hooks.
- Smoke scripts assert the v0.6.0 surfaces: meta search/schema over STDIO, the `calendar://calendars/...` template, and the new tool set; README, roadmap and this changelog updated (363 curated / 230 read-only / 389 incl. discovery).

## [0.5.0] — 2026-12-20

The **M11** release — streaming tool results, the full OAuth 2.1 authorization-server flow on the HTTP transport, and the remaining deferred API surface. The curated tool surface grows from 335 to **357 tools across 66 modules** (225 exposed in the default READ_ONLY posture, **383 total including the 26 approval-gated Discovery tools**).

### Added — Streaming tool results
- **`_stream: true` chunked tool results:** streaming-capable tools (`google_gemini_generate_stream`, `google_vertex_generate_content_stream`) now deliver each upstream generation chunk **live as it arrives** — as MCP `notifications/message` stream events (`{streamEvent: 'tool_chunk', tool, index, delta, cumulativeChars}`, logger `tool-stream`) that ride the open SSE response on HTTP and JSON-RPC notifications on STDIO — while the aggregated result (with a `stream: {chunksDelivered, characters}` summary) is still returned as the final tool result. Without `_stream` the tools behave exactly as before (aggregation only). The engine's `ExecutionContext` gains a `notifyStreamChunk` reporter, the meta-argument is stripped server-side like `_account`/`_confirm`, and the server instructions document the flag.

### Added — OAuth 2.1 authorization server (HTTP transport)
- **RFC 8414 metadata:** `/.well-known/oauth-authorization-server` (plus the `/mcp` path-aware variant) advertising authorization/token/registration/revocation endpoints, PKCE S256 and the public/confidential client auth methods.
- **RFC 7591 / RFC 7592 dynamic client registration:** `POST /oauth/register` for public (PKCE-only) and confidential (`client_secret_post`/`client_secret_basic`, secret hashed at rest) clients with loopback-redirect support for native MCP clients, plus GET/PUT/DELETE client management under `/oauth/register/{client_id}` guarded by the registration access token.
- **Authorization-code + PKCE flow relayed to Google:** `GET /oauth/authorize` validates the client, exact-match redirect URI, response type, state and S256 code challenge, then redirects to Google's consent page with a server-side opaque pending id (the client's own state is never exposed to Google); the Google callback at `/oauth/callback/google` exchanges the code through the existing OAuthManager (PKCE, tokens persisted in the encrypted store under a per-client alias) and redirects back with a single-use 10-minute authorization code + RFC 9207 `iss`.
- **Token + revocation endpoints:** `POST /oauth/token` serves `authorization_code` (PKCE-verified, replay revokes issued tokens) and `refresh_token` grants; `POST /oauth/revoke` implements RFC 7009. Issued bearer tokens authenticate `/mcp` requests and bind them to the authorized Google account (request-scoped), alongside the static token maps.
- **Config:** `MCP_HTTP_OAUTH_SERVER_ENABLED` (default off, requires OAuth client credentials + master key), `MCP_HTTP_OAUTH_TOKEN_TTL_SECONDS` (default 3600), `MCP_HTTP_OAUTH_GOOGLE_PRESET` (default `everything-ro`) / `MCP_HTTP_OAUTH_GOOGLE_SCOPES` for the relayed Google consent, with a startup check that `GOOGLE_OAUTH_REDIRECT_URI` points at the `/oauth/callback/google` callback. RFC 9728 resource metadata now advertises the built-in authorization server when enabled.

### Added — Google Cloud tools
- **Document AI (5):** processor list/get, processor version inventory, synchronous inline document processing (base64), and batch processing over Cloud Storage (GCS prefix or individual documents, LRO response).
- **Vertex AI jobs (8):** batch prediction job create (model + GCS input/output, optional dedicated resources)/list/get/cancel, and supervised tuning job create (base model + training/validation dataset URIs, epoch count, learning-rate multiplier, adapter size)/list/get/cancel.
- **Cloud Trace (3):** trace queries via the Cloud Trace v1 read API (`traces.list` with filters/time windows/views, `traces.get` for full span trees — the deprecated-but-only query-capable REST surface) and span ingestion through the v2 `traces.batchWrite` API.

### Added — Workspace tools
- **Classroom (6):** coursework create/update (due dates, points, work type), student submission list/get, submission grading (draft/assigned grades with a derived update mask) and submission returning — completing the coursework/submission write paths behind the `classroom.coursework.me` / `classroom.coursework.students` scopes (added to the `workspace-rw` preset; classroom read scopes added to `everything-ro`).

### Added — Prompts & Discovery
- **New prompts (2):** `log-alerting-review` (triage recurring Cloud Logging errors, propose/create log-based metrics + alert policies with confirmation) and `cross-service-audit-digest` (Workspace admin audit activities + Cloud audit logs + IAM changes into one dated digest with anomalies) — 8 prompt recipes total.
- **Discovery manifest expansion pack:** 20 new vetted read-only entries (26 total) verified against live Discovery documents — YouTube (playlists, playlist items, comment threads, channels, subscriptions, activities), Calendar (calendar list, events), Tasks (task lists, tasks), Gmail labels, Drive files, Sheets spreadsheet get, BigQuery datasets, Storage buckets, Compute aggregated instances, Analytics Admin account summaries, Books volume search, Gemini API model list and Civic Information divisions-by-address — mixing API-key and OAuth-scoped read-only execution.

### Fixed / Changed
- Google scope presets extended for the new Classroom write paths; `DEFAULT_ENABLED_MODULES` gains `cloud:documentai`, `cloud:vertex-jobs` and `cloud:trace`.
- The 401 challenge on `/mcp` now distinguishes OAuth-authorization-server deployments from static-token deployments.
- Server version/name bumped to 0.5.0; server instructions document `_stream` and the new prompts.

### Project & Docs
- 46 new tests (146 total): M11 registration matrix + READ_ONLY symmetry, chain-recording `googleapis` assertions for all 22 new handlers, streaming tool results (engine-level chunk ordering + cumulative counts, MCP `notifications/message` delivery over InMemory transport, quiet default without `_stream`), the complete OAuth authorization-server flow (metadata, DCR validation, Google relay with opaque pending ids, full code+PKCE exchange, replay revocation, refresh + revocation, confidential client secrets, RFC 7592 management, TTL expiry, cross-client token binding rejection), prompt rendering and Discovery manifest expansion execution with path substitution.
- Smoke scripts assert the OAuth authorization-server endpoints over HTTP (metadata, DCR, authorize relay, token error handling) and the new tools/prompts over STDIO; tool counts verified (357 curated / 225 read-only / 383 incl. discovery).
- README, integration catalogue, requirements, security architecture, setup, system design and roadmap docs updated for v0.5.0; `.env.example` documents the new OAuth server variables.

## [0.4.0] — 2026-12-20

The MCP-protocol and API-completeness release. The curated tool surface grows from 170 to **335 tools across 63 modules** (219 exposed in the default READ_ONLY posture, 341 total including write-enabled and 6 approval-gated Discovery tools), and the server now speaks the **full MCP protocol surface** — resources, prompts, completions, logging, progress, subscriptions, and elicitation — while the platform gains multi-user HTTP auth, rate limiting, response caching and per-tool allowlists.

### Added — MCP Protocol Features
- **Resources & resource templates:** static meta resources (`google://meta/health`, `google://meta/tools`) plus URI templates for Gmail threads, Drive files, Docs documents, Sheets spreadsheets, Calendar events, Firestore documents, GCS objects and YouTube videos — all read through the existing tool pipeline (policy gates, OAuth scope enforcement, audit, retry). `resources/list`, `resources/templates/list` and `resources/read` are live.
- **Prompts:** six reusable recipes — `triage-inbox`, `summarize-meeting`, `cloud-project-audit`, `workspace-daily-digest`, `drive-file-summary`, `iam-binding-audit` — each composing the tool surface with step-by-step instructions.
- **Completions:** prompt argument autocompletion (`completable()`) for account aliases backed by the encrypted token store, plus resource-template variable completion for Gmail thread ids and Drive file ids.
- **Logging & progress:** MCP logging stream notifications from tool execution (debug on success, warning on failure, respecting the client's `logging/setLevel`), and `notifications/progress` wired end-to-end — the engine emits validation/auth/execution checkpoints whenever the client supplies a `progressToken`.
- **Subscriptions & listChanged:** `resources/subscribe`/`resources/unsubscribe` request handlers track per-session subscriptions; successful mutating tools now emit `notifications/resources/updated` for affected subscribed URIs. Dynamic Discovery tool registration publishes `tools/list_changed` through the modern `subscriptions/listen` change-event bus.
- **Elicitation:** the server requests elicitation when clients support it. Destructive/`external_send` confirmation attempts an **interactive elicitation form** (approve/decline with the tool's redacted arguments) before falling back to the `_confirm: true` flag protocol. *(Sampling was never wired up despite an earlier draft of this entry claiming it — corrected in 0.6.0.)*
- **HTTP OAuth 2.1 resource metadata:** `/.well-known/oauth-protected-resource` (RFC 9728) endpoint; `401` responses carry `WWW-Authenticate` with the metadata URL so OAuth-capable MCP clients can discover the resource.
- **Multi-user HTTP auth:** `MCP_HTTP_BEARER_TOKENS` maps per-user tokens to stored Google account aliases; each request is bound to that alias (tools/resources/prompts all resolve the request-scoped account without `_account`).

### Added — Platform
- `ENABLED_TOOLS` env var: optional per-tool allowlist enforced at both registration and execution (pins a server to an exact tool set on top of `ENABLED_MODULES`).
- Per-client HTTP rate limiting (`MCP_RATE_LIMIT_RPM`, fixed-window per authenticated subject or address, `429` + `Retry-After`).
- Optional in-memory response cache for `[read]` tools (`MCP_READ_CACHE_TTL_MS` / `MCP_READ_CACHE_MAX_ENTRIES`), invalidated wholesale after any successful mutating call.
- **Official remote MCP proxy module** (`developer:proxy`): `google_proxy_list_servers`, `google_proxy_list_tools`, `google_proxy_call_tool` — bridges Google's managed remote MCP servers (Workspace GA product servers + Cloud products: BigQuery, Storage, Run, Compute, Firestore, Bigtable, Cloud SQL, Trace, Error Reporting, AlloyDB, Monitoring, Logging, Maps Tools, Developer Knowledge...), with OAuth or API-key auth per endpoint and request-scoped headers.
- **Discovery engine upgrades:** new `google_meta_inspect_api` tool (resources, methods, paths, OAuth scopes of any Discovery API with on-disk caching); `google_meta_discover_apis` now reports `approvedForExecution` from the actual manifest instead of a hardcoded `false`; `DISCOVERY_CACHE_DIR` is wired in as the cache location; a `discovery` CLI (`list`, `inspect`, `manifest list|validate|add|remove`) manages the approval manifest; 3 more vetted seed entries (YouTube search, video categories, Programmable Search).

### Added — Workspace tools
- **Gmail (9):** filter list/create/delete, vacation responder get/set, send-as aliases, forwarding addresses, batch label modify, batch trash (direct REST batchModify).
- **Drive (8):** permission list/revoke, metadata update (move/rename/star), shared drives, comments list/create, comment replies (with resolve), revision history.
- **Docs (5):** generic `batch_update`, find-and-replace, text formatting, table insertion, page breaks.
- **Sheets (5):** generic `batch_update` (formatting, conditional formatting, protected/named ranges...), add sheet (with header row), delete/rename sheet, A1 range formatting via repeatCell.
- **Slides (5):** generic `batch_update`, create slide (layout choice + title), delete slide, insert text, **speaker notes reading**.
- **Calendar (6):** RSVP to invitations (events.patch with attendee status), ACL listing, calendar create/delete, color palettes, recurring-instance expansion.
- **Tasks (5):** update task, move/reorder (tasks.move), task list create/rename/delete.
- **Chat (5):** create space, update space, edit/delete message, thread replies.
- **People (4):** create/update/delete contact, contact group listing.
- **Forms (2):** generic `batch_update`, response watches.
- **Keep (2):** note update (title/text), archive/unarchive.
- **Meet (2):** transcript record detail, participant detail.
- **Apps Script (4):** `run_function` (script execution with parameters), project creation with initial files, project content update, deployment creation.
- **Groups (4):** create/delete group, add/remove member (Cloud Identity).
- **Admin SDK (7):** Directory users list/get, org units, domain groups; Reports audit activities; customer usage reports.
- **Vault (3):** matters list/get, exports listing.
- **Classroom (4):** courses list/get, course work, announcements.

### Added — Cloud tools
- **BigQuery (5):** dataset create/delete, table create/delete, job get/cancel.
- **Storage (4):** bucket create/delete, object copy, bucket IAM policy read.
- **Logging (4):** sink list/create/delete, log-based metric creation.
- **Monitoring (3):** time-series queries, alert policy create/delete.
- **IAM (2):** project IAM policy get and etag-guarded set.
- **Compute (2):** instance stop/start.
- **Cloud Run (1):** service scaling (concurrency/instance bounds).
- **Scheduler (1):** job triggering. **Cloud Tasks (1):** task enqueue (HTTP target, JSON body, schedule, idempotency key).
- **Cloud Build (1):** build trigger from GCS source with image tags.
- **GKE (2):** node pool listing, node pool resize.
- **Cloud DNS (2):** record change application (additions/deletions), record listing.
- **Vertex AI (2):** streaming generation (SSE aggregated with usage stats), text embeddings (task-type aware).
- **Cloud AI (6):** Vision image annotation (9 feature types), Natural Language sentiment/entity analysis, Speech-to-Text, Text-to-Speech.
- **Ops & data (13):** Error Reporting events/groups, Profiler profiles, AlloyDB clusters/instances, Memorystore instances, VPC networks/subnets/firewalls (with open-ingress flagging)/forwarding rules/Cloud Armor policies, Dataflow jobs, Dataproc clusters, Composer environments.

### Added — Firebase tools
- **Firestore (4):** document update (patch with mask + preconditions), batch write (≤20 ops), aggregation queries (COUNT), index inventory.
- **Rules (3):** ruleset source get/create, release to cloud.firestore/firebase.storage/firebase.database.
- **Hosting (1):** channel listing.
- **FCM (1):** multicast send to ≤50 tokens with per-token results.
- **Management (1):** GCP project linking (addFirebase).

### Added — AI / media / maps / analytics tools
- **Gemini (5):** server-streamed generation (SSE aggregated), token counting, Files API list/get, image generation (image-capable models).
- **YouTube (4):** playlist create, add video to playlist, comment posting, playlist item removal.
- **Maps (4):** Street View panorama metadata, Weather API current conditions, Air Quality, Pollen forecast.
- **Translate (4):** v3 glossary create/list/get/delete.
- **GA4 (3):** Data API run_report (dimensions/metrics/dimension filter), Admin accounts/properties inventory.
- **Search Console (2):** sites list, search analytics query.

### Fixed / Changed
- `google_meta_discover_apis` now reports real manifest-driven approval state (was hardcoded `false`).
- `DISCOVERY_CACHE_DIR` is now actually read/written (Discovery document caching, 24 h TTL, 0600 perms).
- The proxyable official MCP endpoints are now reachable through the generic proxy module instead of only being catalogued.
- `listChanged`/resource-updated notifications emitted for dynamic discovery registration and post-mutation resources.
- `getPrompt` wire arguments coerced to MCP string args (numeric prompt arguments now accept numeric strings).
- Tool execution emits request-scoped progress even through HTTP stateless serving.
- Server version/name bumped to 0.4.0; server instructions updated for prompts/resources/elicitation.

### Project & Docs
- 43 new tests (100 total): full v0.4.0 registration matrix, READ_ONLY symmetry, protocol surface over InMemory transport (capabilities, resources/templates, prompts, completions, subscriptions, confirmation gates), engine progress wiring, multi-user token parsing, rate limiter, response cache TTL/expiry, ENABLED_TOOLS allowlist, discovery inspection + manifest approval + cache persistence, and chain-recording googleapis assertions for 25+ new handlers.
- Smoke scripts assert the new protocol surfaces (capabilities/resources/prompts) and 30+ new tools over both STDIO and HTTP, including resource-metadata and multi-user token flows.
- README, integration catalogue, requirements, architecture, system design, security architecture, setup, deployment, development, roadmap and discovery design docs rewritten for v0.4.0; `.env.example` and `ENABLED_MODULES` defaults updated.

## [0.3.0] — 2026-12-20

The headline release: **full Google Workspace, Google Cloud Platform, and Firebase integration.** The curated tool surface grows from 115 to **170 tools across 47 modules** (134 exposed in the default READ_ONLY posture, 173 total with write-enabled plus approval-gated Discovery tools), and every new module rides the same registry / policy / audit / retry pipeline as the existing ones.

### Added — Firebase (new integration family, 9 modules)
- `firebase:management` — Firebase Management API (v1beta1): `google_firebase_list_projects`, `google_firebase_list_apps` (searchApps), `google_firebase_get_admin_sdk_config`.
- `firebase:firestore` — Firestore v1 with a Firebase-first surface: `list_collections` (listCollectionIds), `list_documents`, `get_document`, `run_query` (structured queries with field filters/ordering/limit), `create_document` (typed field wrapping), `delete_document`.
- `firebase:database` — Realtime Database: `list_instances` (Firebasedatabase v1beta) plus REST data access over OAuth bearer tokens — `get_data`, `set_data` (4 MB cap) and `delete_data`, all with path-traversal guards (no `.`/`..` segments).
- `firebase:auth` — Identity Toolkit v2 admin surface, PII-free by design: `get_config` (project auth configuration), `list_tenants` (multi-tenant projects).
- `firebase:remoteconfig` — Remote Config v1 via direct REST (googleapis has no client): `get_template` (with ETag) and `update_template` (ETag-conditional publish).
- `firebase:messaging` — FCM v1 `google_firebase_send_message` (token/topic/condition targeting, notification + data payload), confirmation-gated as `external_send` with exactly-one-target validation.
- `firebase:hosting` — Hosting sites (`projects.sites.list`) and releases (`sites.releases.list`).
- `firebase:rules` — Security Rules rulesets and releases inventory.
- `firebase:appdistribution` — App Distribution releases for a registered app.
- New OAuth presets `firebase-read` and `firebase-admin`; Firebase scopes added to `everything-ro`.
- Firebase Dynamic Links is deliberately **not** integrated (service shut down 2025-08-25; API endpoints dead).

### Added — Workspace (4 new services)
- `workspace:keep` — Google Keep API v1: `list_notes`, `get_note`, `create_note`, `delete_note`.
- `workspace:meet` — Meet API v2 (read-only): `get_space`, `list_conference_records`, `get_conference_record`, `list_participants`, `list_transcripts` (scope `meetings.space.readonly`; no space-mutating tools).
- `workspace:script` — Apps Script API v1: `list_processes`, `get_project`, `get_project_content`, `list_deployments`.
- `workspace:groups` — Google Groups via Cloud Identity v1: `list_groups` (customers/… parent), `list_memberships`.
- `workspace-read` / `workspace-rw` presets extended with Keep, Meet, Apps Script and Cloud Identity group scopes.

### Added — Google Cloud Platform (11 new modules)
- `cloud:functions` — Cloud Functions v2 list/get.
- `cloud:scheduler` — Cloud Scheduler jobs list/get.
- `cloud:tasks` — Cloud Tasks queue inventory.
- `cloud:kms` — key rings and crypto keys listing (metadata only, never key material).
- `cloud:gke` — GKE clusters (aggregated `locations/-` listing) and cluster detail.
- `cloud:artifactregistry` — repository inventory.
- `cloud:build` — Cloud Build runs with filters.
- `cloud:dns` — managed zones (DNS v2 API).
- `cloud:spanner` — instance inventory.
- `cloud:bigtable` — instance inventory.
- `cloud:vertex` — Vertex AI: `google_vertex_generate_content` (Gemini on `publishers/google/models`, system instruction, temperature, token caps) and `google_vertex_list_endpoints`.

### Added — Platform / Workflows
- New `workflow:cloud` module with `google_cloud_project_inventory` — a 9-service project sweep (project info, enabled APIs, billing, Storage, BigQuery, Cloud Run, GKE, Spanner, Bigtable) with structured partial-failure reporting, mirroring the Workspace workflow semantics.
- `runSteps` workflow helper exported for reuse across workflow modules.

### Added — Project & Docs
- 27 new tests (57 total) covering: full registration matrix for all new modules, READ_ONLY hide/show symmetry, chain-recording `googleapis` proxy assertions for every new handler (params, parents, request bodies), Remote Config + Realtime Database direct-REST assertions with mocked fetch and bearer tokens, FCM confirmation gate and exactly-one-target validation, RTDB path-traversal rejection, and the cloud inventory workflow partial-failure contract.
- Smoke scripts extended to assert the new Keep / Meet / Apps Script / GKE / Vertex / Firebase / Remote Config / FCM / inventory tools.
- README, integration catalogue, requirements, architecture, system design, security architecture, setup, development, deployment and roadmap docs rewritten and polished for the v0.3.0 coverage matrix; `.env.example` and `ENABLED_MODULES` defaults updated.

### Fixed
- `googleapis` call-signature corrections discovered during expansion (Meet `spaces.list` does not exist in Meet API v2 — dropped in favour of conference-record tools; Firebase Management `projects.list` returns `results`, not `firebaseProjects`; Firestore document creation is `documents.createDocument`; Keep note creation wraps content in `body.text.text`; Artifact Distribution app ids allow `:` in their resource names).
- Tool title typo (`  List Cloud Scheduler Jobs`).

## [0.2.0] — 2026-12-20

### Fixed
- CI workflow `branches:` typo (`ain]` → `[main]`).
- `engines.node` relaxed to `>=24.0.0`: CVE-2026-143945 (V8 `JSON.parse` use-after-free) only affects Node 26.0.0–26.15.0, so Node 24 LTS is safe; 26.15.1 remains the recommended version (`.nvmrc` unchanged).
- Added the missing MIT `LICENSE` file.
- Implemented the previously dead `GOOGLE_CLOUD_PROJECT` / `GOOGLE_APPLICATION_CREDENTIALS` config: the execution engine now falls back to Application Default Credentials (service account / workload identity) when no OAuth account is stored for the alias — enabling headless Cloud tooling.
- Firestore `documents.list` call signature corrected (`parent` + `collectionId`).
- Gmail attachment tool no longer reads non-existent fields on the attachment body schema; filename passes through as an optional parameter.
- Null-vs-undefined strictness fixes across Gmail/Docs/Sheets result mapping.

### Added — Workspace
- Gmail: `read_message_body` (decoded text), `list_threads`, `get_thread`, `list_labels`, `get_attachment`, `reply_to_message`, `create_draft`, `modify_labels`, `trash_message`.
- Drive: `get_file`, `download_file` (Docs export to text/CSV, 8 MB cap), `upload_file`, `create_folder`, `copy_file`, `share_file` (confirmation-gated).
- Docs: `read_text` (plain-text + tables extraction), `insert_text` (indexed insert or append).
- Sheets: `get_spreadsheet` (metadata), `create_spreadsheet`, `append_rows`, `clear_range`.
- Calendar: `get_event`, `list_calendars`, `update_event`, `delete_event`, `freebusy`, Meet conferencing on create.
- Tasks: `complete_task`, `delete_task`.
- Chat: `list_members`, `send_message` (confirmation-gated).
- People: `list_connections`, `get_profile`.
- Forms: `get_form`, `list_responses` (new module `workspace:forms`).

### Added — Cloud
- Storage: `get_object_metadata`, `download_object` (4 MB cap), `upload_object`, `delete_object`.
- BigQuery: `list_tables`, `get_table`, `insert_rows` (streaming insertAll).
- New `cloud:platform` module (cloud-platform scopes): projects.get, Pub/Sub topics/subscriptions/publish, Cloud Run list/get service, Compute list instances (zonal + aggregated), IAM service accounts, Secret Manager list (metadata only), Firestore documents, Monitoring alert policies, Cloud SQL instances, project billing info, enabled APIs listing, billing SKUs.

### Added — AI & Services (API-key based)
- New `ai:gemini` module on the Gemini API Interactions endpoint (`POST /v1beta/interactions`): `google_gemini_generate` (system instruction, temperature, JSON response schema), `google_gemini_list_models`, `google_gemini_embed`.
- New `services:search` module: `google_translate_text`, `google_translate_list_languages`, `google_customsearch_web_search` (Programmable Search Engine), `google_books_search`, `google_books_get_volume`.

### Added — Maps & Media
- Maps: Routes API `get_directions` and `distance_matrix` (v2, field-mask based), `nearby_search`, `place_details`, `reverse_geocode`, `timezone`, `elevation`, `validate_address`.
- YouTube: `get_videos`, `get_channels`, `list_playlist_items`, `list_comments`, `list_subscriptions`.

### Added — Platform / MCP
- Every tool result now carries `structuredContent` alongside the JSON text content.
- Server `instructions` populated for `initialize` (risk levels, `_account`/`_confirm` protocol, untrusted content note).
- New `google_meta_list_tools` meta tool (service filter, risk levels, scopes).
- `MCP_TOOL_TIMEOUT_MS` env knob (default 30 s) wired into the execution engine.
- STDIO transport now registers approved Discovery tools like HTTP does.
- `GOOGLE_GEMINI_API_KEY`, `GOOGLE_CSE_CX`, `GOOGLE_CSE_KEY` env config.
- Expanded OAuth scope presets: `gcp-read`, `gcp-platform-read`, `everything-ro` and an enriched `workspace-rw`/`workspace-read` set (Slides, Tasks, Chat, People, Forms).
- Verified and expanded the official Google remote MCP endpoint catalogue (Workspace GA servers, 30+ Cloud products, Maps tools, Developer Knowledge) with sources cited.
- Developer Knowledge proxy now exposes all three upstream tools: `search_documents`, `get_documents`, `answer_query`.
- New workflow: `google_workspace_daily_digest` (calendar today + unread mail + tasks + Drive changed today).

### Added — Project
- 15 new tests (30 total): expanded registration matrix, READ_ONLY hide/show symmetry, Gemini/Translate/Books/Maps mocked HTTP assertions, ADC fail-closed behaviour, daily-digest partial failure semantics, token store regression.
- `examples/` client configuration snippets for Claude Desktop, VS Code and Cursor.
- `CHANGELOG.md`, `LICENSE`, refreshed README (coverage matrix), `.env.example`, integration catalogue and setup docs.
- Discovery approval manifest seeded with three vetted public APIs (PageSpeed Insights, Translate languages, Books volumes) as templates for further expansion.

## [0.1.0] — initial snapshot
- Core platform: registry, policy engine, execution engine with retry/timeout, OAuth + PKCE manager, AES-256-GCM token store, STDIO + Streamable HTTP transports, discovery engine, 30 curated tools, 15 tests.
