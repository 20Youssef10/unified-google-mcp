# Architecture — Unified Google Ecosystem MCP Server

## 1. Architectural Overview

The **Unified Google Ecosystem MCP Server** is a modular, zero-framework TypeScript platform built on **Node.js 24 LTS or 26 LTS** (CI and Docker pin **`26.15.1`**) and **MCP TypeScript SDK v2 (`@modelcontextprotocol/server@2.6.0`)**. It exposes one consistent MCP endpoint across both **local (`stdio`)** and **self-hosted remote (Streamable HTTP)** deployments.

### High-Level Architecture Diagram

```mermaid
flowchart TB
    subgraph Clients["AI Agents & MCP Clients"]
        CLI["Local Client (STDIO)"]
        Remote["Remote Client (Streamable HTTP)"]
    end

    subgraph Interface["MCP Interface Layer (SDK v2)"]
        Stdio["serveStdio()"]
        Http["node:http + @modelcontextprotocol/node"]
        CoreServer["MCP Server Core (Tools / Resources / Prompts)"]
    end

    subgraph Engine["Core Platform Engine"]
        Registry["Unified Tool Registry (Namespaces, Schemas, Tiers)"]
        Exec["Execution Engine (Validation, Retries, Rate Limits, Confirmation)"]
        Policy["Security & Policy Guard (Read/Write, Allowlist, Audit Log)"]
        Workflow["Workflow Engine (Cross-Service Orchestration)"]
    end

    subgraph Auth["Centralised Auth & Identity"]
        OAuth["OAuth 2.0 Manager (PKCE, Multi-Account)"]
        Creds["Credential Providers (OAuth / SA / ADC)"]
        Tokens["Encrypted Token Store (AES-256-GCM)"]
    end

    subgraph Integrations["Hybrid Integration Layer"]
        Official["Tier 1: Official Google MCP Connectors"]
        Direct["Tier 2: Direct REST Adapters (googleapis)"]
        Discovery["Tier 3: Discovery Engine (Approval-Gated)"]
    end

    subgraph Google["Google Ecosystem"]
        GWS["Workspace APIs & MCP\n(Gmail · Drive · Docs · Sheets · Calendar · Slides · Tasks · Chat ·\nPeople · Forms · Keep · Meet · Apps Script · Groups · Admin SDK ·\nVault · Classroom + management layers)"]
        GCP["Google Cloud APIs & MCP\n(Storage · BigQuery · Logging · Run · Compute · IAM · Secret Manager ·\nFirestore · Monitoring · SQL · Billing · Functions · Scheduler · Tasks ·\nKMS · GKE · Artifact Registry · Cloud Build · DNS · Spanner · Bigtable ·\nVertex AI + Ops: Error Reporting · Profiler · AlloyDB · Memorystore ·\nVPC/Firewall/LB/Armor · Dataflow · Dataproc · Composer ·\nCloud AI: Vision · NL · Speech · TTS)"]
        FBS["Firebase APIs\n(Management · Firestore · Realtime DB · Auth · Remote Config ·\nFCM · Hosting · Rules · App Distribution + extras:\nRules publishing · Firestore writes/aggregation)"]
        Maps["Maps Platform & MCP\n(+ Street View · Weather · Air Quality · Pollen)"]
        YT["YouTube Data & Dev APIs"]
        GA["GA4 Analytics · Search Console"]
        Disc["Discovery Service v1 (cached)"]
    end

    CLI --> Stdio --> CoreServer
    Remote --> Http --> CoreServer
    CoreServer --> Registry
    CoreServer --> Exec
    Exec --> Policy
    Exec --> Workflow
    Exec --> Auth
    OAuth --> Tokens
    Creds --> Tokens
    Exec --> Official --> GWS & GCP & Maps
    Exec --> Direct --> GWS & YT & Maps & FBS
    Exec --> Discovery --> Disc
    Workflow --> Exec
```

## 2. Layered Responsibilities

1. **MCP Interface Layer (`src/transport/`, `src/server/`)**
   - Uses `@modelcontextprotocol/server` v2.6.0 (`createMcpHandler` for HTTP via `@modelcontextprotocol/node` + `node:http`, and `serveStdio` for local STDIO).
   - Zero HTTP framework overhead (no Express/Fastify/Hono).
   - Full protocol surface: **tools + resources/resource templates (`src/server/resources.ts`), prompts with completions (`src/server/prompts.ts`), logging stream, progress notifications (engine checkpoints emitted as `notifications/progress` against the client's `progressToken`), resource subscriptions (`resources/subscribe`/`unsubscribe` handlers + `resources/updated` after mutations), `tools/list_changed` via the `subscriptions/listen` change-event bus, and elicitation-first confirmation** with `_confirm` fallback.
   - HTTP extras: multi-user bearer tokens with request-scoped account binding (`AsyncLocalStorage`), RFC 9728 `/.well-known/oauth-protected-resource`, per-client rate limiting, read-response caching.
   - Handles protocol negotiation (`2026-07-28` era with SDK-managed compatibility), cache hints (`ttlMs`, `cacheScope`), and `inputRequired` / `requestState` multi-round-trip confirmations.

2. **Unified Tool Registry (`src/registry/`)**
   - Single source of truth for tool metadata, namespace (`google_<service>_<action>`), Zod v4 input/output schemas, required OAuth scopes, risk level (`read` | `write` | `destructive` | `external_send`), exposure tier (`core` | `extended` | `generated`), and enable/disable state.

3. **Execution Engine (`src/engine/`)**
   - Validates arguments via Zod, enforces permission policy and confirmation gates, injects account-scoped credentials, applies per-service rate limiting, timeouts, exponential backoff retries on transient HTTP `429`/`5xx`, normalises Google API errors into structured MCP errors, and records redacted audit logs via Pino.

4. **Centralised Auth & Identity (`src/auth/`)**
   - Manages multiple Google accounts (`accountId` alias), incremental OAuth 2.0 scope grants, token refresh with single-flight locking, revocation, and Service Account / ADC credentials for Google Cloud services.

5. **Hybrid Integration Layer (`src/integrations/`)**
   - **Official MCP Connectors:** Lightweight client wrappers using `@modelcontextprotocol/client` v2.6.0 to proxy official Google remote MCP servers (Workspace, Cloud, Maps, Developer Knowledge) where beneficial.
   - **Direct REST Adapters:** Curated TypeScript modules built on `googleapis` v191.0.0 for deterministic, AI-friendly tools, batching, and APIs without official MCP servers — now spanning 14 Workspace services, 15 Cloud modules, and 9 Firebase modules (Remote Config is served by a hand-rolled direct REST adapter because `googleapis` ships no client).
   - **Approval-Gated Discovery Engine:** Fetches Discovery API v1 metadata, compiles candidate tool definitions with mapped scopes, and requires explicit allowlist approval before exposure.

6. **Workflow Engine (`src/workflows/`)**
   - Coordinates multi-service operations (`google_workspace_prepare_project_report`, `google_workspace_daily_digest`, `google_cloud_project_inventory`) with strict per-step permission checks, explicit partial-failure reporting, and idempotency hints. Every step delegates through the Execution Engine, so policy, scopes, retries and audit logging are never bypassed.

## 3. Data Flow Diagram (Tool Invocation)

```mermaid
sequenceDiagram
    participant Agent as AI Agent
    participant MCP as MCP Server Core
    participant Reg as Tool Registry
    participant Pol as Policy & Confirmation
    participant Auth as Auth Manager
    participant Adp as Integration Adapter
    participant API as Google API / Official MCP

    Agent->>MCP: tools/call (name, args, account?)
    MCP->>Reg: Lookup tool definition & schema
    Reg-->>MCP: ToolMeta + Zod schema + scopes + risk
    MCP->>Pol: Check enabled, readOnly, scopes, risk
    alt Destructive / external send & unconfirmed
        Pol-->>MCP: Require confirmation (inputRequired / guard)
        MCP-->>Agent: Confirmation prompt + opaque requestState
    else Permitted
        Pol-->>MCP: Allowed
        MCP->>Auth: Resolve valid credential for account + scopes
        Auth-->>MCP: OAuth2Client / IAM token
        MCP->>Adp: Execute (validated args, timeout, retry)
        Adp->>API: HTTP / MCP request
        API-->>Adp: Response or error
        Adp-->>MCP: Normalised result + pagination cursor
        MCP-->>Agent: Structured MCP CallToolResult (audit logged)
    end
```

## 4. Authentication Flow Diagram (Multi-Account OAuth 2.0 + PKCE)

```mermaid
sequenceDiagram
    participant User as User (CLI / Browser)
    participant Auth as OAuth Manager
    participant Google as Google OAuth 2.0
    participant Store as Encrypted Token Store

    User->>Auth: login --account work --preset workspace-read
    Auth->>Auth: Generate PKCE code_verifier + state + loopback port
    Auth-->>User: Open Google consent URL (narrowest scopes)
    User->>Google: Consent & authorise
    Google-->>Auth: Redirect to 127.0.0.1:<port>/callback?code=...&state=...
    Auth->>Auth: Verify state, exchange code + code_verifier
    Auth->>Google: POST /token
    Google-->>Auth: access_token + refresh_token + granted scopes
    Auth->>Store: Encrypt (AES-256-GCM) & save under accountId "work"
    Auth-->>User: Account "work" connected (scopes summary)
```

## 5. Key Architectural Decisions (ADRs)

| ID | Decision | Rationale |
| --- | --- | --- |
| **ADR-01** | **MCP SDK v2 (`@modelcontextprotocol/server`)** | v1 is maintenance-only (`2025-11-25`); v2 is current stable supporting `2026-07-28`, `inputRequired`, and `requestState`. |
| **ADR-02** | **Zero HTTP framework (`node:http` + `@modelcontextprotocol/node`)** | Minimises supply-chain surface, cold start, and churn; official adapter handles Streamable HTTP cleanly. |
| **ADR-03** | **Node.js `>=24.0.0` (24 LTS / 26 LTS supported)** | Active LTS through Apr 2029 with CVE-2026-143945 patched. |
| **ADR-04** | **Hybrid MCP + REST + gated Discovery** | Leverages Google's 50+ managed MCP servers whilst keeping unified OAuth, YouTube/custom workflows, and strict security over Discovery APIs. |
| **ADR-05** | **File-backed AES-256-GCM token store (interface-abstracted)** | Zero infrastructure required for local/self-hosted v1; cleanly swappable for DB/Secret Manager later. |
| **ADR-06** | **Firebase as a first-class integration family** | Firebase admin surfaces (Management, Firestore, RTDB, Auth admin, Remote Config, FCM, Hosting, Rules, App Distribution) share the same registry/policy/audit pipeline; service accounts via ADC are the recommended credential. Dynamic Links is excluded (service shut down 2025-08-25). |
| **ADR-07** | **Read-only-first posture for new families** | Meet, Apps Script, Groups, KMS and the Firebase admin surfaces ship read-only inventory tools by default; every write/destructive/external_send addition must justify itself against the confirmation-gate policy. |
