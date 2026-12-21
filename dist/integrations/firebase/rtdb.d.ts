import type { IntegrationModule } from '../types.js';
/**
 * Firebase Realtime Database. Instance inventory goes through the
 * Firebasedatabase API; data access uses the RTDB REST endpoints
 * ({databaseURL}/{path}.json) with an OAuth bearer token.
 */
export declare const firebaseRealtimeDbModule: IntegrationModule;
