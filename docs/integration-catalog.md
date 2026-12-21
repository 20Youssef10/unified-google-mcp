# Integration Catalogue

Curated tools exposed by the Unified Google Ecosystem MCP server, grouped by module. Every tool carries a risk level — `read`, `write`, `destructive`, or `external_send` — surfaced in its description and MCP annotations. `destructive` and `external_send` tools additionally require `_confirm: true` per call.

**Totals:** 170 curated tools across 47 modules — 134 exposed in the default `READ_ONLY=true` posture; write/destructive/external_send tools (36) appear when `READ_ONLY=false`; approval-gated Discovery tools add 3 more by default (extendable via manifest).

## Workspace

| Module id | Service | Tools (risk) |
| --- | --- | --- |
| workspace:gmail | Gmail | search_messages (read), get_message (read), read_message_body (read), list_threads (read), get_thread (read), list_labels (read), get_attachment (read), send_message (external_send), reply_to_message (external_send), create_draft (write), modify_labels (write), trash_message (destructive) |
| workspace:drive | Drive | search_files (read), get_file (read), download_file (read), upload_file (write), create_folder (write), copy_file (write), share_file (external_send), delete_file (destructive) |
| workspace:docs | Docs | get_document (read), read_text (read), create_document (write), insert_text (write) |
| workspace:sheets | Sheets | read_range (read), get_spreadsheet (read), create_spreadsheet (write), append_rows (write), update_range (write), clear_range (write) |
| workspace:calendar | Calendar | list_events (read), get_event (read), list_calendars (read), freebusy (read), create_event (write, optional Meet link), update_event (write), delete_event (destructive) |
| workspace:slides | Slides | get_presentation (read), read_slide_text (read), create_presentation (write) |
| workspace:tasks | Tasks | list_tasklists (read), list_tasks (read), create_task (write), complete_task (write), delete_task (destructive) |
| workspace:chat | Chat | list_spaces (read), list_messages (read), list_members (read), send_message (external_send) |
| workspace:people | People | search_contacts (read), list_connections (read), get_profile (read) |
| workspace:forms | Forms | get_form (read), list_responses (read) |
| workspace:keep | Keep | list_notes (read), get_note (read), create_note (write), delete_note (destructive) |
| workspace:meet | Meet | get_space (read), list_conference_records (read), get_conference_record (read), list_participants (read), list_transcripts (read) — scope `meetings.space.readonly`; no space-mutating tools |
| workspace:script | Apps Script | list_processes (read), get_project (read), get_project_content (read), list_deployments (read) — scope `script.readonly` |
| workspace:groups | Google Groups (Cloud Identity) | list_groups (read), list_memberships (read) — scope `cloud-identity.groups.readonly`; requires a Workspace customer resource (`customers/{customer_id}`) |

## Cloud

| Module id | Service | Tools (risk) |
| --- | --- | --- |
| cloud:storage | Cloud Storage | list_buckets (read), list_objects (read), get_object_metadata (read), download_object (read), upload_object (write), delete_object (destructive) |
| cloud:bigquery | BigQuery | list_datasets (read), list_tables (read), get_table (read), query (read, dry-run capable), insert_rows (write) |
| cloud:logging | Cloud Logging | list_entries (read) |
| cloud:platform | Cloud Platform | projects_get, pubsub_list_topics, pubsub_list_subscriptions (read); pubsub_publish (external_send); run_list_services, run_get_service, compute_list_instances, iam_list_service_accounts, secretmanager_list_secrets (read, metadata only), firestore_list_documents (read), monitoring_list_alert_policies (read), sqladmin_list_instances (read), billing_get_project_billing_info (read), serviceusage_list_enabled_apis (read), billing_list_services_skus (read) |
| cloud:functions | Cloud Functions (2nd gen) | list_functions (read), get_function (read) |
| cloud:scheduler | Cloud Scheduler | list_jobs (read), get_job (read) |
| cloud:tasks | Cloud Tasks | list_queues (read) |
| cloud:kms | Cloud KMS | list_keyrings (read), list_crypto_keys (read) — metadata only, never key material |
| cloud:gke | Kubernetes Engine | list_clusters (read, aggregated `locations/-`), get_cluster (read) |
| cloud:artifactregistry | Artifact Registry | list_repositories (read) |
| cloud:build | Cloud Build | list_builds (read, filterable) |
| cloud:dns | Cloud DNS (v2) | list_zones (read) |
| cloud:spanner | Cloud Spanner | list_instances (read) |
| cloud:bigtable | Cloud Bigtable | list_instances (read) |
| cloud:vertex | Vertex AI | generate_content (read; Gemini on `publishers/google/models` with system instruction, temperature, token caps), list_endpoints (read) |

## Firebase

| Module id | Service | Tools (risk) |
| --- | --- | --- |
| firebase:management | Firebase Management (v1beta1) | list_projects (read), list_apps (read), get_admin_sdk_config (read) |
| firebase:firestore | Firestore (v1) | list_collections (read), list_documents (read), get_document (read), run_query (read; structured field-filter queries), create_document (write), delete_document (destructive) |
| firebase:database | Realtime Database | rtdb_list_instances (read), rtdb_get_data (read), rtdb_set_data (write, 4 MB cap), rtdb_delete_data (destructive) — REST data access with path guards |
| firebase:auth | Firebase Authentication admin (Identity Toolkit v2) | get_config (read), list_tenants (read) — config/tenant inventory only, no user records (PII-free) |
| firebase:remoteconfig | Remote Config | get_template (read, returns ETag), update_template (write, ETag-conditional publish) |
| firebase:messaging | Cloud Messaging (FCM v1) | send_message (external_send, confirmation-gated; token/topic/condition targets) |
| firebase:hosting | Firebase Hosting | list_sites (read), list_releases (read) |
| firebase:rules | Firebase Security Rules | list_rulesets (read), list_releases (read) |
| firebase:appdistribution | Firebase App Distribution | list_releases (read) |

Not integrated by design: **Firebase Dynamic Links** (shut down 2025-08-25), Crashlytics raw exports (BigQuery-backed — use `cloud:bigquery`), Test Lab (gcloud tooling).

## Maps Platform

| Tool | Risk | Notes |
| --- | --- | --- |
| google_maps_geocode / reverse_geocode | read | Legacy Geocoding web service |
| google_maps_get_directions | read | Routes API v2 `computeRoutes` (DRIVE/WALK/BICYCLE/TRANSIT/TWO_WHEELER) |
| google_maps_distance_matrix | read | Routes API `computeRouteMatrix` |
| google_maps_search_places / nearby_search / place_details | read | Places API (New) with field masks |
| google_maps_timezone / elevation | read | Legacy web services |
| google_maps_validate_address | read | Address Validation API |

## Media, AI, Services

| Module id | Service | Tools (risk) |
| --- | --- | --- |
| media:youtube | YouTube Data API v3 | search, get_videos, get_channels, list_playlist_items, list_comments, list_subscriptions (all read) |
| ai:gemini | Gemini API | generate (read; system instruction, temperature, JSON schema), list_models (read), embed (read) |
| services:search | Translate + Programmable Search + Books | translate_text, translate_list_languages, customsearch_web_search, books_search, books_get_volume (all read) |
| developer:knowledge | Developer Knowledge MCP (official remote server) | search, get_documents, answer_query (all read, proxied) |

## Meta, Workflows, Discovery

| Module id | Tools |
| --- | --- |
| meta:core | google_meta_health, google_meta_list_modules, google_meta_list_tools |
| discovery | google_meta_discover_apis (public catalogue; execution stays gated by the approval manifest) |
| workflow:workspace | prepare_project_report, prepare_meeting_brief, daily_digest (multi-service reads with structured partial-failure reporting) |
| workflow:cloud | google_cloud_project_inventory — 9-service project sweep (project, enabled APIs, billing, Storage, BigQuery, Cloud Run, GKE, Spanner, Bigtable) with structured partial-failure reporting |
| generated (manifest) | PageSpeed audit, Translate language list, Books volume get — extend via `config/discovery-approved.json` |

## Authentication modes per family

| Family | OAuth (user) | Service account / ADC | API key |
| --- | --- | --- | --- |
| Workspace | Yes (per-service scopes; restricted scopes flagged) | Domain-wide delegation only (out of scope v1) | — |
| Cloud | Yes (`cloud-platform.read-only` presets) | Yes (ADC fallback, recommended) | — |
| Firebase | Yes (`firebase.readonly` / `firebase` presets) | Yes (recommended for admin surfaces) | — |
| Maps / Translate / Books / CSE / Gemini / YouTube (public search) | — | — | Yes (`GOOGLE_API_KEY` family) |
| Developer Knowledge | — | — | Yes |

## Official Google remote MCP endpoints (verified Dec 2026)

The endpoint catalogue in `src/integrations/mcp-proxy/official-endpoints.ts` is verified against Google's documentation: Workspace product servers are GA (since 2026-11-24) at `https://<product>mcp.googleapis.com/mcp/v1` (People serves on `people.googleapis.com/mcp/v1`); Google Cloud exposes 40+ MCP servers (BigQuery, Storage `/storage/mcp`, Logging, Monitoring, Cloud Run, Compute, Firestore, …); Maps tools at `mapstools.googleapis.com/mcp`; Developer Knowledge at `developerknowledge.googleapis.com/mcp`. The proxy connector enforces the `https://*.googleapis.com` origin policy.
