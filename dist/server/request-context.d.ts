/**
 * Request-scoped account binding. The HTTP transport resolves the authenticated
 * bearer token to a stored account alias and stores it here so that every tool
 * invocation inside that request runs against the right Google account, without
 * clients having to pass `_account` explicitly. STDIO always uses "default".
 */
export interface RequestAccountScope {
    accountAlias: string;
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
export declare function runWithAccountScope<T>(scope: RequestAccountScope, fn: () => Promise<T>): Promise<T>;
export declare function getRequestAccount(): string | undefined;
export declare function getRequestAuthSubject(): string | undefined;
/** W3C trace context of the current request, for audit-log correlation. */
export declare function getRequestTraceContext(): {
    traceparent?: string;
    tracestate?: string;
    baggage?: string;
};
