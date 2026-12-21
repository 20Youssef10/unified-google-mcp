import { AsyncLocalStorage } from 'node:async_hooks';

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
}

const storage = new AsyncLocalStorage<RequestAccountScope>();

export function runWithAccountScope<T>(scope: RequestAccountScope, fn: () => Promise<T>): Promise<T> {
  return storage.run(scope, fn);
}

export function getRequestAccount(): string | undefined {
  return storage.getStore()?.accountAlias;
}

export function getRequestAuthSubject(): string | undefined {
  return storage.getStore()?.authSubject;
}
