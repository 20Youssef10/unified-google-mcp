import { z } from 'zod';
import type { IntegrationModule } from '../types.js';
import { cachedGoogleClient } from '../google-clients.js';

const FIREBASE_READ = 'https://www.googleapis.com/auth/firebase.readonly';

/**
 * Firebase Management API (v1beta1): Firebase project and app inventory.
 * PROJECT_IDENTIFIER in resource names accepts the project id or number.
 */
export const firebaseManagementModule: IntegrationModule = {
  id: 'firebase:management',
  category: 'firebase',
  displayName: 'Firebase Management',
  mode: 'hybrid',
  requiredScopes: [FIREBASE_READ],
  tools: [
    {
      name: 'google_firebase_list_projects',
      service: 'firebase_management',
      title: 'List Firebase Projects',
      description: 'List Firebase projects accessible to the account, with their linked GCP project info.',
      inputSchema: z.object({
        pageSize: z.number().int().min(1).max(100).default(25),
        pageToken: z.string().optional(),
      }),
      requiredScopes: [FIREBASE_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE_READ]);
        const firebase = cachedGoogleClient('firebase', 'v1beta1', auth);
        const res = await firebase.projects.list(
          { pageSize: input.pageSize, pageToken: input.pageToken },
          { signal: ctx.abortSignal },
        );
        return { firebaseProjects: res.data.results ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },
    {
      name: 'google_firebase_list_apps',
      service: 'firebase_management',
      title: 'List Firebase Apps',
      description: 'List Android, iOS and Web apps registered under a Firebase project (namespaces, package ids).',
      inputSchema: z.object({
        project: z.string().min(1).describe('Firebase project id or number'),
        pageSize: z.number().int().min(1).max(100).default(50),
        pageToken: z.string().optional(),
      }),
      requiredScopes: [FIREBASE_READ],
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE_READ]);
        const firebase = cachedGoogleClient('firebase', 'v1beta1', auth);
        const res = await firebase.projects.searchApps(
          { parent: `projects/${input.project}`, pageSize: input.pageSize, pageToken: input.pageToken },
          { signal: ctx.abortSignal },
        );
        return { apps: res.data.apps ?? [], nextPageToken: res.data.nextPageToken ?? undefined };
      },
    },
    {
      name: 'google_firebase_get_admin_sdk_config',
      service: 'firebase_management',
      title: 'Get Admin SDK Config',
      description: 'Fetch the Admin SDK bootstrap config (databaseURL, storageBucket, projectId) for a Firebase project.',
      inputSchema: z.object({
        project: z.string().min(1).describe('Firebase project id or number'),
      }),
      requiredScopes: [FIREBASE_READ], // aligned with the handler's getAuthClient call
      riskLevel: 'read',
      tier: 'extended',
      async handler(input, ctx) {
        const auth = await ctx.getAuthClient([FIREBASE_READ]);
        const firebase = cachedGoogleClient('firebase', 'v1beta1', auth);
        const res = await firebase.projects.getAdminSdkConfig(
          { name: `projects/${input.project}/adminSdkConfig` },
          { signal: ctx.abortSignal },
        );
        return res.data;
      },
    },
  ],
};
