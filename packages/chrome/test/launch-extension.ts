import { chromium, type BrowserContext } from '@playwright/test';
import { resolve } from 'node:path';

export async function launchWithExtension(): Promise<{ context: BrowserContext; extId: string }> {
  const executablePath = process.env.DISTILL_BROWSER_PATH;
  const dist = resolve('dist');
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    args: [
      '--disable-extensions-except=' + dist,
      '--load-extension=' + dist,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  const isDistillWorker = (worker: { url(): string }): boolean =>
    /^chrome-extension:\/\/[^/]+\/service-worker\.js$/.test(worker.url());
  try {
    const worker = context.serviceWorkers().find(isDistillWorker) ??
      await context.waitForEvent('serviceworker', { predicate: isDistillWorker, timeout: 15_000 });
    return { context, extId: new URL(worker.url()).host };
  } catch (error) {
    await context.close();
    throw error;
  }
}
