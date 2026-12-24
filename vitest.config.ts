import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    globals: false,
    testTimeout: 15_000,
    // P2-12: fail fast instead of attempting a real GCE metadata DNS lookup.
    env: {
      GCE_METADATA_HOST: '127.0.0.1:1',
    },
  },
});
