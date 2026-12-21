# Integration Catalogue

Curated tools exposed by the Unified Google Ecosystem MCP server, grouped by module. Every tool carries a risk level — `read`, `write`, `destructive`, or `external_send` — surfaced in its description and MCP annotations. `destructive` and `external_send` tools additionally require `_confirm: true` per call.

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

## Cloud

| Module id | Service | Tools (risk) |
| --- | --- | --- |
| cloud:storage | Cloud Storage | list_buckets (read), list_objects (read), get_object_metadata (read), download_object (read), upload_object (write), delete_object (destructive) |
| cloud:bigquery | BigQuery | list_datasets (read), list_tables (read), get_table (read), query (read, dry-run capable), insert_rows (write) |
| cloud:logging | Cloud Logging | list_entries (read) |
| cloud:platform | Cloud Platform | projects_get, pubsub_list_topics, pubsub_list_subscriptions (read); pubsub_publish (external_send); run_list_services, run_get_service, compute_list_instances, iam_list_service_accounts, secretmanager_list_secrets (read, metadata only), firestore_list_documents (read), monitoring_list_alert_policies (read), sqladmin_list_instances (read), billing_get_project_billing_info (read), serviceusage_list_enabled_apis (read), billing_list_services_skus (read) |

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
| generated (manifest) | PageSpeed audit, Translate language list, Books volume get — extend via `config/discovery-approved.json` |

## Official Google remote MCP endpoints (verified Dec 2026)

The endpoint catalogue in `src/integrations/mcp-proxy/official-endpoints.ts` is verified against Google's documentation: Workspace product servers are GA (since 2026-11-24) at `https://<product>mcp.googleapis.com/mcp/v1` (People serves on `people.googleapis.com/mcp/v1`); Google Cloud exposes 40+ MCP servers (BigQuery, Storage `/storage/mcp`, Logging, Monitoring, Cloud Run, Compute, Firestore, …); Maps tools at `mapstools.googleapis.com/mcp`; Developer Knowledge at `developerknowledge.googleapis.com/mcp`. The proxy connector enforces the `https://*.googleapis.com` origin policy.
