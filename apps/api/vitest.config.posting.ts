import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'test/posting/**/*.spec.ts',
      'test/invitations/**/*.spec.ts',
      'test/collections/**/*.spec.ts',
      'test/billing/**/*.spec.ts',
      'test/reports/**/*.spec.ts',
    ],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
