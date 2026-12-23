import type { McpServer } from '@modelcontextprotocol/server';

/**
 * P3 #16 — MCP Apps interactive result resources.
 *
 * Registers `ui://` HTML resources for the spreadsheet / warehouse / analytics
 * tools and exposes them on tool results as a `resource_link` content block
 * plus `_meta.ui.resourceUri`. Clients that support the MCP Apps extension
 * (`io.modelcontextprotocol/ui`) render the table/chart instead of raw JSON;
 * clients that do not simply ignore the extra block.
 *
 * The resource is a self-contained HTML app shell: it renders the tool's
 * `structuredContent` (the same object the server already returns) as a table
 * or bar chart. No network access, no external assets.
 */
export interface UiView {
  toolName: string;
  uri: string;
  name: string;
  title: string;
  description: string;
  mimeType: string;
  html: string;
}

const MCP_APP_MIME = 'text/html;profile=mcp-app';

/** Generic defensive shell: receives structured content and renders a table or chart. */
function appShell(kind: 'table' | 'chart', title: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 14px/1.4 system-ui, sans-serif; margin: 16px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #8884; padding: 4px 8px; text-align: left; vertical-align: top; }
  .bars { display: flex; align-items: flex-end; gap: 4px; height: 160px; margin-top: 12px; }
  .bar { background: #4a7; min-width: 8px; }
  .muted { opacity: .7; }
</style></head><body>
<h1>${title}</h1>
<div id="root" class="muted">Waiting for tool result…</div>
<script>
(function () {
  var KIND = ${JSON.stringify(kind)};
  function rowsFrom(structured) {
    var data = structured && structured.data;
    if (!data) return [];
    if (Array.isArray(data.rows)) return data.rows;
    if (Array.isArray(data.records)) return data.records;
    if (Array.isArray(data.values)) return data.values;
    if (Array.isArray(data)) return data;
    return [];
  }
  function render(structured) {
    var rows = rowsFrom(structured);
    var root = document.getElementById('root');
    if (!rows.length) { root.textContent = 'No rows returned.'; return; }
    root.className = '';
    if (KIND === 'chart') {
      var nums = rows.map(function (r) { return Array.isArray(r) ? Number(r[r.length - 1]) : Number(r.metric || r.value || 0); }).filter(function (n) { return !isNaN(n); });
      var max = Math.max.apply(null, nums.concat([1]));
      var bars = document.createElement('div'); bars.className = 'bars';
      nums.forEach(function (n) { var b = document.createElement('div'); b.className = 'bar'; b.style.height = Math.max(2, Math.round(160 * n / max)) + 'px'; b.title = String(n); bars.appendChild(b); });
      root.appendChild(bars);
      var t = table(rows); root.appendChild(t);
    } else {
      root.appendChild(table(rows));
    }
  }
  function table(rows) {
    var el = document.createElement('table');
    var head = document.createElement('tr');
    var cols = Object.keys(rows[0] && typeof rows[0] === 'object' && !Array.isArray(rows[0]) ? rows[0] : (rows[0] || []));
    if (!cols.length) cols = rows[0].map(function (_, i) { return 'col' + (i + 1); });
    cols.forEach(function (c) { var th = document.createElement('th'); th.textContent = c; head.appendChild(th); });
    el.appendChild(head);
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      var vals = Array.isArray(r) ? r : cols.map(function (c) { return r[c]; });
      vals.forEach(function (v) { var td = document.createElement('td'); td.textContent = v == null ? '' : String(v); tr.appendChild(td); });
      el.appendChild(tr);
    });
    return el;
  }
  window.addEventListener('message', function (ev) {
    var msg = ev.data || {};
    if (msg.structuredContent) render(msg.structuredContent);
  });
  if (window.mcpApp && window.mcpApp.structuredContent) render(window.mcpApp.structuredContent);
})();
</script>
</body></html>`;
}

export const UI_VIEWS: readonly UiView[] = [
  {
    toolName: 'google_sheets_read_range',
    uri: 'ui://sheets/table',
    name: 'sheets-result-table',
    title: 'Sheets Result Table',
    description: 'Interactive table view for google_sheets_read_range results.',
    mimeType: MCP_APP_MIME,
    html: appShell('table', 'Sheets Range'),
  },
  {
    toolName: 'google_bigquery_query',
    uri: 'ui://bigquery/table',
    name: 'bigquery-result-table',
    title: 'BigQuery Result Table',
    description: 'Interactive table view for google_bigquery_query results.',
    mimeType: MCP_APP_MIME,
    html: appShell('table', 'BigQuery Rows'),
  },
  {
    toolName: 'google_analytics_run_report',
    uri: 'ui://analytics/chart',
    name: 'analytics-result-chart',
    title: 'GA4 Result Chart',
    description: 'Interactive chart + table view for google_analytics_run_report results.',
    mimeType: MCP_APP_MIME,
    html: appShell('chart', 'GA4 Report'),
  },
];

export function uiViewForTool(toolName: string): UiView | undefined {
  return UI_VIEWS.find((view) => view.toolName === toolName);
}

/** Register the ui:// resources on the MCP server. */
export function registerUiResources(server: McpServer): void {
  for (const view of UI_VIEWS) {
    server.registerResource(
      view.name,
      view.uri,
      { title: view.title, description: view.description, mimeType: view.mimeType },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: view.mimeType, text: view.html }],
      }),
    );
  }
}

/** Content block + _meta additions for a tool result when a UI view exists. */
export function uiResultExtras(toolName: string): {
  content: Array<{ type: 'resource_link'; uri: string; name: string; description: string; mimeType: string }>;
  meta: Record<string, unknown>;
} | undefined {
  const view = uiViewForTool(toolName);
  if (!view) return undefined;
  return {
    content: [
      {
        type: 'resource_link',
        uri: view.uri,
        name: view.name,
        description: view.description,
        mimeType: view.mimeType,
      },
    ],
    meta: { ui: { resourceUri: view.uri } },
  };
}
