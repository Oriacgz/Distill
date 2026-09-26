// Per-platform panel theming, end to end: loading a conversation must switch the
// panel to that platform's accent (dark and light variants), and CANCEL must
// strip [data-source] so the default Claude palette returns. Runs against the
// real dist/ extension with each fixture served on its real host.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';

const FIXTURES = join(process.cwd(), 'packages', 'chrome', 'test', 'fixtures');
const DIST = join(process.cwd(), 'dist');

const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8');

interface PlatformCase {
  name: string;
  html: string;
  url: string;
  chatWait: string;
  /** data-source attribute the panel must set once the conversation loads */
  key: string;
  status: RegExp;
  /** computed #bar background (= var(--accent)) per theme */
  darkAccent: string;
  lightAccent: string;
  /** computed body background per the dark palette */
  darkBg: string;
}

const CASES: PlatformCase[] = [
  {
    name: 'Claude',
    html: fixture('chat.html'),
    url: 'https://claude.ai/chat/e2e-theme',
    chatWait: '[data-test-render-id]',
    key: 'chat',
    status: /messages · chat/i,
    darkAccent: 'rgb(232, 117, 74)', // #e8754a
    lightAccent: 'rgb(204, 110, 66)', // #cc6e42
    darkBg: 'rgb(26, 26, 26)', // #1a1a1a
  },
  {
    name: 'ChatGPT',
    html: fixture('chatgpt.html'),
    url: 'https://chatgpt.com/c/e2e-theme',
    chatWait: '[data-message-author-role]',
    key: 'chatgpt',
    status: /messages · chatgpt/i,
    darkAccent: 'rgb(16, 163, 127)', // #10a37f
    lightAccent: 'rgb(16, 163, 127)',
    darkBg: 'rgb(33, 33, 33)', // #212121
  },
  {
    name: 'Gemini',
    html: fixture('gemini.html'),
    url: 'https://gemini.google.com/app/e2e-theme',
    chatWait: 'user-query',
    key: 'gemini',
    status: /messages · gemini/i,
    darkAccent: 'rgb(138, 180, 248)', // #8ab4f8
    lightAccent: 'rgb(26, 115, 232)', // #1a73e8
    darkBg: 'rgb(19, 19, 20)', // #131314
  },
  {
    name: 'Copilot',
    html: fixture('copilot.html'),
    url: 'https://copilot.microsoft.com/chats/e2e-theme',
    chatWait: '[data-content="user-message"]',
    key: 'copilot',
    status: /messages · copilot/i,
    darkAccent: 'rgb(108, 182, 245)', // #6cb6f5
    lightAccent: 'rgb(15, 108, 189)', // #0f6cbd
    darkBg: 'rgb(20, 24, 31)', // #14181f
  },
];

async function launchWithExtension(): Promise<{ context: BrowserContext; extId: string }> {
  const context = await chromium.launchPersistentContext('', {
    headless: false, // extension pages require headed mode in Chromium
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

const sourceAttr = (panel: import('@playwright/test').Page): Promise<string | null> =>
  panel.evaluate(() => document.documentElement.getAttribute('data-source'));

const barBg = (panel: import('@playwright/test').Page): Promise<string> =>
  panel.evaluate(() => getComputedStyle(document.getElementById('bar') as HTMLElement).backgroundColor);

const bodyBg = (panel: import('@playwright/test').Page): Promise<string> =>
  panel.evaluate(() => getComputedStyle(document.body).backgroundColor);

for (const c of CASES) {
  test(`${c.name}: panel switches to the ${c.key} palette on load, and back to default on CANCEL`, async () => {
    test.setTimeout(60_000);
    const { context, extId } = await launchWithExtension();

    await context.route(`${new URL(c.url).origin}/**`, (route) =>
      route.fulfill({ body: c.html, contentType: 'text/html; charset=utf-8' }),
    );
    const chat = await context.newPage();
    await chat.goto(c.url);
    await chat.waitForSelector(c.chatWait);
    await chat.waitForTimeout(500); // content script injects at document_idle

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/panel.html`);
    await panel.waitForSelector('#list');

    // Note: the panel auto-loads the active supported tab on open, so the
    // pre-load state is racy — the load-time assertions below are the contract.
    await panel.click('#load');
    await expect(panel.locator('#status')).toContainText(c.status, { timeout: 15_000 });

    // The panel must now carry the platform key…
    await expect(panel.locator('button.row')).toHaveCount(4, { timeout: 10_000 });
    expect(await sourceAttr(panel)).toBe(c.key);

    // …and the dark palette must drive real computed colors.
    await panel.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    expect(await barBg(panel)).toBe(c.darkAccent);
    expect(await bodyBg(panel)).toBe(c.darkBg);

    // …and the light variant of the same platform palette.
    await panel.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    expect(await barBg(panel)).toBe(c.lightAccent);

    // CANCEL normally closes the window; stub it so we can assert the reset.
    await panel.evaluate(() => {
      window.close = () => {};
    });
    await panel.click('#cancel-btn');

    // Attribute stripped → default Claude palette is back.
    await expect.poll(() => sourceAttr(panel), { timeout: 5_000 }).toBeNull();
    await panel.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    expect(await barBg(panel)).toBe('rgb(232, 117, 74)'); // default #e8754a

    await context.close();
  });
}
