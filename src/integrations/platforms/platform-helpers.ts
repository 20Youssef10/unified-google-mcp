import { z } from 'zod';
import { McpPlatformError } from '../../engine/errors.js';
import { headersToRecord, mintAccessToken } from '../../auth/access-token.js';
import { readTextCapped, statusToCode } from '../rest-helpers.js';
import type { ExecutionContext, ToolDefinition } from '../types.js';

/**
 * Shared helpers for the curated non-Discovery Google platform adapters.
 * Every request uses fixed https://*.googleapis.com / maps.googleapis.com hosts,
 * fixed least-privilege scopes, `redirect: 'error'`, caller abort signals and
 * capped response bodies.
 */

export const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';
export const CLOUD_PLATFORM_RO = 'https://www.googleapis.com/auth/cloud-platform.read-only';
export const PHOTOS_PICKER = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
export const PHOTOS_APPEND = 'https://www.googleapis.com/auth/photoslibrary.appendonly';
export const PHOTOS_APP_READ = 'https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata';
export const ADWORDS = 'https://googleapis.com/auth/adwords';
export const ADMANAGER_RO = 'https://www.googleapis.com/auth/admanager.readonly';

export const MAX_TEXT_BYTES = 256 * 1024;
export const MAX_IMAGE_BYTES = 512 * 1024;

export function requireApiKey(ctx: ExecutionContext, tool: string): string {
  if (!ctx.apiKey) {
    throw new McpPlatformError('AUTH_REQUIRED', `${tool} requires GOOGLE_API_KEY.`);
  }
  return ctx.apiKey;
}

export function modelArmorLocation(value: string): string {
  const loc = location(value);
  if (loc === 'global') {
    throw new McpPlatformError('INVALID_ARGUMENT', 'Model Armor templates and sanitisation require a specific regional location (e.g. us-central1), not global.');
  }
  return loc;
}

export function customerId(value: string): string {
  if (!/^\d{10,12}$/.test(value)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'customerId must be a 10–12 digit Google Ads customer ID without hyphens.');
  }
  return value;
}

export function projectId(value: string): string {
  if (!/^[a-z0-9][a-z0-9-]{4,62}$/.test(value)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'project must be a valid Google Cloud project ID.');
  }
  return value;
}

export function location(value: string): string {
  if (!/^[a-z0-9-]{2,32}$/.test(value)) {
    throw new McpPlatformError('INVALID_ARGUMENT', 'location must be a valid GCP region (e.g. us-central1).');
  }
  return value;
}

export async function oauthHeaders(
  ctx: ExecutionContext,
  scopes: readonly string[],
  toolName: string,
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  const client = await ctx.getAuthClient(scopes);
  const raw = await client.getRequestHeaders?.();
  const headers: Record<string, string> = raw
    ? { ...headersToRecord(raw), 'content-type': 'application/json' }
    : {
        authorization: `Bearer ${await mintAccessToken(client, `${toolName} could not obtain an OAuth access token.`)}`,
        'content-type': 'application/json',
      };
  return { ...headers, ...extra };
}

export async function requestJson(
  url: URL | string,
  init: RequestInit,
  ctx: ExecutionContext,
  toolName: string,
  fetchFn: typeof fetch,
): Promise<unknown> {
  const res = await fetchFn(url, { ...init, redirect: 'error', signal: ctx.abortSignal });
  if (!res.ok) {
    const detail = (await readTextCapped(res, 8 * 1024).catch(() => '')).slice(0, 200);
    throw new McpPlatformError(statusToCode(res.status), `${toolName} HTTP ${res.status}: ${detail}`, {
      retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
    });
  }
  if (res.status === 204) return { ok: true, status: 204 };
  const body = await readTextCapped(res, MAX_TEXT_BYTES);
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return { text: body };
  }
}

export async function requestImage(
  url: URL,
  ctx: ExecutionContext,
  toolName: string,
  fetchFn: typeof fetch,
): Promise<{ mimeType: string; base64: string; bytes: number }> {
  const res = await fetchFn(url, {
    method: 'GET',
    redirect: 'error',
    signal: ctx.abortSignal,
    headers: { 'X-Goog-Api-Key': requireApiKey(ctx, toolName) },
  });
  if (!res.ok) {
    const detail = (await readTextCapped(res, 8 * 1024).catch(() => '')).slice(0, 200);
    throw new McpPlatformError(statusToCode(res.status), `${toolName} HTTP ${res.status}: ${detail}`, {
      retryable: res.status === 429 || (res.status >= 500 && res.status !== 501),
    });
  }
  const declared = Number(res.headers?.get?.('content-length') ?? '0');
  if (declared > MAX_IMAGE_BYTES) {
    throw new McpPlatformError('INVALID_ARGUMENT', `${toolName} image exceeds the ${MAX_IMAGE_BYTES} byte cap.`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new McpPlatformError('INVALID_ARGUMENT', `${toolName} image exceeds the ${MAX_IMAGE_BYTES} byte cap.`);
  }
  return {
    mimeType: res.headers?.get?.('content-type') ?? 'image/png',
    base64: buffer.toString('base64'),
    bytes: buffer.byteLength,
  };
}

/** Convenience wrapper that binds fetchFn to every handler. */
export function tool<T extends z.ZodTypeAny>(
  def: (fetchFn: typeof fetch) => ToolDefinition<T>,
  fetchFn: typeof fetch,
): ToolDefinition<T> {
  return def(fetchFn);
}

