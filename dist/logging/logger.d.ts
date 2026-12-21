import { type DestinationStream, type Logger } from 'pino';
export declare const REDACT_PATHS: string[];
export type AppLogger = Logger;
export interface CreateLoggerOptions {
    level?: string;
    destination?: DestinationStream;
    name?: string;
}
/**
 * Creates a Pino structured logger writing strictly to stderr (fd 2)
 * so STDIO MCP JSON-RPC frames on stdout are never corrupted.
 */
export declare function createLogger(options?: CreateLoggerOptions): AppLogger;
