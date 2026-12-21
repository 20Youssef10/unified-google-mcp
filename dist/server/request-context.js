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
//# sourceMappingURL=request-context.js.map