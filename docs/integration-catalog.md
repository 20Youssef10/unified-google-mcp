# Integration Catalogue

Curated tools exposed by the Unified Google Ecosystem MCP server, grouped by module. Every tool carries a risk level — `read`, `write`, `destructive`, or `external_send` — surfaced in its description and MCP annotations. `destructive` and `external_send` tools additionally require `_confirm: true` per call.

**Totals:** 661 curated tools across 81 modules — 277 read-only curated + 843 read-only Discovery = **1120 exposed in the default `READ_ONLY=true` posture**; write/destructive/external_send tools (384 curated) appear when `READ_ONLY=false`; approval-gated Discovery tools add 1472 more by default (extendable via manifest; 2133 total registered with all opt-ins = 661 curated + 1472 Discovery; 2124 default write-enabled). Billable generative/speech/vision/OCR/BigQuery-query calls are `write` so READ_ONLY does not spend quota (H-03), as are Cloud Translation, Programmable Search and YouTube comment listing (M-06/H-10). The four generic `batchUpdate` tools (`google_docs_batch_update`, `google_sheets_batch_update`, `google_slides_batch_update`, `google_forms_batch_update`) are `destructive` — they accept arbitrary request arrays that can delete content and are confirmation-gated even though most requests are non-destructive (H-14). `google_proxy_list_tools` uses `cloud-platform.read-only` for Cloud endpoints, so it is available under `everything-ro`; `google_proxy_call_tool` keeps the full `cloud-platform` scope and requires `_confirm` (H-13). The server additionally exposes **resources** (static meta resources + 9 URI templates + 3 `ui://` view resources (a vendor extension; the `io.modelcontextprotocol/ui` extension is not advertised)), **prompts** (8 recipes incl. log-based alerting and cross-service audit digests, with argument completion), **streaming tool results** (`_stream: true` chunked delivery on streaming tools), logging/progress notifications, resource subscriptions and elicitation-based confirmation (see README).

## Workspace

| Module id | Service | Tools (risk) |
| --- | --- | --- |
| workspace:gmail + workspace:gmail-management | Gmail | search_messages (read), get_message (read), read_message_body (read), list_threads (read), get_thread (read), list_labels (read), get_attachment (read), send_message (external_send), reply_to_message (external_send), create_draft (write), modify_labels (write), trash_message (destructive) + list_filters (read), create_filter (write), delete_filter (destructive), get_vacation (read), set_vacation (write), list_send_as (read), list_forwarding_addresses (read), batch_modify (write), batch_trash (destructive) |
| workspace:drive + workspace:drive-management | Drive | search_files (read), get_file (read), download_file (read), upload_file (write), create_folder (write), copy_file (write), share_file (external_send), delete_file (destructive) + list_permissions (read), revoke_permission (destructive), update_file (write: move/rename/star), list_shared_drives (read), list_comments (read), create_comment (write), reply_to_comment (write), list_revisions (read) |
| workspace:docs | Docs | get_document (read), read_text (read), create_document (write), insert_text (write) |
| workspace:docs-sheets-slides-management | Docs/Sheets/Slides editing | docs: batch_update (write), find_replace (write), apply_format (write), insert_table (write), insert_page_break (write); sheets: batch_update (write), add_sheet (write), delete_sheet (destructive), rename_sheet (write), format_range (write); slides: batch_update (write), create_slide (write), delete_slide (destructive), insert_text (write), read_notes (read) |
| workspace:sheets | Sheets | read_range (read), get_spreadsheet (read), create_spreadsheet (write), append_rows (write), update_range (write), clear_range (write) |
| workspace:calendar + workspace:extras (calendar) | Calendar | list_events (read), get_event (read), list_calendars (read), freebusy (read), create_event (write, optional Meet link), update_event (write), delete_event (destructive) + respond_invitation (write: RSVP), list_acls (read), create_calendar (write), delete_calendar (destructive), list_colors (read), list_event_instances (read) |
| workspace:slides | Slides | get_presentation (read), read_slide_text (read), create_presentation (write) |
| workspace:tasks + workspace:extras (tasks) | Tasks | list_tasklists (read), list_tasks (read), create_task (write), complete_task (write), delete_task (destructive) + update_task (write), move_task (write), create_tasklist (write), update_tasklist (write), delete_tasklist (destructive) |
| workspace:chat + workspace:extras (chat) | Chat | list_spaces (read), list_messages (read), list_members (read), send_message (external_send) + create_space (write), update_space (write), edit_message (write), delete_message (destructive), reply_in_thread (external_send) |
| workspace:people + workspace:extras (people) | People | search_contacts (read), list_connections (read), get_profile (read) + create_contact (write), update_contact (write), delete_contact (destructive), list_contact_groups (read) |
| workspace:forms + workspace:extras (forms) | Forms | get_form (read), list_responses (read) + batch_update (write), create_watch (write) |
| workspace:keep + workspace:extras (keep) | Keep | list_notes (read), get_note (read), create_note (write), delete_note (destructive) + update_note (write), archive_note (write) |
| workspace:meet + workspace:extras (meet) | Meet | get_space (read), list_conference_records (read), get_conference_record (read), list_participants (read), list_transcripts (read) + get_transcript (read), get_participant (read) — scope `meetings.space.readonly`; no space-mutating tools |
| workspace:script + workspace:extras (script) | Apps Script | list_processes (read), get_project (read), get_project_content (read), list_deployments (read) + run_function (write), create_project (write), update_content (write), create_deployment (write) |
| workspace:groups + workspace:extras (groups) | Google Groups (Cloud Identity) | list_groups (read), list_memberships (read) + create_group (write), delete_group (destructive), add_member (write), remove_member (destructive) — requires a Workspace customer resource (`customers/my_customer`) |
| workspace:admin | Admin SDK (Directory + Reports) & Vault | list_users (read), get_user (read), list_org_units (read), list_groups (read), list_audit_activities (read), get_customer_usage_report (read); vault: list_matters (read), get_matter (read), list_exports (read) — read-only by design (PII-minimal) |
| workspace:classroom | Google Classroom | list_courses (read), get_course (read), list_course_work (read), list_announcements (read) + create_course_work (write), update_course_work (write), list_student_submissions (read), get_student_submission (read), grade_submission (write), return_submission (write) — coursework/submission write paths behind `classroom.coursework.me` / `classroom.coursework.students` |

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
| cloud:vertex-jobs | Vertex AI batch prediction + tuning | batch prediction: create (write; model + GCS input/output, dedicated resources), list (read), get (read), cancel (write); tuning: create (write; supervised spec with training/validation datasets, epochs, learning-rate multiplier, adapter size), list (read), get (read), cancel (write) |
| cloud:documentai | Document AI | list_processors (read), get_processor (read), list_processor_versions (read), process_document (read; inline base64 document), batch_process_documents (write; GCS prefix or individual documents, LRO) |
| cloud:trace | Cloud Trace | list_traces (read; v1 read API with filters/time windows/views), get_trace (read; full span tree), write_spans (write; v2 batchWrite span ingestion) |
| cloud:ops | Cloud management | bigquery: create_dataset (write), delete_dataset (destructive), create_table (write), delete_table (destructive), cancel_job (write), get_job (read); storage: create_bucket (write), delete_bucket (destructive), copy_object (write), get_bucket_iam_policy (read); logging: list_sinks (read), create_sink (write), delete_sink (destructive), create_metric (write); monitoring: list_timeseries (read), create_alert_policy (write), delete_alert_policy (destructive); iam: get_project_iam_policy (read), set_project_iam_policy (destructive, etag-guarded); compute: stop_instance (destructive), start_instance (write); run: scale_service (write); scheduler: run_job (write); tasks: create_task (write); build: trigger_build (write); gke: list_node_pools (read), resize_node_pool (destructive); dns: create_change (write), list_records (read) |
| cloud:ai | Cloud AI | vertex: generate_content_stream (read, SSE-aggregated, `_stream` chunk events), embed_text (read); vision: annotate_image (read; labels/OCR/landmarks/logos/faces/objects/safety); language: analyze_sentiment, analyze_entities (read); speech: transcribe (read); tts: synthesize (read) |
| cloud:ops-extras | Cloud ops & data | errorreporting: list_events, list_groups (read); profiler: list_profiles (read); alloydb: list_clusters, list_instances (read); memorystore: list_instances (read); networking: list_networks, list_subnetworks, list_firewall_rules (read, flags 0.0.0.0/0 ingress), list_forwarding_rules, list_security_policies (read); data: dataflow_list_jobs, dataproc_list_clusters, composer_list_environments (read) |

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
| firebase:extras | Firebase extras | firestore: update_document (write, mask+preconditions), batch_write (write, ≤20 ops), run_aggregation_query (read, COUNT), list_indexes (read); rules: get_ruleset (read), create_ruleset (write), release_ruleset (write); hosting: list_channels (read); messaging: send_multicast (external_send, ≤50 tokens, per-token results); management: link_project (write: addFirebase) |

Not integrated by design: **Firebase Dynamic Links** (shut down 2025-08-25), Crashlytics raw exports (BigQuery-backed — use `cloud:bigquery`), Crashlytics issue management (no GA public REST API), App Check attestation admin (config surface is console/gcloud-only), Test Lab (gcloud tooling), Extensions (CLI-only lifecycle).

## Maps Platform

| Tool | Risk | Notes |
| --- | --- | --- |
| google_maps_geocode / reverse_geocode | read | Legacy Geocoding web service |
| google_maps_get_directions | read | Routes API v2 `computeRoutes` (DRIVE/WALK/BICYCLE/TRANSIT/TWO_WHEELER) |
| google_maps_distance_matrix | read | Routes API `computeRouteMatrix` |
| google_maps_search_places / nearby_search / place_details | read | Places API (New) with field masks |
| google_maps_timezone / elevation | read | Legacy web services |
| google_maps_validate_address | read | Address Validation API |
| google_maps_street_view_metadata | read | Street View panorama metadata (coverage check; no image bytes) |
| google_weather_current_conditions | read | Weather API on Maps Platform (requires Weather API enabled on the key) |
| google_air_quality_current_conditions | read | Air Quality API current conditions |
| google_pollen_forecast | read | Pollen API daily forecast (1-5 days) |

## Media, AI, Services

| Module id | Service | Tools (risk) |
| --- | --- | --- |
| media:youtube + media:youtube-management | YouTube Data API v3 | search, get_videos, get_channels, list_playlist_items, list_comments, list_subscriptions (all read) + create_playlist (write), add_video_to_playlist (write), post_comment (external_send), delete_playlist_item (destructive) |
| ai:gemini + ai:gemini-extras | Gemini API | generate (read; system instruction, temperature, JSON schema), list_models (read), embed (read) + generate_stream (read, SSE-aggregated, `_stream` chunk events), count_tokens (read), list_files (read), get_file (read), generate_image (read; image-capable models) |
| services:search | Translate + Programmable Search + Books | translate_text, translate_list_languages, customsearch_web_search, books_search, books_get_volume (all read) |
| services:translate-glossaries | Cloud Translation v3 | list_glossaries (read), get_glossary (read), create_glossary (write, GCS source, LRO), delete_glossary (destructive) |
| analytics:ga4 | Google Analytics + Search Console | ga4: run_report (read), list_accounts (read), list_properties (read); searchconsole: list_sites (read), query (read: search analytics) |
| developer:knowledge | Developer Knowledge MCP (official remote server) | search, get_documents, answer_query (all read, proxied) |
| developer:proxy | Official remote MCP proxy | proxy_list_servers (read), proxy_list_tools (read), proxy_call_tool (external_send passthrough — confirmation-gated, fixed per-endpoint OAuth scope, no caller-selectable scopes) — bridges the Workspace GA + Cloud product MCP servers |
| platforms:google | Non-Discovery Google Platforms | Photos Library: upload bytes, batchCreate media items, create/list albums, get media item (post-2025 `photoslibrary.appendonly` / `photoslibrary.readonly.appcreateddata` scopes; app-created content only); Ad Manager REST v1: list networks, orders, line items, run Interactive Report (`admanager.readonly` scope; SOAP API is deprecated); Photos Picker: create/get/delete session, list picked media items (user OAuth `photospicker.mediaitems.readonly`); Route Optimization `optimize_tours` (OAuth `cloud-platform`; API keys rejected upstream); Aerial View `lookup_video_metadata` / `render_video`; Map Tiles `create_session`; `static_map` / `street_view_static` (legacy endpoints require `key` query parameter); Isochrones `generate`; Model Armor `list_templates` / `sanitize_user_prompt` / `sanitize_model_response`; Cloud Quotas `list_quota_infos` / `list_quota_preferences`; Google Ads v26 `ads_search` (GAQL). Billable POST calls are `write` with `billable: true` so READ_ONLY never incurs spend. |

## Meta, Workflows, Discovery

| Module id | Tools |
| --- | --- |
| meta:core | google_meta_health, google_meta_list_modules, google_meta_list_tools |
| discovery | google_meta_discover_apis (public catalogue; `approvedForExecution` reflects the approval manifest), google_meta_inspect_api (read; full Discovery document inspection with on-disk caching) |
| workflow:workspace | prepare_project_report, prepare_meeting_brief, daily_digest (multi-service reads with structured partial-failure reporting) |
| workflow:cloud | google_cloud_project_inventory — 9-service project sweep (project, enabled APIs, billing, Storage, BigQuery, Cloud Run, GKE, Spanner, Bigtable) with structured partial-failure reporting |
| generated (manifest) | 1472 approved entries (843 read-only, 513 write, 116 destructive) spanning 255 Google Discovery APIs: PageSpeed audit, Translate language list, Books volume get/search, YouTube search/video categories/playlists/playlist items/comment threads/channels/subscriptions/activities, Programmable Search, Calendar calendar list + events, Tasks task lists + tasks, Gmail labels, Drive files, Sheets spreadsheet get, BigQuery datasets, Storage buckets, Compute aggregated instances, Analytics Admin account summaries, Gemini API models, Civic Information divisions — extend via `config/discovery-approved.json` and the `discovery` CLI |

## Authentication modes per family

| Family | OAuth (user) | Service account / ADC | API key |
| --- | --- | --- | --- |
| Workspace | Yes (per-service scopes; restricted scopes flagged) | Domain-wide delegation only (out of scope v1) | — |
| Cloud | Yes (`cloud-platform.read-only` presets) | Yes (ADC fallback, recommended) | — |
| Firebase | Yes (`firebase.readonly` / `firebase` presets) | Yes (recommended for admin surfaces) | — |
| Maps / Translate / Books / CSE / Gemini / YouTube (public search) | — | — | Yes (`GOOGLE_API_KEY` family) |
| Developer Knowledge | — | — | Yes |

## Official Google remote MCP endpoints (verified Dec 2026)

The endpoint catalogue in `src/integrations/mcp-proxy/official-endpoints.ts` is verified against Google's documentation: Workspace product servers are GA (since 2026-11-24) at `https://<product>mcp.googleapis.com/mcp/v1` (People serves on `people.googleapis.com/mcp/v1`); `PROXYABLE_CLOUD_ENDPOINTS` lists 82 non-Workspace Cloud/Google MCP servers (all 95 catalogue endpoints are accepted by the proxy `server` enum) (BigQuery, Storage `/storage/mcp`, Logging, Monitoring, Cloud Run, Compute, Firestore, Discovery Engine, Dataform, Cloud Quotas, Filestore, 10 Vertex AI toolsets, …); Google MCP servers (Android Management, Design, Health Developer, Google Home, Pay & Wallet Developer, Stitch) are also catalogued; Maps tools at `mapstools.googleapis.com/mcp`; Developer Knowledge at `developerknowledge.googleapis.com/mcp`. The proxy connector enforces the `https://*.googleapis.com` origin policy.
