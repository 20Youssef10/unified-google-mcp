import { readFileSync, watch, type FSWatcher } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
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
 * The file is watched with `fs.watch` and reloaded on change (no per-call
 * statSync on the hot path — M-15). `denyArgPatterns` are compiled once at
 * load time; an invalid regex fails closed as POLICY_DENIED.
 *
 * SECURITY NOTE (ReDoS): `denyArgPatterns` are operator-supplied regular
 * expressions evaluated against the serialised tool arguments. Keep them
 * simple and anchored; a catastrophic-backtracking pattern can block the
 * event loop on large inputs. Prefer `maxArgumentBytes` as a first line of
 * defence.
 *
 * An unreadable or invalid file fails closed (every tool call is denied)
 * rather than running without the operator's rules.
 */
const RuleSchema = z.object({
  effect: z.enum(['allow', 'deny', 'confirm']).optional(),
  maxArgumentBytes: z.number().int().min(1).optional(),
  denyArgPatterns: z.array(z.string()).optional(),
});

const PolicyFileSchema = z.object({
  tools: z.record(z.string(), RuleSchema).default({}),
});

export type ToolPolicyRule = z.infer<typeof RuleSchema> & {
  /** Compiled once at load time (M-15). */
  denyArgRegexes?: RegExp[];
};
export type ToolPolicyRules = Record<string, ToolPolicyRule>;

export class ToolPolicyFile {
  private rules: ToolPolicyRules = {};
  private loadError: string | undefined;
  private watcher?: FSWatcher;

  constructor(private readonly filePath: string) {
    this.reload();
    try {
      // BUG-3: watch the parent directory, not the file inode — atomic
      // replacements (mv tmp policy.json, editors, ConfigMap symlink swaps)
      // replace the inode and would silently stop a file watcher.
      const resolved = resolve(this.filePath);
      const dir = dirname(resolved);
      const target = basename(resolved);
      this.watcher = watch(dir, { persistent: false }, (_event, filename) => {
        const name = filename === null ? null : String(filename);
        if (name === null || name === target || name === '..data' || name.startsWith('..')) {
          this.reload();
        }
      });
      this.watcher.on('error', () => undefined);
      this.watcher.unref?.();
    } catch {
      // Watching is best-effort (the parent directory may not exist yet);
      // reload errors still fail closed on the next call.
    }
  }

  private reload(): void {
    try {
      const raw = readFileSync(this.filePath, 'utf8');
      const parsed = PolicyFileSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        throw new Error(parsed.error.message);
      }
      const compiled: ToolPolicyRules = {};
      for (const [toolName, rule] of Object.entries(parsed.data.tools)) {
        const denyArgRegexes = rule.denyArgPatterns?.map((pattern) => new RegExp(pattern));
        compiled[toolName] = { ...rule, ...(denyArgRegexes ? { denyArgRegexes } : {}) };
      }
      this.rules = compiled;
      this.loadError = undefined;
    } catch (err) {
      this.loadError = `Per-tool policy file could not be loaded and failed closed: ${(err as Error).message}`;
      this.rules = {};
    }
  }

  /** Close the watcher (tests / shutdown). */
  close(): void {
    this.watcher?.close();
    this.watcher = undefined;
  }

  /** Return the current compiled rules. Throws POLICY_DENIED on invalid content. */
  current(): ToolPolicyRules {
    if (this.loadError) {
      throw new McpPlatformError('POLICY_DENIED', this.loadError);
    }
    return this.rules;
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
  if (rule.denyArgRegexes?.length || rule.denyArgPatterns?.length) {
    const serialised = JSON.stringify(args);
    let regexes: RegExp[];
    try {
      regexes = rule.denyArgRegexes ?? (rule.denyArgPatterns ?? []).map((pattern) => new RegExp(pattern));
    } catch (err) {
      throw new McpPlatformError(
        'POLICY_DENIED',
        `Invalid denyArgPatterns regex for "${toolName}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    for (const regex of regexes) {
      if (regex.test(serialised)) {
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
