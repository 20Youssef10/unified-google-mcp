import type { AppConfig } from '../config/env.js';
import type { ExecutionEngine } from '../engine/execution-engine.js';
import type { ToolRegistry } from '../registry/tool-registry.js';
import type { McpTaskManager } from './tasks.js';
import { createMetaModule } from './meta-module.js';
import { createDiscoveryMetaModule } from '../discovery/discovery-engine.js';
import { gmailModule } from '../integrations/workspace/gmail.js';
import { driveModule } from '../integrations/workspace/drive.js';
import { calendarModule, docsModule, sheetsModule } from '../integrations/workspace/docs-sheets-calendar.js';
import { chatModule, formsModule, peopleModule, slidesModule, tasksModule } from '../integrations/workspace/extended.js';
import { keepModule } from '../integrations/workspace/keep.js';
import { meetModule } from '../integrations/workspace/meet.js';
import { appsScriptModule } from '../integrations/workspace/script.js';
import { groupsModule } from '../integrations/workspace/groups.js';
import { gmailExtraModule } from '../integrations/workspace/gmail-extra.js';
import { workspaceEventsModule } from '../integrations/workspace/workspace-events.js';
import { gmailCompleteModule } from '../integrations/workspace/gmail-complete.js';
import { adminIdentityModule } from '../integrations/workspace/admin-identity.js';
import { workspaceCompletenessModule } from '../integrations/workspace/workspace-completeness.js';
import { premiumSuiteModule } from '../integrations/workspace/premium-suite.js';
import { driveExtraModule } from '../integrations/workspace/drive-extra.js';
import { docsSheetsSlidesExtraModule } from '../integrations/workspace/docs-sheets-slides-extra.js';
import { workspaceExtrasModule } from '../integrations/workspace/extended-extra.js';
import { classroomModule, workspaceAdminModule } from '../integrations/workspace/admin-suite.js';
import { bigqueryModule, cloudLoggingModule, cloudStorageModule } from '../integrations/cloud/gcp.js';
import { cloudPlatformModule } from '../integrations/cloud/gcp-extended.js';
import {
  artifactRegistryModule,
  bigtableModule,
  cloudBuildModule,
  cloudDnsModule,
  cloudFunctionsModule,
  cloudKmsModule,
  cloudSchedulerModule,
  cloudTasksModule,
  gkeModule,
  spannerModule,
  vertexAiModule,
} from '../integrations/cloud/gcp-suite.js';
import { cloudOpsModule } from '../integrations/cloud/gcp-ops.js';
import { createCloudWriteModule } from '../integrations/cloud/cloud-write.js';
import { securityPostureModule } from '../integrations/cloud/security-posture.js';
import { createFirebaseLifecycleModule } from '../integrations/firebase/firebase-lifecycle.js';
import { aiBreadthModule } from '../integrations/ai/ai-breadth.js';
import { analyticsBreadthModule } from '../integrations/services/analytics-breadth.js';
import { createCloudAiModule } from '../integrations/cloud/cloud-ai.js';
import { cloudExtrasModule } from '../integrations/cloud/cloud-extras.js';
import { cloudOpsExtrasModule as cloudOpsExtrasV2Module } from '../integrations/cloud/cloud-ops-extras.js';
import { classicAiExtrasModule } from '../integrations/cloud/classic-ai-extras.js';
import { documentAiModule } from '../integrations/cloud/documentai.js';
import { vertexJobsModule } from '../integrations/cloud/vertex-jobs.js';
import { cloudTraceModule } from '../integrations/cloud/cloud-trace.js';
import { firebaseManagementModule } from '../integrations/firebase/management.js';
import { firebaseFirestoreModule } from '../integrations/firebase/firestore.js';
import { firebaseRealtimeDbModule } from '../integrations/firebase/rtdb.js';
import { firebaseAuthAdminModule } from '../integrations/firebase/auth.js';
import { firebaseRemoteConfigModule } from '../integrations/firebase/remoteconfig.js';
import { firebaseMessagingModule } from '../integrations/firebase/messaging.js';
import { firebaseHostingModule } from '../integrations/firebase/hosting.js';
import { firebaseRulesModule } from '../integrations/firebase/rules.js';
import { firebaseAppDistributionModule } from '../integrations/firebase/appdistribution.js';
import { firebaseExtraModule } from '../integrations/firebase/firebase-extra.js';
import { createMapsModule } from '../integrations/maps/maps.js';
import { createMapsExtraModule } from '../integrations/maps/maps-extra.js';
import { createMapsBreadthModule } from '../integrations/maps/maps-breadth.js';
import { youtubeModule } from '../integrations/media/youtube.js';
import { youtubeExtraModule } from '../integrations/media/youtube-extra.js';
import { createGeminiModule } from '../integrations/ai/gemini.js';
import { createGeminiExtraModule } from '../integrations/ai/gemini-extra.js';
import { createServicesModule } from '../integrations/services/services.js';
import { translateExtraModule } from '../integrations/services/translate-extra.js';
import { analyticsModule } from '../integrations/services/analytics-suite.js';
import { developerKnowledgeModule } from '../integrations/developer/developer-knowledge.js';
import { createProxyModule } from '../integrations/mcp-proxy/proxy-module.js';
import { createGooglePlatformsModule } from '../integrations/platforms/google-platforms.js';
import { createTasksModule } from './tasks.js';
import { createWorkflowModule } from '../workflows/workspace-report.js';
import { createCloudInventoryWorkflowModule } from '../workflows/cloud-inventory.js';
import { createWorkspaceSearchModule } from '../workflows/workspace-search.js';

export interface DefaultModuleContext {
  config: AppConfig;
  registry: ToolRegistry;
  getEngine: () => ExecutionEngine;
  taskManager: McpTaskManager;
  fetchFn?: typeof fetch;
}

/**
 * Registers every built-in integration module in a stable order (split out of
 * create-server.ts so the server builder stays focused on transport/protocol
 * wiring and the module catalogue is easy to inspect and extend).
 */
export function registerDefaultModules(ctx: DefaultModuleContext): void {
  const { config, registry, getEngine, taskManager, fetchFn } = ctx;
  registry.registerModule(createMetaModule(registry, { getEngine }));
  registry.registerModule(
    createDiscoveryMetaModule({
      fetchFn,
      manifestPath: config.DISCOVERY_APPROVED_MANIFEST,
      cacheDir: config.DISCOVERY_CACHE_DIR,
    }),
  );
  registry.registerModule(gmailModule);
  registry.registerModule(gmailExtraModule);
  registry.registerModule(workspaceEventsModule);
  registry.registerModule(gmailCompleteModule);
  registry.registerModule(adminIdentityModule);
  registry.registerModule(workspaceCompletenessModule);
  registry.registerModule(premiumSuiteModule);
  registry.registerModule(driveModule);
  registry.registerModule(driveExtraModule);
  registry.registerModule(docsModule);
  registry.registerModule(sheetsModule);
  registry.registerModule(calendarModule);
  registry.registerModule(docsSheetsSlidesExtraModule);
  registry.registerModule(slidesModule);
  registry.registerModule(tasksModule);
  registry.registerModule(workspaceExtrasModule);
  registry.registerModule(chatModule);
  registry.registerModule(peopleModule);
  registry.registerModule(formsModule);
  registry.registerModule(keepModule);
  registry.registerModule(meetModule);
  registry.registerModule(appsScriptModule);
  registry.registerModule(groupsModule);
  registry.registerModule(workspaceAdminModule);
  registry.registerModule(classroomModule);
  registry.registerModule(cloudStorageModule);
  registry.registerModule(bigqueryModule);
  registry.registerModule(cloudLoggingModule);
  registry.registerModule(cloudPlatformModule);
  registry.registerModule(cloudFunctionsModule);
  registry.registerModule(cloudSchedulerModule);
  registry.registerModule(cloudTasksModule);
  registry.registerModule(cloudKmsModule);
  registry.registerModule(gkeModule);
  registry.registerModule(artifactRegistryModule);
  registry.registerModule(cloudBuildModule);
  registry.registerModule(cloudDnsModule);
  registry.registerModule(spannerModule);
  registry.registerModule(bigtableModule);
  registry.registerModule(vertexAiModule);
  registry.registerModule(cloudOpsModule);
  registry.registerModule(
    createCloudWriteModule({
      secretWrite: config.MCP_CLOUD_SECRET_WRITE,
      iamKeyWrite: config.MCP_CLOUD_IAM_KEY_WRITE,
    }),
  );
  registry.registerModule(securityPostureModule);
  registry.registerModule(createCloudAiModule(fetchFn));
  registry.registerModule(aiBreadthModule);
  registry.registerModule(analyticsBreadthModule);
  registry.registerModule(cloudExtrasModule);
  registry.registerModule(cloudOpsExtrasV2Module);
  registry.registerModule(classicAiExtrasModule);
  registry.registerModule(documentAiModule);
  registry.registerModule(vertexJobsModule);
  registry.registerModule(cloudTraceModule);
  registry.registerModule(
    createFirebaseLifecycleModule({ crashlyticsAlpha: config.MCP_FIREBASE_CRASHLYTICS_ALPHA }),
  );
  registry.registerModule(firebaseManagementModule);
  registry.registerModule(firebaseFirestoreModule);
  registry.registerModule(firebaseRealtimeDbModule);
  registry.registerModule(firebaseAuthAdminModule);
  registry.registerModule(firebaseRemoteConfigModule);
  registry.registerModule(firebaseMessagingModule);
  registry.registerModule(firebaseHostingModule);
  registry.registerModule(firebaseRulesModule);
  registry.registerModule(firebaseAppDistributionModule);
  registry.registerModule(firebaseExtraModule);
  registry.registerModule(createMapsModule(fetchFn));
  registry.registerModule(createMapsBreadthModule(fetchFn));
  registry.registerModule(createMapsExtraModule(fetchFn));
  registry.registerModule(youtubeModule);
  registry.registerModule(youtubeExtraModule);
  registry.registerModule(createGeminiModule(fetchFn, config.GOOGLE_GEMINI_API_KEY));
  registry.registerModule(createGeminiExtraModule(fetchFn, config.GOOGLE_GEMINI_API_KEY));
  registry.registerModule(createServicesModule({ fetchFn: fetchFn, cseKey: config.GOOGLE_CSE_KEY }));
  registry.registerModule(translateExtraModule);
  registry.registerModule(analyticsModule);
  registry.registerModule(developerKnowledgeModule);
  registry.registerModule(createGooglePlatformsModule(fetchFn));
  if (config.MCP_PROXY_ENABLED) {
    registry.registerModule(createProxyModule());
  }
  registry.registerModule(createTasksModule({ tasks: taskManager, getEngine }));
  registry.registerModule(createWorkflowModule(getEngine));
  registry.registerModule(createCloudInventoryWorkflowModule(getEngine));
  registry.registerModule(createWorkspaceSearchModule(getEngine));
}
