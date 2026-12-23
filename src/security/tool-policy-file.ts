import { readFileSync, statSync } from 'node:fs';
import { z } from 'zod';
import { McpPlatformError } from '../engine/errors.js';

/**
 * P3 #18 — Declarative per-tool policy file.
 *
 * JSON shape:
 * {
 *   "tools": {
 *     "google_cloud_set_project_iam_policy": { "effect": "deny" },
 *     "google_gmail_send_message": { "effect": "confirm", "denyArgPatterns": ["@external\\.com$"] },
 *     "google_sheets_update_range": { "maxArgumentBytes": 8192 }
 *   }
 * }
 *
 * The file is re-read when its mtime changes (hot reload). An unreadable or
 * invalid file fails closed (every tool call is denied) rather than running
 * without the operator's rules.
 */
const RuleSchema = z.object({
  effect: z.enum(['allow', 'deny', 'confirm']).optional(),
  maxArgumentBytes: z.number().int().min(1).optional(),
  denyArgPatterns: z.array(z.string()).optional(),
});

const PolicyFileSchema = z.object({
  tools: z.record(z.string(), RuleSchema).default({}),
});

export type ToolPolicyRule = z.infer<typeof RuleSchema>;
export type ToolPolicyRules = Record<string, ToolPolicyRule>;

export class ToolPolicyFile {
  private rules: ToolPolicyRules = {};
  private lastMtimeMs = -1;

  constructor(private readonly filePath: string) {}

  /** Load (and hot-reload on mtime change). Throws POLICY_DENIED on invalid content. */
  current(): ToolPolicyRules {
    try {
      const stat = statSync(this.filePath);
      if (stat.mtimeMs !== this.lastMtimeMs) {
        const raw = readFileSync(this.filePath, 'utf8');
        const parsed = PolicyFileSchema.safeParse(JSON.parse(raw));
        if (!parsed.success) {
          throw new Error(parsed.error.message);
        }
        this.rules = parsed.data.tools;
        this.lastMtimeMs = stat.mtimeMs;
      }
      return this.rules;
    } catch (err) {
      if (err instanceof McpPlatformError) throw err;
      throw new McpPlatformError('POLICY_DENIED', `Per-tool policy file could not be loaded and failed closed: ${(err as Error).message}`);
    }
  }
}

/** Enforce a single tool's rule. Pure and unit-testable. */
export function enforceToolPolicyRule(
  toolName: string,
  rule: ToolPolicyRule | undefined,
  args: Record<string, unknown>,
  confirmed: boolean,
): void {
  if (!rule) return;
  if (rule.effect === 'deny') {
    throw new McpPlatformError('POLICY_DENIED', `Tool "${toolName}" is denied by the per-tool policy file.`);
  }
  if (rule.maxArgumentBytes !== undefined) {
    const bytes = Buffer.byteLength(JSON.stringify(args), 'utf8');
    if (bytes > rule.maxArgumentBytes) {
      throw new McpPlatformError(
        'POLICY_DENIED',
        `Arguments for "${toolName}" are ${bytes} bytes, exceeding the policy-file limit of ${rule.maxArgumentBytes}.`,
      );
    }
  }
  if (rule.denyArgPatterns?.length) {
    const serialised = JSON.stringify(args);
    for (const pattern of rule.denyArgPatterns) {
      if (new RegExp(pattern).test(serialised)) {
        throw new McpPlatformError('POLICY_DENIED', `Arguments for "${toolName}" match a denied pattern in the per-tool policy file.`);
      }
    }
  }
  if (rule.effect === 'confirm' && !confirmed) {
    throw new McpPlatformError(
      'CONFIRMATION_REQUIRED',
      `Tool "${toolName}" requires explicit confirmation per the per-tool policy file. Re-invoke with _confirm: true.`,
      { details: { tool: toolName, policySource: 'MCP_POLICY_FILE' } },
    );
  }
}
