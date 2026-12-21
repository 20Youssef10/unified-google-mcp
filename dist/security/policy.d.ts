import type { RiskLevel, ToolDefinition } from '../integrations/types.js';
export interface PolicyConfig {
    readOnly: boolean;
    requireConfirmation: boolean;
    enabledToolAllowlist?: ReadonlySet<string>;
}
export declare function isRiskAllowed(riskLevel: RiskLevel, policy: PolicyConfig): boolean;
export declare function requiresConfirmation(riskLevel: RiskLevel, policy: PolicyConfig): boolean;
export declare function enforceToolPolicy(tool: ToolDefinition<any>, args: Record<string, unknown>, policy: PolicyConfig, confirmed: boolean): void;
/**
 * Constant-time Bearer verification using SHA-256 digests (eliminates length leaks)
 * and case-insensitive scheme matching per RFC 9110.
 * Fails closed when `expectedToken` is unset unless caller explicitly opts out.
 */
export declare function verifyBearerTokenConstantTime(headerValue: string | undefined, expectedToken: string | undefined): boolean;
export declare function isOriginAllowed(originHeader: string | undefined, allowedOrigins: readonly string[]): boolean;
