import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: { name: 'node',          include: ['packages/core/test/**/*.test.ts', 'packages/chrome/test/skeleton.test.ts', 'packages/chrome/test/pdf-transport.test.ts', 'packages/chrome/test/settings.test.ts', 'packages/chrome/test/security.test.ts', 'packages/chrome/test/history.test.ts', 'packages/chrome/test/batch.test.ts', 'packages/chrome/test/fab-move.test.ts'] },
      },
      {
        test: {
          name: 'dom',
          environment: 'happy-dom',
          include: ['packages/chrome/test/adapters.test.ts', 'packages/chrome/test/list.test.ts', 'packages/chrome/test/robustness.test.ts', 'packages/chrome/test/clipboard.test.ts', 'packages/chrome/test/trim.test.ts', 'packages/chrome/test/historyView.test.ts', 'packages/chrome/test/analyticsView.test.ts', 'packages/chrome/test/ui.test.ts', 'packages/chrome/test/selection.test.ts'],
        },
      },
    ],
  },
});
