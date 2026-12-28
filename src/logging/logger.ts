import pino, { type DestinationStream, type Logger } from 'pino';

export const REDACT_PATHS = [
  'authorization',
  'headers.authorization',
  'req.headers.authorization',
  '["x-api-key"]',
  '["x-goog-api-key"]',
  'headers["x-api-key"]',
  'req.headers["x-api-key"]',
  'headers["x-goog-api-key"]',
  'req.headers["x-goog-api-key"]',
  'access_token',
  'accessToken',
  'refresh_token',
  'refreshToken',
  'id_token',
  'idToken',
  'client_secret',
  'clientSecret',
  'registration_access_token',
  'registrationAccessToken',
  '*.registration_access_token',
  '*.registrationAccessToken',
  'masterKey',
  'apiKey',
  'api_key',
  'token',
  'cookie',
  'headers.cookie',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'secret',
  'oauthCode',
  'authorizationCode',
  'code_verifier',
  'codeVerifier',
  'software_statement',
  'softwareStatement',
  '*.access_token',
  '*.accessToken',
  '*.refresh_token',
  '*.refreshToken',
  '*.id_token',
  '*.idToken',
  '*.client_secret',
  '*.clientSecret',
  '*.masterKey',
  '*.authorization',
  '*.apiKey',
  '*.api_key',
  '*.token',
  '*.password',
  '*.secret',
  '*.oauthCode',
  '*.authorizationCode',
  '*.code_verifier',
  '*.codeVerifier',
  '*.software_statement',
  '*.softwareStatement',
  '*.["x-api-key"]',
  '*.["x-goog-api-key"]',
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
