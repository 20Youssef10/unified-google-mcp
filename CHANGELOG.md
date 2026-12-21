# Changelog

All notable changes to this project are documented in this file. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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
