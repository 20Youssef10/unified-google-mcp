import { z } from 'zod';
import type { IntegrationModule } from '../integrations/types.js';
import type { ExecutionEngine } from '../engine/execution-engine.js';
import { runSteps, type WorkflowStepOutcome } from './workspace-report.js';

/**
 * P0 #2 — unified cross-service search.
 *
 * Fans a single query out to the five Workspace services that carry agent-
 * relevant text, using existing tools so policy, scopes, retries, audit and
 * caching are never bypassed. Results are merged source-tagged; a failed
 * source is reported as data rather than failing the whole search.
 *
 * Ranking is deliberately source-order + per-source cap (a relevance ranker
 * is a product decision — see the plan's open questions). Primary sources:
 * gmail v1 `users.messages.list`, drive v3 `files.list`, calendar v3
 * `events.list`, chat v1 `spaces.search`, people v1 `people.searchContacts`.
 */
const SOURCES = ['gmail', 'drive', 'calendar', 'chat', 'people'] as const;
type Source = (typeof SOURCES)[number];

function collect(data: unknown, source: Source, cap: number): Array<{ source: Source; title: string; id: string; snippet?: string; link?: string }> {
  if (!data || typeof data !== 'object') return [];
  const record = data as Record<string, unknown>;
  const rows = (record.messages ?? record.files ?? record.events ?? record.spaces ?? record.contacts ?? record.results ?? []) as Array<Record<string, unknown>>;
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, cap).map((row, index) => {
    const id = String(row.id ?? row.messageId ?? row.eventId ?? row.name ?? row.resourceName ?? index);
    const title = String(row.subject ?? row.title ?? row.displayName ?? row.name ?? row.summary ?? id);
    const snippetValue = row.snippet ?? row.bodyPreview ?? row.description ?? row.descriptionText;
    const linkValue = row.webViewLink ?? row.htmlLink ?? row.link;
    return {
      source,
      id,
      title,
      ...(snippetValue !== undefined ? { snippet: String(snippetValue).slice(0, 500) } : {}),
      ...(linkValue !== undefined ? { link: String(linkValue) } : {}),
    };
  });
}

export function createWorkspaceSearchModule(getEngine: () => ExecutionEngine): IntegrationModule {
  return {
    id: 'workflow:workspace-search',
    category: 'workflow',
    displayName: 'Workspace Unified Search',
    mode: 'hybrid',
    requiredScopes: [],
    tools: [
      {
        name: 'google_workspace_search',
        service: 'workspace_search',
        title: 'Search Across Workspace',
        description:
          'Search Gmail, Drive, Calendar, Chat spaces and People contacts in one call. Returns a merged, source-tagged result list with per-source status; a failed source does not fail the whole search.',
        inputSchema: z.object({
          query: z.string().min(1).max(500).describe('Query text applied to each selected source.'),
          sources: z
            .array(z.enum(SOURCES))
            .min(1)
            .default([...SOURCES])
            .describe('Workspace services to search (default: all five).'),
          perSource: z.number().int().min(1).max(50).default(10).describe('Maximum results per source.'),
        }),
        requiredScopes: [],
        riskLevel: 'read',
        tier: 'core',
        async handler(input, ctx) {
          const engine = getEngine();
          const steps = input.sources.map((source: Source) => {
            switch (source) {
              case 'gmail':
                return { step: 'gmail', tool: 'google_gmail_search_messages', args: { query: input.query, maxResults: input.perSource } };
              case 'drive':
                return {
                  step: 'drive',
                  tool: 'google_drive_search_files',
                  args: { query: `fullText contains '${input.query.replace(/['\\]/g, '')}' and trashed = false`, pageSize: input.perSource },
                };
              case 'calendar':
                return { step: 'calendar', tool: 'google_calendar_list_events', args: { q: input.query, maxResults: input.perSource } };
              case 'chat':
                return { step: 'chat', tool: 'google_chat_search_spaces', args: { query: input.query, pageSize: input.perSource } };
              case 'people':
                // google_people_search_contacts caps pageSize at 30.
                return { step: 'people', tool: 'google_people_search_contacts', args: { query: input.query, pageSize: Math.min(input.perSource, 30) } };
            }
          });
          const outcome = await runSteps(engine, ctx.accountId, ctx.requestId, steps);
          const bySource: Record<string, WorkflowStepOutcome> = {};
          for (const step of outcome.steps) bySource[step.step] = step;
          const results = input.sources.flatMap((source: Source) => collect(bySource[source]?.ok ? bySource[source]?.data : undefined, source, input.perSource));
          return {
            query: input.query,
            sources: input.sources,
            results,
            resultCount: results.length,
            partialFailure: outcome.partialFailure,
            sourceStatus: input.sources.map((source: Source) => ({
              source,
              ok: bySource[source]?.ok === true,
              ...(bySource[source]?.ok === false ? { error: bySource[source]?.error } : {}),
            })),
          };
        },
      },
    ],
  };
}
