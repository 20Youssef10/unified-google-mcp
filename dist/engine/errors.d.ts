import type { NormalisedToolError } from '../integrations/types.js';
export declare class McpPlatformError extends Error {
    readonly code: NormalisedToolError['code'];
    readonly retryable: boolean;
    readonly details?: unknown;
    constructor(code: NormalisedToolError['code'], message: string, options?: {
        retryable?: boolean;
        details?: unknown;
        cause?: unknown;
    });
    toJSON(): NormalisedToolError;
}
export declare function normaliseError(error: unknown): McpPlatformError;
