# Dynamic API Discovery Engine Design

## 1. Purpose & Safety Invariant

The Discovery Engine converts Google API Discovery Service `v1` metadata into **candidate** MCP tool definitions without ever granting unrestricted API execution.

**Hard invariant:** No dynamically discovered method is registered in `tools/list` or executable unless it appears in the **approved manifest** (`config/discovery-approved.json`) with an explicit risk level and allowed HTTP method.

## 2. Pipeline

```mermaid
flowchart LR
    Dir["GET discovery/v1/apis"] --> Filter["Filter (skip deprecated / limited_availability)"]
    Filter --> Doc["Fetch Discovery Document ($discovery/rest)"]
    Doc --> Parse["Parse Resources, Methods, Params, Schemas, Scopes"]
    Parse --> Gen["Generate Candidate ToolDefs (JSON Schema -> Zod)"]
    Gen --> Gate{"Manual / Policy Approval"}
    Gate -->|Unapproved| Catalog["Stored in Cache (Meta-discoverable only)"]
    Gate -->|Approved| Manifest["config/discovery-approved.json"]
    Manifest --> Reg["Unified Tool Registry (tier: generated)"]
```

## 3. Parsing & Naming Rules
- **Tool name format:** `google_<api>_<resourcePath>_<method>` normalised to lowercase snake_case, truncated safely with a deterministic hash suffix if over 64 characters.
- **Schema conversion:**
  - Path/query parameters → required/optional typed properties.
  - `$ref` request body schemas → resolved recursively with a max depth guard (depth 6) and cycle detection.
  - Descriptions cleaned and annotated with parameter location (`path`, `query`, `body`) and API version.
- **Scope extraction:** Intersect method-level `scopes[]` with the API document's `auth.oauth2.scopes` metadata; default to the narrowest read-only scope if multiple satisfy the method.
- **Auto risk tagging:**
  - `GET` / `HEAD` → `read` (still flagged if path contains `export`, `secret`, or `accessToken`).
  - `POST` / `PUT` / `PATCH` → `write` (or `external_send` if name matches `send`, `share`, `publish`, `invite`).
  - `DELETE` → `destructive`.

## 4. Controlled Execution Adapter
Approved generated tools execute through one shared `DiscoveryRestAdapter`:
- Validates inputs against the compiled Zod schema before assembling the URL.
- Constructs URLs strictly from the pinned `rootUrl` + `servicePath` + allowlisted path template (prevents SSRF / path traversal via `..` or absolute URLs).
- Rejects any HTTP verb, host, or scope mismatch against the approved manifest hash.
- Applies standard timeouts, retries, rate limiting, error normalisation, and audit logging identical to hand-written adapters.

## 5. Meta-Discovery Tools (Read-Only)
- `google_meta_discover_apis`: Lists cached/live Discovery API directory entries filtered by query and status (`preferred`, `deprecated`).
- `google_meta_inspect_api`: Returns candidate methods, required OAuth scopes, and approval status for a specific `(name, version)` pair—never executes API calls.
