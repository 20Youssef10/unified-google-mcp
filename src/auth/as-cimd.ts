/** CIMD (2026-07-28) URL client_id validation and document fetching. */

export interface CimdFetchContext {
  cimdFetch: typeof fetch;
  clock: () => number;
  cache: Map<string, { doc: Record<string, unknown>; expiresAt: number }>;
}

export function isCimdUrl(clientId: string): boolean {
  if (clientId.length > 2048) return false;
  try {
    const uri = new URL(clientId);
    return (
      uri.protocol === 'https:' &&
      !uri.username &&
      !uri.password &&
      !uri.hash &&
      uri.pathname.length > 1
    );
  } catch {
    return false;
  }
}

/**
 * P1-1: fetch and validate a Client ID Metadata Document at the client_id
 * URL. Timeout 5 s, 64 kB cap, cached with a short TTL (or Cache-Control
 * max-age capped at 5 min).
 */
export async function fetchCimdDocument(clientId: string, ctx: CimdFetchContext): Promise<{ doc: Record<string, unknown> } | { error: string }> {
  const cached = ctx.cache.get(clientId);
  if (cached && cached.expiresAt > ctx.clock()) {
    return { doc: cached.doc };
  }
  let text: string;
  let maxAgeSeconds = 300;
  try {
    const res = await ctx.cimdFetch(clientId, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return { error: `The client metadata document at ${clientId} returned HTTP ${res.status}.` };
    const declaredLength = Number(res.headers?.get?.('content-length') ?? '0');
    if (Number.isFinite(declaredLength) && declaredLength > 64 * 1024) {
      return { error: 'The client metadata document exceeds the 64 kB size cap.' };
    }
    text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > 64 * 1024) {
      return { error: 'The client metadata document exceeds the 64 kB size cap.' };
    }
    const cacheControl = res.headers?.get?.('cache-control') ?? '';
    const maxAge = /max-age=(\d+)/i.exec(cacheControl);
    if (maxAge) maxAgeSeconds = Math.min(300, Math.max(0, Number(maxAge[1])));
  } catch (err) {
    return { error: `The client metadata document at ${clientId} could not be fetched: ${err instanceof Error ? err.message : String(err)}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: 'The client metadata document is not valid JSON.' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: 'The client metadata document must be a JSON object.' };
  }
  const doc = parsed as Record<string, unknown>;
  if (doc.client_id !== clientId) {
    return { error: 'The client metadata document client_id does not match the client_id URL exactly.' };
  }
  if (typeof doc.client_name !== 'string' || doc.client_name.length === 0) {
    return { error: 'The client metadata document must contain client_name.' };
  }
  if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0) {
    return { error: 'The client metadata document must contain redirect_uris.' };
  }
  ctx.cache.set(clientId, { doc, expiresAt: ctx.clock() + maxAgeSeconds * 1000 });
  return { doc };
}

