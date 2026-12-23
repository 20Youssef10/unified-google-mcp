import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Request-scoped account binding. The HTTP transport resolves the authenticated
 * bearer token to a stored account alias and stores it here so that every tool
 * invocation inside that request runs against the right Google account, without
 * clients having to pass `_account` explicitly. STDIO always uses "default".
 */
export interface RequestAccountScope {
  /**
   * The alias bound by authentication, if any. Undefined for single-token and
   * unauthenticated-loopback HTTP deployments, where `_account` remains
   * selectable (C-02 / M-04). Consumers fall back to `'default'` explicitly.
   */
  accountAlias?: string;
  /** Authentication subject used for rate limiting (token alias or remote address). */
  authSubject: string;
  /**
   * W3C Trace Context (SEP-414 correlation) captured from the inbound HTTP
   * request headers. Propagated into tool audit logs so a client-supplied
   * trace id correlates with this server's audit trail (and Cloud Trace
   * integrations). STDIO leaves these undefined.
   */
  traceparent?: string;
  tracestate?: string;
  /** W3C baggage header (simplified key/value view) if the client sent one. */
  baggage?: string;
}

const storage = new AsyncLocalStorage<RequestAccountScope>();

export function runWithAccountScope<T>(scope: RequestAccountScope, fn: () => Promise<T>): Promise<T> {
  return storage.run(scope, fn);
}

export function getRequestAccount(): string | undefined {
  return storage.getStore()?.accountAlias;
}

/** W3C trace context of the current request, for audit-log correlation. */
export function getRequestTraceContext(): { traceparent?: string; tracestate?: string; baggage?: string } {
  const store = storage.getStore();
  return store ? { traceparent: store.traceparent, tracestate: store.tracestate, baggage: store.baggage } : {};
}
