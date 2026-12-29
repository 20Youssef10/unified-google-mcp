# Google API & Service Coverage — Gap Closure (v0.11.0 → v1.0.0)

This document records how `unified-google-mcp` closes the gaps catalogued in the 2026-12-24 audit (`docs/review/Missing Google Apis And Services.md`, gitignored). All entries were generated or verified against live primary sources: `discovery.googleapis.com/discovery/v1/apis`, per-API `$discovery/rest` documents, `docs.cloud.google.com/mcp/supported-products`, and Google developer REST references.

## 1. Official Google-managed remote MCP endpoints

`src/integrations/mcp-proxy/official-endpoints.ts` now registers **95** globally resolvable `https://*.googleapis.com` MCP endpoints (up from 29); all **95** are accepted by the `google_proxy_list_tools` / `google_proxy_call_tool` `server` schema (`PROXYABLE_CLOUD_ENDPOINTS` holds the 82 non-Workspace/non-API-key entries). This includes every endpoint named in the audit plus the full `aiplatform.googleapis.com/mcp/{notebook,endpoints,models,tuning,retrieval,evaluation,generate,predict,prompts}` toolset family and the Google MCP servers (Android Management, Design, Health Developer, Google Home, Pay & Wallet Developer, Stitch).

In v1.1.0, allowlisted regional endpoint templates were added alongside the 95 global endpoints: `google_proxy_list_servers` returns `regionalServers`, and `google_proxy_list_tools` / `google_proxy_call_tool` accept an optional `region`. Supported regional services are Agent Registry, AlloyDB, Apigee API hub, Audit Manager, CX Agent Studio (`us`/`eu`), Cloud SQL, Dataflow, Composer, Chronicle, Secure Source Manager, and Vertex AI/Agent Platform toolsets; locations are validated per service and resolved to `*.rep.googleapis.com` or `<region>-aiplatform.googleapis.com` hosts. `modelarmor.<location>.rep.googleapis.com` is the Model Armor REST/gRPC API (not an MCP server), so it is intentionally absent from the MCP proxy and exposed through curated Model Armor tools instead. `OfficialGoogleMcpConnector` enforces the `https://*.googleapis.com` origin check, and `google_proxy_call_tool` remains `external_send` with fixed per-endpoint scopes (no caller-selectable scope escalation).

## 2. Approval-gated Discovery manifest

`config/discovery-approved.json` expanded from **80** to **574** entries in v0.11.0, and to **1472** entries (843 read-only, 513 write, 116 destructive) spanning **255** Google Discovery APIs in v1.0.0 via the reproducible `scripts/expand-discovery-manifest.mjs` generator. Every `pathTemplate` is canonicalised against live Discovery `servicePath` values, and `scripts/check-discovery-drift.mjs` verifies 0 contract drifts and 0 unreachable Discovery documents. Every new entry was generated from a live Discovery document — exact `rootUrl`, `pathTemplate`, `methodId`, `httpMethod` and `requiredScopes` — with the following security invariants:

- `riskLevel: 'read'` only for `GET` methods, or for explicitly reviewed read-only POST compute/query methods listed in `READ_ONLY_NON_GET_METHODS` (`src/discovery/discovery-engine.ts`).
- Read tools never require a write-capable OAuth scope; every read scope is covered by `SCOPE_PRESETS['everything-ro']`. GET endpoints whose Discovery document lists only `cloud-platform` are mapped to `cloud-platform.read-only`, matching existing curated Cloud tools. Methods whose only scopes grant write authority are classified `write` and excluded from `READ_ONLY`.
- `buildSafeDiscoveryUrl` now supports Discovery's `{+name}` / `{+parent}` resource paths, encoding each segment individually and rejecting `..`, `?`, `#`, `\` and leading `//`, preserving base path prefixes, with an origin assertion.
- **5 upstream-unavailable Discovery APIs** (`mybusinessqanda`, `contentwarehouse`, `datalabeling`, `rapidmigrationassessment`, `poly`) returned 404/502 from Google's Discovery service and are not fabricated.

## 3. Non-Discovery Google platforms (`platforms:google`)

`src/integrations/platforms/google-platforms.ts` adds 26 curated tools in v1.0.0 (17 in v0.11.0 + 5 Google Photos Library + 4 Google Ad Manager REST v1) with fixed hosts, fixed scopes, `redirect: 'error'`, abort signals and capped bodies:

| Family | Tools | Notes |
| --- | --- | --- |
| Google Photos Picker | `create_session`, `get_session`, `delete_session`, `list_media_items` | User OAuth `photospicker.mediaitems.readonly`; service accounts unsupported |
| Google Photos Library | `upload_bytes`, `create_media_items`, `create_album`, `list_albums`, `get_media_item` | Post-2025 scopes `photoslibrary.appendonly` / `photoslibrary.readonly.appcreateddata` (app-created content only) |
| Google Ad Manager REST v1 | `list_networks`, `list_orders`, `list_line_items`, `run_report` (+50 Discovery entries) | GA 2026-12-08; `admanager.readonly` scope; SOAP deprecated |
| Route Optimization | `optimize_tours` | Billable POST, `write` + `billable: true`; OAuth scope `cloud-platform` (API keys rejected upstream) |
| Aerial View | `lookup_video_metadata`, `render_video` | Billable render is `write`; API key sent in `X-Goog-Api-Key` header |
| Map Tiles | `create_session` | Session token for 2D/Street View tiles; billable POST; API key in `X-Goog-Api-Key` header |
| Static Maps | `static_map`, `street_view_static` | Base64 image with 512 KB cap; legacy endpoints require `key` query parameter (`X-Goog-Api-Key` ignored upstream) |
| Isochrones | `isochrones_generate` | Billable POST, `write` + `billable: true`; API key in `X-Goog-Api-Key` header |
| Model Armor | `list_templates`, `sanitize_user_prompt`, `sanitize_model_response` | Safety screening via regional `modelarmor.<location>.rep.googleapis.com` (global host unsupported upstream; `global` location rejected) |
| Cloud Quotas | `list_quota_infos`, `list_quota_preferences` | `cloud-platform.read-only` |
| Google Ads v26 | `ads_search` | GAQL reporting; optional `loginCustomerId`; developer tokens sunset 2026-09-09 |

Google Home / Google Pay & Wallet / Stitch / Health Developer / Design / Android Management are exposed through the expanded official remote MCP proxy catalogue (§1).

## 4. Deliberate exclusions

Deprecated or legacy APIs (`firebasedynamiclinks`, `deploymentmanager`, `pubsublite`, `poly`, `libraryagent`, `acceleratedmobilepageurl`, `prod_tt_sasportal`/`sasportal`, `doubleclickbidmanager`) are not added as curated tools; those with live Discovery documents remain available through the approval-gated manifest without endorsement.

## 5. Verification

`test/gap-closure.test.ts` (with the committed audit snapshot `test/fixtures/gap-audit.json`, since `docs/review/` is gitignored) asserts the audit endpoint coverage, Discovery API coverage, T-1 scope/risk invariants, `{+param}` path safety, manifest execution and curated platform tool behaviour.

Resulting derived catalog in v1.0.0: **661 curated tools across 81 modules**, **1472 approval-gated Discovery entries**, **1120 exposed in `READ_ONLY=true`**, **2124 default write-enabled** and **2133 with all opt-ins** (verified by `scripts/check-docs.mjs` and `scripts/derive-counts.mjs`). Full verification runs through GitHub Actions (`CI`, `CodeQL`, `Secret scan`).
