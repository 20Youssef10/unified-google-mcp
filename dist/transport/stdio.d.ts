import type { AppConfig } from '../config/env.js';
import type { AppLogger } from '../logging/logger.js';
export declare function startStdioServer(config: AppConfig, logger: AppLogger): Promise<{
    close: () => Promise<void>;
}>;
