import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'packages/chrome/test',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
});
