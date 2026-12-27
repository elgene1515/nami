import { defineConfig } from 'vitest/config';

// Tests never open a port and never touch a database on disk:
// API tests call the Hono app in-process against an in-memory PGlite.
export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/api/test/**/*.test.ts', 'apps/web/test/**/*.test.ts', 'apps/mobile/test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
