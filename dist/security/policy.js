import { createHash, timingSafeEqual } from 'node:crypto';
import { McpPlatformError } from '../engine/errors.js';
const MUTATING_RISKS = new Set(['write', 'destructive', 'external_send']);
const CONFIRMATION_RISKS = new Set(['destructive', 'external_send']);
const SENSITIVE_PREVIEW_KEYS = /token|secret|password|key|authorization|cookie/i;
const MAX_REDACTION_DEPTH = 6;
/**
 * Recursively redact sensitive keys at ANY nesting depth (body.accessToken,
 * config.apiKey, ...) so CONFIRMATION_REQUIRED previews never leak nested
 * credentials. Depth-bounded, which also makes cyclic structures safe.
 */
function redactPreviewValue(value, depth) {
    if (depth <= 0)
        return '[truncated]';
    if (Array.isArray(value)) {
        return value.length <= 20 ? value.map((item) => redactPreviewValue(item, depth - 1)) : '[truncated]';
    }
    if (value !== null && typeof value === 'object') {
        return redactPreviewRecord(value, depth - 1);
    }
    return value;
}
function redactPreviewRecord(args, depth) {
    const out = {};
    for (const [k, v] of Object.entries(args)) {
        out[k] = SENSITIVE_PREVIEW_KEYS.test(k) ? '[REDACTED]' : redactPreviewValue(v, depth);
    }
    return out;
}
function redactPreviewArgs(args) {
    return redactPreviewRecord(args, MAX_REDACTION_DEPTH);
}
export function isRiskAllowed(riskLevel, policy) {
    if (policy.readOnly && MUTATING_RISKS.has(riskLevel)) {
        return false;
    }
    return true;
}
export function requiresConfirmation(riskLevel, policy) {
    return policy.requireConfirmation && CONFIRMATION_RISKS.has(riskLevel);
}
export function enforceToolPolicy(tool, args, policy, confirmed) {
    if (policy.enabledToolAllowlist && !policy.enabledToolAllowlist.has(tool.name)) {
        throw new McpPlatformError('POLICY_DENIED', `Tool "${tool.name}" is not in the enabled allowlist.`);
    }
    if (!isRiskAllowed(tool.riskLevel, policy)) {
        throw new McpPlatformError('POLICY_DENIED', `Tool "${tool.name}" requires "${tool.riskLevel}" permission, which is disabled in read-only mode.`);
    }
    if (requiresConfirmation(tool.riskLevel, policy) && !confirmed) {
        throw new McpPlatformError('CONFIRMATION_REQUIRED', `Tool "${tool.name}" is classified as "${tool.riskLevel}". Re-invoke with explicit user confirmation (_confirm: true) after reviewing the action details.`, {
            details: {
                tool: tool.name,
                riskLevel: tool.riskLevel,
                previewArgs: redactPreviewArgs(args),
                requiredScopes: tool.requiredScopes,
            },
        });
    }
}
function sha256(value) {
    return createHash('sha256').update(value, 'utf8').digest();
}
/**
 * Constant-time Bearer verification using SHA-256 digests (eliminates length leaks)
 * and case-insensitive scheme matching per RFC 9110.
 * Fails closed when `expectedToken` is unset unless caller explicitly opts out.
 */
export function verifyBearerTokenConstantTime(headerValue, expectedToken) {
    if (!expectedToken) {
        return false;
    }
    if (!headerValue) {
        return false;
    }
    const match = /^bearer\s+(.+)$/i.exec(headerValue.trim());
    if (!match || !match[1]) {
        return false;
    }
    return timingSafeEqual(sha256(match[1].trim()), sha256(expectedToken));
}
export function isOriginAllowed(originHeader, allowedOrigins) {
    if (!originHeader) {
        // Non-browser MCP clients normally omit Origin.
        return true;
    }
    if (allowedOrigins.length === 0) {
        return false;
    }
    return allowedOrigins.includes(originHeader);
}
//# sourceMappingURL=policy.js.map