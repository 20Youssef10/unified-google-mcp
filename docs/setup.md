# Setup Guide

## 1. Prerequisites
- **Node.js `26.15.1` LTS** (or `>=24.24.0` Maintenance LTS as fallback). If using `nvm`:
  ```bash
  nvm install 26.15.1
  nvm use
  ```
- **npm** (bundled with Node.js).
- A **Google Cloud project** you control for OAuth credentials and enabling APIs.

## 2. Google Cloud & OAuth Setup
1. Create or select a project in the Google Cloud Console.
2. Enable only the APIs you intend to use (e.g., Gmail, Drive, Docs, Sheets, Calendar, YouTube Data API v3).
3. Configure **Google Auth Platform > Branding**:
   - Choose **Internal** (Workspace org) or **External (Testing)** and add your Google account(s) under **Test users** (avoids restricted-scope verification for personal/internal use up to 100 test users).
4. Create an **OAuth 2.0 Client ID** (Desktop app for local `stdio` loopback flow).
5. Copy `.env.example` to `.env` and populate `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and a generated `GOOGLE_MCP_MASTER_KEY`. Never commit `.env`.

## 3. Scope Recommendations
- Start with `READ_ONLY=true` and non-sensitive scopes such as `drive.file` wherever per-file access suffices.
- Treat `gmail.readonly`, `gmail.modify`, `gmail.compose`, `drive`, and `drive.readonly` as **restricted scopes**.

## 4. Account Connection (Post-M3)
Once M3 is implemented, authenticate accounts via the built-in CLI (e.g., personal and work aliases) using PKCE loopback login.
