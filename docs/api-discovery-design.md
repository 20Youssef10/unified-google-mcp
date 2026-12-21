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
- `google_meta_discover_apis`: Lists cached/live Discovery API directory entries filtered by query and status (`preferred`, `deprecated`); the `approvedForExecution` flag now reflects the **actual approval manifest** rather than a constant.
- `google_meta_inspect_api` (shipped in v0.4.0): Fetches the Discovery document for any `(api, version)` pair and returns resources, methods, HTTP verbs, paths, OAuth scope descriptions and the auto risk tag — never executes API calls. Documents are cached on disk under `DISCOVERY_CACHE_DIR` (24 h TTL, `0600` perms) so repeat inspections are free.

## 6. Discovery CLI (v0.4.0)
`google-ecosystem-mcp discovery` manages the approval workflow from the shell:

| Command | Effect |
| --- | --- |
| `discovery list [--filter <name>]` | Browse the live Discovery directory |
| `discovery inspect <api> <version>` | Print a method table for an API |
| `discovery manifest list` | Show the approved manifest entries |
| `discovery manifest validate` | Schema-validate the manifest (exit 1 on invalid) |
| `discovery manifest add --tool-name ... --api ... --version ... --method-id ... --http-method ... --root-url ... --path ... [--scopes csv] [--risk read|write|destructive|external_send]` | Append a vetted entry (validated before write) |
| `discovery manifest remove --tool-name ...` | Remove an entry |

The server picks manifest entries up at startup; `tools/list_changed` is published on the modern change-event bus when entries are registered dynamically.

Six vetted seed entries ship: PageSpeed audit, Translate language listing, Books volume get, YouTube search, YouTube video categories, Programmable Search.
