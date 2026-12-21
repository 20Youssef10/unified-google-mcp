import pino, { type DestinationStream, type Logger } from 'pino';

export const REDACT_PATHS = [
  'authorization',
  'headers.authorization',
  'req.headers.authorization',
  'access_token',
  'accessToken',
  'refresh_token',
  'refreshToken',
  'client_secret',
  'clientSecret',
  'masterKey',
  'apiKey',
  'token',
  'cookie',
  'headers.cookie',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.access_token',
  '*.accessToken',
  '*.refresh_token',
  '*.refreshToken',
  '*.client_secret',
  '*.clientSecret',
  '*.masterKey',
  '*.authorization',
  '*.apiKey',
  '*.token',
  '*.password',
  '*.secret',
];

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
export function createLogger(options: CreateLoggerOptions = {}): AppLogger {
  const destination = options.destination ?? pino.destination({ fd: 2, sync: false });
  return pino(
    {
      name: options.name ?? 'google-ecosystem-mcp',
      level: options.level ?? 'info',
      redact: {
        paths: REDACT_PATHS,
        censor: '[REDACTED]',
      },
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination,
  );
}
