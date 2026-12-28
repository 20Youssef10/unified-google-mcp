import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    globals: false,
    testTimeout: 15_000,
    // Cap worker fan-out (audit CQ4): avoids spawning one worker per CPU on large hosts.
    maxWorkers: 8,
    // P2-12: fail fast instead of attempting a real GCE metadata DNS lookup.
    env: {
      GCE_METADATA_HOST: '127.0.0.1:1',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/**/*.d.ts'],
      // P2-12: regression floor; tighten as coverage grows.
      thresholds: {
        lines: 30,
        functions: 30,
        branches: 20,
        statements: 30,
      },
    },
  },
});
