import { AsyncLocalStorage } from 'node:async_hooks';
const storage = new AsyncLocalStorage();
export function runWithAccountScope(scope, fn) {
    return storage.run(scope, fn);
}
export function getRequestAccount() {
    return storage.getStore()?.accountAlias;
}
export function getRequestAuthSubject() {
    return storage.getStore()?.authSubject;
}
/** W3C trace context of the current request, for audit-log correlation. */
export function getRequestTraceContext() {
    const store = storage.getStore();
    return store ? { traceparent: store.traceparent, tracestate: store.tracestate, baggage: store.baggage } : {};
}
//# sourceMappingURL=request-context.js.map