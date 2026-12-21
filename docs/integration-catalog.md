# Google Ecosystem Integration Catalogue

This catalogue classifies every candidate Google service based on verified official documentation (December 2026). It never claims universal coverage merely because a Discovery Document exists.

## Classification Key
- **Official MCP:** Google provides a managed remote MCP server (`Streamable HTTP`).
- **Direct REST:** Curated TypeScript adapter via `googleapis` (`191.0.0`).
- **Discovery (Gated):** Candidate tools generated from Discovery API `v1`, disabled until reviewed and approved.
- **Unsupported:** No public API or official MCP server; excluded from execution.

## 1. Google Workspace

| Service | Classification | Primary Auth | Default v1 Scope Posture | Initial Target |
| --- | --- | --- | --- | --- |
| **Gmail** | Official MCP + Direct REST | OAuth 2.0 | Restricted (`gmail.readonly` / `gmail.modify` warning); `gmail.send` sensitive | **M4 (Core)** |
| **Google Drive** | Official MCP + Direct REST | OAuth 2.0 | Non-sensitive `drive.file` default; `drive.readonly` opt-in | **M4 (Core)** |
| **Google Docs** | Official MCP + Direct REST | OAuth 2.0 | Per-file / `documents` opt-in | **M4 (Core)** |
| **Google Sheets** | Official MCP + Direct REST | OAuth 2.0 | Per-file / `spreadsheets` opt-in | **M4 (Core)** |
| **Google Calendar** | Official MCP + Direct REST | OAuth 2.0 | `calendar.readonly` / `calendar.events` | **M4 (Core)** |
| **Google Slides** | Official MCP + Direct REST | OAuth 2.0 | `presentations` opt-in | **M4 (Extended)** |
| **Google Tasks** | Official MCP + Direct REST | OAuth 2.0 | `tasks.readonly` / `tasks` | **M4 (Extended)** |
| **Google Chat** | Official MCP + Direct REST | OAuth 2.0 + Chat App setup | Chat scopes (Workspace org) | **M4 (Extended)** |
| **People / Contacts** | Official MCP + Direct REST | OAuth 2.0 | `contacts.readonly` opt-in | **M4 (Extended)** |

## 2. Google Cloud Platform

| Service | Classification | Primary Auth | Notes | Initial Target |
| --- | --- | --- | --- | --- |
| **BigQuery** | Official MCP (`https://bigquery.googleapis.com/mcp`) + Direct REST | IAM / SA / OAuth | Requires `roles/mcp.toolUser` + BQ roles | **M6** |
| **Cloud Storage** | Official MCP + Direct REST | IAM / SA / OAuth | Bucket/object read default; write gated | **M6** |
| **Cloud Run** | Official MCP + Direct REST | IAM / SA | Deployment actions strictly confirmation-gated | **M6** |
| **Compute Engine** | Official MCP + Discovery (Gated) | IAM / SA | Read-only status default | **M6** |
| **Cloud Logging & Monitoring** | Official MCP + Direct REST | IAM / SA | Read-only observability | **M6** |
| **Secret Manager** | Direct REST (Restricted) | IAM / SA | **Disabled by default**; metadata-only unless explicitly allowlisted | **M6 (Optional)** |

## 3. Maps Platform

| Service | Classification | Primary Auth | Notes | Initial Target |
| --- | --- | --- | --- | --- |
| **Maps / Places / Routes** | Official MCP + Direct REST | API key / OAuth | Read-only geo queries | **M6** |
| **Geocoding** | Direct REST | API key | Address/coordinate resolution | **M6** |

## 4. Media & Communication

| Service | Classification | Primary Auth | Notes | Initial Target |
| --- | --- | --- | --- | --- |
| **YouTube Data API v3** | Direct REST | OAuth 2.0 / API key | No official YouTube MCP server verified; search/metadata read-only first | **M6** |

## 5. Developer Ecosystem

| Service | Classification | Primary Auth | Notes | Initial Target |
| --- | --- | --- | --- | --- |
| **Developer Knowledge** | Official MCP | Google Cloud / OAuth | Searches official Google developer docs | **M6** |
| **Android Management API** | Official MCP | IAM / SA | Device fleet health (enterprise) | **Optional** |
| **Firebase / Play Developer** | Direct REST / Discovery (Gated) | OAuth / SA | High-risk release actions strictly confirmation-gated | **Post-v1** |

## 6. Long-Tail & Unsupported
- **Discovery-listed public APIs** (e.g., Translate, Books, Civic Info, Search Console): **Discovery (Gated)** — inspectable via `google_meta_discover_apis`, disabled until approved.
- **Consumer-only / undocumented APIs** (e.g., Google Keep personal consumer API without Workspace Enterprise, undocumented web endpoints): **Unsupported**.
