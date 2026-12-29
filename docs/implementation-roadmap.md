# Implementation Roadmap

Milestones are sequential where dependencies exist and carry explicit acceptance criteria and complexity estimates (no speculative calendar dates). Status: **M1–M11 delivered** (v0.5.0).

## M1 — Project Foundation (`Complexity: Low`)
- **Objectives:** Initialise Node.js `>=26.15.1`, strict TypeScript `7.1.2`, linting/formatting, Zod config loader, Pino redacted logger, and Vitest `5.1.2`.
- **Tasks:** Create `package.json`, `tsconfig.json` (with `"types": ["node"]`), `vitest.config.ts`, `src/config/`, `src/logging/`, basic unit tests.
- **Dependencies:** Node.js `26.15.1` LTS installed; Stage 5 approval.
- **Expected files:** `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/config/env.ts`, `src/logging/logger.ts`.
- **Acceptance criteria:** `npm run typecheck`, `npm run lint`, `npm test` pass cleanly; logger redacts token/secret fields in tests.
- **Risks:** TypeScript 7 ecosystem plugin compatibility (mitigate by checking eslint/tsx versions on install).

## M2 — Core MCP Engine (`Complexity: Medium`)
- **Objectives:** Build MCP SDK v2 server lifecycle, dual transports (`stdio` + zero-framework `node:http` Streamable HTTP), Unified Tool Registry, and Execution Engine.
- **Tasks:** Implement `src/registry/`, `src/engine/`, `src/security/policy.ts`, `src/transport/stdio.ts`, `src/transport/http.ts`, `src/server/create-server.ts`, plus a built-in `google_meta_health` tool.
- **Dependencies:** M1.
- **Acceptance criteria:** End-to-end MCP client (`@modelcontextprotocol/client@2.6.0`) connects over both STDIO and Streamable HTTP (`createMcpHandler`), lists tools, executes health check, handles invalid Zod args, retries `429`/`5xx`, and enforces confirmation guard.
- **Testing:** Protocol round-trip tests, registry tier/readOnly filtering, retry/backoff & timeout tests, HTTP size-limit & origin checks.

## M3 — Authentication & Identity (`Complexity: High`)
- **Objectives:** Multi-account OAuth 2.0 + PKCE manager, AES-256-GCM file-backed `TokenStore`, single-flight refresh, `CredentialProvider` (OAuth + Service Account / ADC), and CLI auth commands.
- **Tasks:** Implement `src/auth/`, `src/cli/auth.ts`, scope preset definitions (flagging restricted scopes).
- **Dependencies:** M1, M2.
- **Acceptance criteria:** Mocked OAuth PKCE exchange, encrypted round-trip persistence with `0600` perms, concurrent refresh triggers only one token call, `invalid_grant` maps cleanly to `AUTH_REQUIRED`.
- **Risks:** Token file corruption on crash (mitigate with atomic temp-file write + rename).

## M4 — Google Workspace Integrations (`Complexity: High`)
- **Objectives:** Deliver modular core Workspace integrations (Gmail, Drive, Docs, Sheets, Calendar) followed by extended services (Slides, Tasks, Chat, People).
- **Tasks:** Build `src/integrations/workspace/*`, plus optional official MCP proxy hook in `src/integrations/mcp-proxy/`.
- **Dependencies:** M2, M3.
- **Acceptance criteria:** Core tools registered with strict Zod schemas, `readOnly` disables mutating ops, `external_send`/`destructive` tools enforce confirmation gate, mocked Google API integration tests pass.
- **Testing:** Unit + mocked API tests covering pagination, empty results, `403` scope denied, and prompt-injection field wrapping.

## M5 — Dynamic API Discovery Engine (`Complexity: Medium`)
- **Objectives:** Fetch, parse, validate, and approval-gate Google API Discovery Service `v1` documents.
- **Tasks:** Implement `src/discovery/` (`fetcher`, `parser`, `schema-builder`, `approval-store`, `rest-adapter`) and read-only meta tools (`google_meta_discover_apis`, `google_meta_inspect_api`).
- **Dependencies:** M2, M3.
- **Acceptance criteria:** Unapproved APIs never appear in `tools/list`; SSRF/path-traversal attempts rejected; approved manifest entry executes cleanly via mocked HTTP.

## M6 — Additional Google Services (`Complexity: Medium–High`)
- **Objectives:** Integrate Google Cloud (official MCP proxy for BigQuery, Cloud Storage, Cloud Run, Logging/Monitoring), Maps Platform, YouTube Data API v3 (direct REST), and Developer Knowledge MCP.
- **Tasks:** Implement `src/integrations/cloud/`, `src/integrations/maps/`, `src/integrations/media/youtube/`, `src/integrations/developer/`.
- **Dependencies:** M2, M3, M4 patterns stabilised.
- **Acceptance criteria:** Each module passes standalone contract, auth-mode (IAM/API key/OAuth), and mocked error-handling tests; Secret Manager disabled by default.

## M7 — Cross-Service Workflow Engine (`Complexity: Medium`)
- **Objectives:** Composable multi-service workflows (e.g., `google_workspace_prepare_project_report`, meeting briefs from Gmail + Calendar, Docs generation from Sheets).
- **Tasks:** Implement `src/workflows/` runner with per-step permission checks, explicit partial-failure summaries, and execution state tracking.
- **Dependencies:** M4 (and M6 for Cloud/Maps workflows).
- **Acceptance criteria:** Partial failure returns completed steps plus structured failed-step details; no workflow bypasses per-tool risk/confirmation policies.

## M8 — Production Readiness (`Complexity: Medium`)
- **Status:** Delivered in v0.2.0.
- **Objectives:** Security audit, container hardening, documentation completion, release verification.
- **Tasks:** Audit dependencies (`npm audit`), verify Docker build on `node:26.15.1-alpine`, run full CI suite, finalise live-test checklist distinguishing mocked vs. live-verified integrations.
- **Dependencies:** M1–M7.
- **Completion conditions:** All tests, typecheck, and lint green; container health check passes; final status report accurately categorises implemented vs. mocked vs. planned features.

## M9 — Full Workspace / Cloud / Firebase Expansion (`Complexity: High`) — **v0.3.0, delivered**
- **Objectives:** Complete the three headline families: every major Google Workspace service, the broader Google Cloud Platform surface, and the full Firebase admin suite.
- **Delivered:**
  - Workspace: Keep (v1), Meet (v2, read-only), Apps Script (v1), Google Groups (Cloud Identity v1).
  - Cloud: Functions (v2), Scheduler (v1), Tasks (v2 queues), KMS (v1, metadata only), GKE (v1), Artifact Registry (v1), Cloud Build (v1), Cloud DNS (v2), Spanner (v1), Bigtable (v2), Vertex AI (v1 incl. Gemini `generateContent` on publisher models).
  - Firebase: Management (v1beta1), Firestore (v1 queries + document CRUD), Realtime Database (v1beta instances + REST data access), Authentication admin (Identity Toolkit v2, PII-free), Remote Config (direct REST v1, ETag-conditional), Cloud Messaging (FCM v1, confirmation-gated), Hosting (v1beta1), Rules (v1), App Distribution (v1).
  - Workflows: `google_cloud_project_inventory` (9-service sweep with partial-failure reporting).
  - Auth: `firebase-read` / `firebase-admin` presets; Workspace presets extended; Firebase scopes in `everything-ro`.
- **Acceptance criteria (met):** 57 tests green incl. 27 new (registration matrix, chain-recording `googleapis` assertions per handler, direct-REST Remote Config / RTDB mocks with bearer tokens, FCM confirmation gate, RTDB path-traversal rejection, cloud inventory workflow contract); smoke scripts assert the new tools; typecheck clean; tool counts verified (170 curated / 134 read-only / 137 incl. discovery tools).
- **Follow-ups (M10 candidates):** ✅ all delivered in v0.4.0 — Firestore aggregation queries (`runAggregationQuery`), Vertex AI streaming, GKE node pools, Firebase Rules `getRuleset` source payloads, Discovery manifest expansion (6 seeds + CLI).

## M10 — MCP Protocol Completeness & Full API Integration (`Complexity: High`) — **v0.4.0, delivered**
- **Objectives:** Close every protocol and platform gap identified in the v0.3.0 review: full MCP feature surface (resources, prompts, completions, logging, progress, subscriptions, listChanged, sampling/elicitation), multi-user HTTP auth, rate limiting, response caching, per-tool allowlists, wiring the official remote MCP proxies, the missing `google_meta_inspect_api` tool, manifest-driven discovery approval, the `DISCOVERY_CACHE_DIR` cache, and a discovery CLI — plus the full CRUD/management expansion across Workspace, Cloud, Firebase, AI, Maps, Media and Analytics.
- **Delivered:**
  - **Protocol:** resources + 8 URI templates, 6 prompts with `completable()` account autocompletion, logging stream, progress notifications end-to-end, resource subscriptions + `resources/updated`, `tools/list_changed`, elicitation-first confirmation, RFC 9728 resource metadata, multi-user bearer tokens with request-scoped account binding.
  - **Platform:** `ENABLED_TOOLS` allowlist (registration + execution), `MCP_RATE_LIMIT_RPM`, `MCP_READ_CACHE_TTL_MS`/`MAX_ENTRIES`, `MCP_PROXY_ENABLED`, official remote MCP proxy module (Workspace GA + Cloud products), discovery inspection + caching + CLI.
  - **Workspace:** Gmail filters/vacation/send-as/forwarding/batch ops; Drive permissions/comments/revisions/shared drives/move-rename; Docs/Sheets/Slides batchUpdate editing suites; Calendar RSVP/ACL/calendar CRUD/instances; Tasks full CRUD + move; Chat spaces/messages/threads; People contact CRUD + groups; Forms batchUpdate + watches; Keep update/archive; Meet transcript/participant detail; Apps Script run/create/update/deploy; Groups create/delete/membership; Admin SDK Directory/Reports; Vault; Classroom.
  - **Cloud:** BigQuery dataset/table/job management; Storage bucket CRUD/copy/IAM; Logging sinks/metrics; Monitoring time-series + alert policies; IAM get/set (etag-guarded); Compute start/stop; Cloud Run scaling; Scheduler triggering; Cloud Tasks enqueue; Cloud Build trigger; GKE node pools/resize; Cloud DNS changes; Vertex AI streaming + embeddings; Vision/NL/Speech/TTS; Error Reporting; Profiler; AlloyDB; Memorystore; VPC networking inventory; Dataflow/Dataproc/Composer.
  - **Firebase:** Firestore update/batchWrite/aggregation/indexes; Rules source get/create/release; Hosting channels; FCM multicast; project linking.
  - **AI/media/maps/analytics:** Gemini streaming/countTokens/files/image generation; YouTube playlists/comments; Street View metadata + Weather/Air Quality/Pollen; Translate v3 glossaries; GA4 reports + Search Console.
- **Acceptance criteria (met):** 100 tests green (43 new: protocol surface over InMemory transport, engine progress wiring, multi-user token parsing, rate limiter, response cache TTL, ENABLED_TOOLS, discovery inspect + manifest approval + cache persistence, chain-recording handler assertions for 25+ new tools); both smoke scripts assert the protocol surfaces and 30+ new tools; typecheck clean; tool counts verified (335 curated / 219 read-only / 341 incl. discovery).
- **Deliberately not integrated:** Google Photos Library API (consumer API with restricted OAuth verification; no googleapis client), Play Developer API / Ads API / Merchant Center / Business Profile (partner-credential programmes), Blogger (shut down), Cloud Source Repositories (deprecated 2025), Crashlytics issue management + App Check admin + Test Lab + Extensions (no stable public REST surface — documented), Google Classroom student-submission grading (write paths need admin policy), Cloud Trace span listing (v1 deprecated; v2 requires trace-id-level calls — future candidate).

## M11 — Streaming Tool Results, OAuth 2.1 Authorization Server & Deferred API Surface (`Complexity: High`) — **v0.5.0, delivered**
- **Objectives:** Deliver every M11 candidate from the v0.4.0 review: SSE-chunked streaming tool results, the full OAuth 2.1 authorization-server flow on the HTTP transport, Document AI, Vertex AI batch prediction + tuning jobs, Cloud Trace span queries, Classroom coursework/submission write paths, the log-based alerting and cross-service audit digest prompts, and the Discovery manifest expansion pack.
- **Delivered:**
  - **Streaming tool results:** `_stream: true` on streaming tools delivers each generation chunk live as an MCP `notifications/message` stream event (SSE events on HTTP, JSON-RPC notifications on STDIO) with the aggregated result — including a `stream` summary — still returned at the end; `notifyStreamChunk` rides the engine's `ExecutionContext` and is stripped server-side like the other meta-arguments.
  - **OAuth 2.1 authorization server:** RFC 8414 metadata, RFC 7591/7592 dynamic client registration (public + confidential, hashed secrets, loopback redirects), authorization-code + PKCE flow relayed to Google (opaque pending ids; the client's state never reaches Google), token endpoint with S256 verification and replay revocation, refresh grants, RFC 7009 revocation; issued tokens authenticate `/mcp` and bind to the authorized Google account. `MCP_HTTP_OAUTH_SERVER_ENABLED` gates the surface (default off).
  - **Cloud:** Document AI (5 tools), Vertex AI batch prediction + tuning jobs (8 tools), Cloud Trace span queries + v2 span ingestion (3 tools).
  - **Workspace:** Classroom coursework create/update + student submissions list/get/grade/return (6 tools).
  - **Prompts:** `log-alerting-review`, `cross-service-audit-digest` (8 recipes total).
  - **Discovery expansion pack:** 20 verified read-only entries (26 manifest entries total) across YouTube, Calendar, Tasks, Gmail, Drive, Sheets, BigQuery, Storage, Compute, Analytics Admin, Books, the Gemini API and Civic Information.
- **Acceptance criteria (met):** 146 tests green (46 new: registration matrix + READ_ONLY symmetry for all 22 new tools, chain-recording `googleapis` assertions per handler, engine-level streaming chunk ordering + cumulative counts + `notifications/message` delivery over InMemory transport + quiet default, the full OAuth authorization-server flow incl. DCR validation, Google relay, PKCE failure/replay/cross-client rejection, refresh + revocation, RFC 7592 management and TTL expiry, prompt rendering, manifest entry execution with auth headers and path substitution); both smoke scripts assert the new surfaces (HTTP: AS metadata, DCR, authorize relay, token errors; STDIO: 12 new M11 tools, 11 discovery expansion tools, 2 new prompts); typecheck clean; tool counts verified (357 curated / 225 read-only / 383 incl. discovery).
- **Deliberately not integrated (unchanged from v0.4.0, still documented):** Google Photos Library API, Play Developer API / Ads API / Merchant Center / Business Profile, Blogger, Cloud Source Repositories, Crashlytics issue management + App Check admin + Test Lab + Extensions, Classroom student-submission grading for admin-policy deployments (the teacher-scope write paths shipped here), Cloud Trace v2 read endpoints (v2 exposes writes only — queries ride the deprecated v1 read surface).

## M12 — Audit Response: Spec Alignment, Scaling & 2027 Readiness (`Complexity: Medium`) — **v0.6.0, delivered**

The line-by-line external review of v0.5.0 identified protocol-alignment gaps, context-window scaling costs, Workspace 2027 compliance risks and concrete bugs. This milestone addresses the P0/P1/P2 items; P3 (deep tool coverage) remains future work.

- **P0 — quick fixes (delivered):** meta-parameter schemas scoped per tool (`_confirm` only on mutating tools, `_stream` only on the two streaming tools); the `calendar://calendars/{calendarId}/events/{eventId}` resource template (plus a fixed primary-calendar shorthand); scoped `ResponseCache.invalidateService(account, service)` instead of the global clear; accurate `idempotentHint` via an idempotent-write verb list; `notifyStreamChunk` re-attached on the elicitation retry path; the v0.4.0 phantom sampling changelog claim corrected.
- **P1 — 2027 readiness & scale (delivered):** progressive tool discovery (`google_meta_search_tools`, `google_meta_get_tool_schema`, `google_meta_invoke_tool` + `MCP_DEFERRED_TOOLS`); the OAuth authorization-server state extracted behind a pluggable `OAuthStateStore` with an encrypted `FileOAuthStateStore` (`MCP_HTTP_OAUTH_STATE_PATH`); `PROXYABLE_CLOUD_ENDPOINTS` wired for Agent Registry, AlloyDB, API Keys and Cloud Billing; 30-day cached-data clamp plus `purgeAccount`/`purgeWorkspace` on revocation, client deletion and HTTP shutdown.
- **P2 — MCP `2026-07-28` parity (delivered):** MCP Tasks extension (`io.modelcontextprotocol/tasks` handlers `tasks/list`/`get`/`cancel`/`result` plus `google_task_*` tools backed by LRO task handles on Vertex batch prediction and tuning creation results); `outputSchema` declared on every tool; cache-hit metadata (`cache: {hit, ttlMs, scope}`); streaming chunks dual-delivered on `notifications/message` (legacy) and the non-deprecated `google/tool_chunk` vendor notification; W3C `traceparent`/`tracestate`/`baggage` capture into audit logs; CIMD onboarding (URL `client_id` document fetch + `POST /oauth/client-metadata` vendor extension) incl. RS256/ES256-signed software statements verified against the trusted publisher JWKS (DCR kept as the deprecated legacy path, DCR client ids protected from cross-protocol hijack).
- **Acceptance criteria (met):** 169 tests green (23 new); both smoke scripts assert the v0.6.0 surfaces (meta search/schema over STDIO, the calendar-scoped template, the new tool set; OAuth AS endpoints over HTTP); typecheck clean; tool counts verified at v0.5.0 (historical: 363 curated / 230 read-only / 389 incl. discovery; current v0.8.0 read-only count is 268 after billable/sensitive/destructive reclassification and the P0/P1 capability additions (Cloud write + most security APIs are write/destructive)).
- **Deferred to P3 (future):** transparent `WORKSPACE_TRANSPORT=official_mcp` routing with REST fallback (the proxy module remains a manual side-door until Google's February 2027 mandate lands closer); deep tool coverage (Gmail `history.list`/drafts CRUD/labels create, Drive shared-drive CRUD/watches, Meet spaces/recordings/transcript entries, Chat reactions/attachments, Keep checklists, Admin user management, Spanner/Bigtable/Cloud SQL schema reads and mutations, Secret Manager gated CRUD, Vertex Vector Search/RAG, Gemini Files upload/Context Caching/Batch API, YouTube captions/Analytics/Live, Maps Places Autocomplete/Solar/Route Optimization, reCAPTCHA Enterprise, IAP, Certificate Manager, Cloud Deploy); webhooks/Pub/Sub event ingestion; Redis/Firestore/Secret-Manager OAuth state store backends; MCP Apps interactive resources; OTel export; `sampling`/`createMessage` (never wired — the changelog claim was corrected rather than implemented); BigQuery preflight byte/cost estimator; circuit breakers and server-wide dry-run mode.

## M13 — Deferred Roadmap, Agent Onboarding & Client Polish (`Complexity: Medium`) — **v1.1.0, delivered**

- **Objectives:** Deliver the deferred items from the v1.0.3 audit remediation plan, improve the MCP surface for coding agents, and make installation/setup straightforward across MCP clients.
- **Delivered:**
  - Split the non-Discovery platform module by family (`src/integrations/platforms/google-*.ts`) and extracted default module registration into `src/server/module-manifest.ts`.
  - Added allowlisted regional Google remote MCP endpoint resolution (`REGIONAL_GOOGLE_MCP_ENDPOINTS`, `resolveRegionalMcpEndpoint`) and optional `region` on `google_proxy_list_tools` / `google_proxy_call_tool`; verified that Model Armor is not an MCP server and documented regional-only services (Dataflow, Composer, Chronicle, Secure Source Manager) and per-service location rules.
  - Added encrypted Redis/Upstash/Firestore OAuth state adapters, `DistributedRateLimiter`/`UpstashRateLimitStore`, env wiring (`MCP_HTTP_OAUTH_STATE_BACKEND`, `MCP_RATE_LIMIT_BACKEND`, Upstash/Firestore settings), and fail-closed HTTP behavior.
  - Added `clients`, `setup`, and `doctor` CLI commands with config generation/merge for 26 clients, serve flags, versioned meta health, agent instructions, and the `google://guide/coding-agents` resource.
  - Added quickstart/client/troubleshooting docs, `llms.txt`, `AGENTS.md`, agent skill, and expanded client examples.
- **Remaining non-goals / upstream:** active-active OAuth authorization-server state synchronisation (shared stores persist snapshots; sticky sessions or external coordination still required), further splitting of the remaining large modules (`authorization-server.ts`, `gcp-ops.ts`, `admin-identity.ts`, `http.ts`), and the upstream `node-domexception` deprecation (all published versions deprecated; latest google-auth-library chain still depends on it).
