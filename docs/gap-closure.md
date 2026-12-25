# Google API & Service Coverage — Gap Closure (v0.11.0)

This document records how `unified-google-mcp` closes the gaps catalogued in the 2026-12-24 audit (`docs/review/Missing Google Apis And Services.md`, gitignored). All entries were generated or verified against live primary sources: `discovery.googleapis.com/discovery/v1/apis`, per-API `$discovery/rest` documents, `docs.cloud.google.com/mcp/supported-products`, and Google developer REST references.

## 1. Official Google-managed remote MCP endpoints

`src/integrations/mcp-proxy/official-endpoints.ts` now registers **95** globally resolvable `https://*.googleapis.com` MCP endpoints (up from 29); all **95** are accepted by the `google_proxy_list_tools` / `google_proxy_call_tool` `server` schema (`PROXYABLE_CLOUD_ENDPOINTS` holds the 82 non-Workspace/non-API-key entries). This includes every endpoint named in the audit plus the full `aiplatform.googleapis.com/mcp/{notebook,endpoints,models,tuning,retrieval,evaluation,generate,predict,prompts}` toolset family and the Google MCP servers (Android Management, Design, Health Developer, Google Home, Pay & Wallet Developer, Stitch).

Regional templated endpoints (`*.REGION.rep.googleapis.com`) are deliberately not enumerated as static constants; global endpoints are used, and `OfficialGoogleMcpConnector` continues to enforce the `https://*.googleapis.com` origin check. `google_proxy_call_tool` remains `external_send` with fixed per-endpoint scopes (no caller-selectable scope escalation).

## 2. Approval-gated Discovery manifest

`config/discovery-approved.json` expanded from **80** to **574** entries (510 read-only, 64 write) spanning **254** Google Discovery APIs. Every new entry was generated from a live Discovery document — exact `rootUrl`, `pathTemplate`, `methodId`, `httpMethod` and `requiredScopes` — with the following security invariants:

- `riskLevel: 'read'` only for `GET` methods, or for explicitly reviewed read-only POST compute/query methods listed in `READ_ONLY_NON_GET_METHODS` (`src/discovery/discovery-engine.ts`).
- Read tools never require a write-capable OAuth scope; every read scope is covered by `SCOPE_PRESETS['everything-ro']`. GET endpoints whose Discovery document lists only `cloud-platform` are mapped to `cloud-platform.read-only`, matching existing curated Cloud tools. Methods whose only scopes grant write authority are classified `write` and excluded from `READ_ONLY`.
- `buildSafeDiscoveryUrl` now supports Discovery's `{+name}` / `{+parent}` resource paths, encoding each segment individually and rejecting `..`, `?`, `#` and `\`, with an origin assertion.
- **5 upstream-unavailable Discovery APIs** (`mybusinessqanda`, `contentwarehouse`, `datalabeling`, `rapidmigrationassessment`, `poly`) returned 404/502 from Google's Discovery service and are not fabricated.

## 3. Non-Discovery Google platforms (`platforms:google`)

`src/integrations/platforms/google-platforms.ts` adds 17 curated tools with fixed hosts, fixed scopes, `redirect: 'error'`, abort signals and capped bodies:

| Family | Tools | Notes |
| --- | --- | --- |
| Google Photos Picker | `create_session`, `get_session`, `delete_session`, `list_media_items` | User OAuth `photospicker.mediaitems.readonly`; service accounts unsupported |
| Route Optimization | `optimize_tours` | Billable POST, `write` + `billable: true` |
| Aerial View | `lookup_video_metadata`, `render_video` | Billable render is `write` |
| Map Tiles | `create_session` | Session token for 2D/Street View tiles; billable POST |
| Static Maps | `static_map`, `street_view_static` | Base64 image with 512 KB cap |
| Isochrones | `isochrones_generate` | Billable POST, `write` + `billable: true` |
| Model Armor | `list_templates`, `sanitize_user_prompt`, `sanitize_model_response` | Safety screening via regional `modelarmor.<location>.rep.googleapis.com` (global host unsupported upstream; `global` location rejected) |
| Cloud Quotas | `list_quota_infos`, `list_quota_preferences` | `cloud-platform.read-only` |
| Google Ads v26 | `ads_search` | GAQL reporting; optional `loginCustomerId`; developer tokens sunset 2026-09-09 |

Google Home / Google Pay & Wallet / Stitch / Health Developer / Design / Android Management are exposed through the expanded official remote MCP proxy catalogue (§1).

## 4. Deliberate exclusions

Deprecated or legacy APIs (`firebasedynamiclinks`, `deploymentmanager`, `pubsublite`, `poly`, `libraryagent`, `acceleratedmobilepageurl`, `prod_tt_sasportal`/`sasportal`, `doubleclickbidmanager`) are not added as curated tools; those with live Discovery documents remain available through the approval-gated manifest without endorsement.

## 5. Verification

`test/gap-closure.test.ts` (with the committed audit snapshot `test/fixtures/gap-audit.json`, since `docs/review/` is gitignored) asserts the audit endpoint coverage, Discovery API coverage, T-1 scope/risk invariants, `{+param}` path safety, manifest execution and curated platform tool behaviour.

Resulting derived catalog: **652 curated tools across 81 modules**, **574 approval-gated Discovery entries**, **781 exposed in `READ_ONLY=true`**, **1217 default write-enabled** and **1226 with all opt-ins** (verified by `scripts/check-docs.mjs` and `scripts/derive-counts.mjs`). Full verification runs through GitHub Actions (`CI`, `CodeQL`, `Secret scan`).
