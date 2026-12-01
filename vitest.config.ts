import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // The executable wrapper is run by the packed-archive smoke tests (tests/package).
      exclude: ['src/cli/bin.ts'],
      reporter: ['text', 'lcov'],
      // Enforced by `npm run test:coverage`; keep at or above the 1.x jest thresholds.
      thresholds: {
        statements: 80,
        branches: 68,
        functions: 80,
        lines: 80,
      },
    },
  },
});
