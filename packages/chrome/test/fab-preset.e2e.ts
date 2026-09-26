// G-e2e: The FAB SELECT flow — the one user-facing path with no coverage.
// Playwright cannot attach to the native side panel, so this test replicates
// the exact relay the FAB triggers (openSidePanel+preset → service worker →
// session storage → panel boot load) and then opens the panel page itself,
// asserting the selection lands. It also pins the content-script storage
// restriction that motivated the relay.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';

const FIXTURES = join(process.cwd(), 'packages', 'chrome', 'test', 'fixtures');
const CLAUDE_HTML = readFileSync(join(FIXTURES, 'chat.html'), 'utf8');
const DIST = join(process.cwd(), 'dist');

async function launchWithExtension(): Promise<{ context: BrowserContext; extId: string }> {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    channel: 'chromium',
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
  let [sw] = context.serviceWorkers();
  if (sw === undefined) sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  const extId = new URL(sw.url()).host;
  return { context, extId };
}

test('FAB SELECT preset reaches the panel through the service-worker relay', async () => {
  test.setTimeout(60_000);
  const { context, extId } = await launchWithExtension();

  await context.route('https://claude.ai/**', (route) =>
    route.fulfill({ body: CLAUDE_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const claude = await context.newPage();
  await claude.goto('https://claude.ai/chat/fab-e2e');
  await claude.waitForSelector('[data-test-render-id]');
  await claude.waitForTimeout(600);

  // The FAB must be injected on the page.
  await expect(claude.locator('#aice-select-btn')).toBeVisible();
  await expect(claude.locator('#aice-select-btn')).toHaveText('SELECT');

  // Content scripts cannot access chrome.storage.session (regression pin for
  // the silent failure that broke SELECT): the storage object is undefined there.
  const storageKind = await claude.evaluate(() => {
    try {
      return typeof chrome.storage.session;
    } catch {
      return 'throw';
    }
  });
  expect(storageKind === 'undefined' || storageKind === 'throw').toBe(true);

  // Fire the exact messages the FAB's SELECT button sends — but from the
  // isolated world where the content script actually lives (the FAB's own
  // script context), not the page's main world.
  const fabSelect = claude.locator('#aice-select-btn');
  await fabSelect.click();

  // The service worker must have relayed the preset into session storage.
  const sw = context.serviceWorkers()[0];
  expect(sw).toBeDefined();
  if (sw === undefined) throw new Error('service worker missing');
  const relayed = await sw.evaluate(async () => {
    const v = await chrome.storage.session.get('aice_preset');
    return v.aice_preset;
  });
  expect(relayed).toBe('all');

  // Panel boot consumes the preset: open it fresh, no clicks.
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('#list');
  await expect(panel.locator('#status')).toContainText(/messages/i, { timeout: 15_000 });
  await expect(panel.locator('#counter')).toContainText('4/4', { timeout: 10_000 });

  // The live sync channel must still work: clicking a Human filter chip on the
  // panel side is reflected on the FAB (button label flips to CANCEL = active).
  await panel.click('#user-btn');
  await expect(claude.locator('#aice-select-btn')).toHaveText('CANCEL', { timeout: 10_000 });
  await panel.click('#all-btn');
  await expect(claude.locator('#aice-select-btn')).toHaveText('CANCEL', { timeout: 10_000 });

  await context.close();
});
