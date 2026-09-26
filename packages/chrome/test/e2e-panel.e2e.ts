// Full end-to-end smoke test: real Chromium, real extension from dist/, real messaging,
// real blob download. Serves the saved Claude + ChatGPT fixtures on their real hosts via
// routing so the manifest's content-script matches inject with zero test-specific manifest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';

const FIXTURES = join(process.cwd(), 'packages', 'chrome', 'test', 'fixtures');
const CLAUDE_HTML = readFileSync(join(FIXTURES, 'chat.html'), 'utf8');
const CHATGPT_HTML = readFileSync(join(FIXTURES, 'chatgpt.html'), 'utf8');
const CONFLICT_HTML = readFileSync(join(FIXTURES, 'conflict.html'), 'utf8');
const GPT_VIRT_HTML = readFileSync(join(FIXTURES, 'chatgpt-virtualized.html'), 'utf8');
const GEMINI_HTML = readFileSync(join(FIXTURES, 'gemini.html'), 'utf8');
const COPILOT_HTML = readFileSync(join(FIXTURES, 'copilot.html'), 'utf8');
const DIST = join(process.cwd(), 'dist');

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
  // The extension ID comes from its MV3 service worker URL.
  let [sw] = context.serviceWorkers();
  if (sw === undefined) sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  const extId = new URL(sw.url()).host;
  return { context, extId };
}

test('Load → select → export Markdown end to end', async () => {
  test.setTimeout(60_000);
  const { context, extId } = await launchWithExtension();

  // Serve the saved fixtures on the URLs the content scripts match.
  await context.route('https://claude.ai/**', (route) =>
    route.fulfill({ body: CLAUDE_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  await context.route('https://chatgpt.com/**', (route) =>
    route.fulfill({ body: CHATGPT_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const claude = await context.newPage();
  await claude.goto('https://claude.ai/chat/e2e');
  await claude.waitForSelector('[data-test-render-id]');
  // Give the content script a beat to inject at document_idle.
  await claude.waitForTimeout(500);

  // Open the side panel page as a regular extension tab (same document the panel builds).
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('#list');

  // Load → expect the 4 fixture messages and a status line.
  await panel.click('#load');
  await expect(panel.locator('#status')).toContainText(/messages/i, { timeout: 15_000 });
  await expect(panel.locator('button.row')).toHaveCount(4, { timeout: 10_000 });

  // Select: start from none, then ctrl+click rows 2 and 3 (indices 1..2).
  const rows = panel.locator('button.row');
  await panel.click('#none');
  await expect(panel.locator('#counter')).toContainText('0/4');
  await rows.nth(1).click({ modifiers: ['Control'] });
  await rows.nth(2).click({ modifiers: ['Control'] });
  await expect(panel.locator('#counter')).toContainText('2/4');

  // Export Markdown and capture the download.
  const [download] = await Promise.all([panel.waitForEvent('download'), panel.click('button[data-format="md"]')]);
  const path = await download.path();
  expect(download.suggestedFilename()).toMatch(/\.md$/);
  const md = readFileSync(path ?? '', 'utf8');
  expect(md).toContain('# Fixture conversation');
  expect(md).toContain('## User');
  expect(md).toContain('the bug is in the retry loop'); // selected assistant row
  expect(md).toContain('Now compare the two options'); // selected user row
  expect(md).not.toContain('Example docs'); // unselected row's search source must be absent
  expect(md).not.toContain('review this snippet'); // unselected first user row absent

  await context.close();
});

test('ChatGPT: Load → select all → export Markdown end to end', async () => {
  test.setTimeout(60_000);
  const { context, extId } = await launchWithExtension();

  await context.route('https://chatgpt.com/**', (route) =>
    route.fulfill({ body: CHATGPT_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const gpt = await context.newPage();
  await gpt.goto('https://chatgpt.com/c/e2e');
  await gpt.waitForSelector('[data-message-author-role]');
  await gpt.waitForTimeout(500); // content script injects at document_idle

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('#list');

  await panel.click('#load');
  await expect(panel.locator('#status')).toContainText(/messages · chatgpt/i, { timeout: 15_000 });
  await expect(panel.locator('button.row')).toHaveCount(4, { timeout: 10_000 });

  // All rows are selected by default — export immediately.
  await expect(panel.locator('#counter')).toContainText('4/4');
  const [download] = await Promise.all([panel.waitForEvent('download'), panel.click('button[data-format="md"]')]);
  const path = await download.path();
  const md = readFileSync(path ?? '', 'utf8');
  expect(md).toContain('# ChatGPT fixture conversation');
  expect(md).toContain('def add(a, b):');
  expect(md).toContain('Now write the same in typescript');
  expect(md).toContain('export function add');

  await context.close();
});

test('ChatGPT virtualized: lazy-load + scroll-to-top keeps the start of the conversation', async () => {
  test.setTimeout(60_000);
  const { context, extId } = await launchWithExtension();

  await context.route('https://chatgpt.com/**', (route) =>
    route.fulfill({ body: GPT_VIRT_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const gpt = await context.newPage();
  await gpt.goto('https://chatgpt.com/c/virtualized');
  await gpt.waitForSelector('[data-message-author-role]');
  await gpt.waitForTimeout(500);

  // Force a virtualization sweep at the bottom: turns out of range are unmounted.
  const before = await gpt.evaluate(() => {
    const s = document.getElementById('scroller');
    if (s === null) return 0;
    s.scrollTop = s.scrollHeight; // jump to the bottom — the top turns unmount
    s.dispatchEvent(new Event('scroll'));
    return document.querySelectorAll('[data-message-author-role]').length;
  });
  expect(before).toBeLessThan(6); // virtualization actually unmounted some turns

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('#list');
  await panel.click('#load');
  // The lazy-load + harvest pass is timing-sensitive under CI load — allow headroom.
  await expect(panel.locator('#status')).toContainText(/messages · chatgpt/i, { timeout: 30_000 });

  // The bug this pins: without scroll-to-top after lazy-load, the unmounted
  // start of the conversation is missing from the parse.
  await expect(panel.locator('button.row')).toHaveCount(6, { timeout: 10_000 });
  await expect(panel.locator('#counter')).toContainText('6/6');
  const [download] = await Promise.all([panel.waitForEvent('download'), panel.click('button[data-format="md"]')]);
  const md = readFileSync((await download.path()) ?? '', 'utf8');
  // Every message must carry real content: the fixture re-mounts turns as empty
  // shells that hydrate ~60ms later, so a harvest that kept the first (empty)
  // capture would produce blank rows here.
  expect(md).toContain('First user question about the setup.');
  expect(md).toContain('First assistant answer with detail.');
  expect(md).toContain('Second user question.');
  expect(md).toContain('Second assistant answer.');
  expect(md).toContain('Third user question.');
  expect(md).toContain('Third assistant answer.');

  await context.close();
});

test('Gemini: Load → select all → export Markdown end to end', async () => {
  test.setTimeout(60_000);
  const { context, extId } = await launchWithExtension();

  await context.route('https://gemini.google.com/**', (route) =>
    route.fulfill({ body: GEMINI_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const g = await context.newPage();
  await g.goto('https://gemini.google.com/app/e2e');
  await g.waitForSelector('user-query');
  await g.waitForTimeout(500);

  // FAB is injected with the Gemini theme accent.
  await expect(g.locator('#aice-select-btn')).toBeVisible();
  const accent = await g.evaluate(() => {
    const el = document.querySelector('#aice-select-btn');
    return el === null ? '' : getComputedStyle(el).color;
  });
  expect(accent).toContain('138, 180, 248'); // #8ab4f8 in rgb form

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('#list');
  await panel.click('#load');
  await expect(panel.locator('#status')).toContainText(/messages · gemini/i, { timeout: 15_000 });
  await expect(panel.locator('button.row')).toHaveCount(4, { timeout: 10_000 });
  await expect(panel.locator('#counter')).toContainText('4/4');

  const [download] = await Promise.all([panel.waitForEvent('download'), panel.click('button[data-format="md"]')]);
  const md = readFileSync((await download.path()) ?? '', 'utf8');
  expect(md).toContain('# Gemini fixture conversation');
  expect(md).toContain('reverses a string');
  expect(md).toContain('s[::-1]');
  expect(md).toContain('[!thinking]');

  await context.close();
});

test('Copilot: Load → select all → export Markdown end to end', async () => {
  test.setTimeout(60_000);
  const { context, extId } = await launchWithExtension();

  await context.route('https://copilot.microsoft.com/**', (route) =>
    route.fulfill({ body: COPILOT_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const cp = await context.newPage();
  await cp.goto('https://copilot.microsoft.com/chats/e2e');
  await cp.waitForSelector('[data-content="user-message"]');
  await cp.waitForTimeout(500);

  // FAB carries the Copilot accent.
  await expect(cp.locator('#aice-select-btn')).toBeVisible();
  const accent = await cp.evaluate(() => {
    const el = document.querySelector('#aice-select-btn');
    return el === null ? '' : getComputedStyle(el).color;
  });
  expect(accent).toContain('108, 182, 245'); // #6cb6f5 in rgb form

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('#list');
  await panel.click('#load');
  await expect(panel.locator('#status')).toContainText(/messages · copilot/i, { timeout: 15_000 });
  await expect(panel.locator('button.row')).toHaveCount(4, { timeout: 10_000 });
  await expect(panel.locator('#counter')).toContainText('4/4');

  const [download] = await Promise.all([panel.waitForEvent('download'), panel.click('button[data-format="md"]')]);
  const md = readFileSync((await download.path()) ?? '', 'utf8');
  expect(md).toContain('# Copilot fixture conversation');
  expect(md).toContain('checks if a number is prime');
  expect(md).toContain('def is_prime');
  expect(md).toContain('function isPrime');

  await context.close();
});

test('IRS: compact → conflict dialog → resolve → XML download → trim diff', async () => {
  test.setTimeout(90_000);
  const { context, extId } = await launchWithExtension();

  await context.route('https://claude.ai/**', (route) =>
    route.fulfill({ body: CONFLICT_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const claude = await context.newPage();
  await claude.goto('https://claude.ai/chat/irs-e2e');
  await claude.waitForSelector('[data-test-render-id]');
  await claude.waitForTimeout(500);

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('#list');

  await panel.click('#load');
  await expect(panel.locator('#status')).toContainText(/messages/i, { timeout: 15_000 });
  await expect(panel.locator('button.row')).toHaveCount(4, { timeout: 10_000 });

  // Compact → the conflicting `database:` config must surface the dialog.
  await panel.click('#compact');
  await expect(panel.locator('#conflict-dialog:not(.hidden)')).toBeVisible({ timeout: 20_000 });
  await expect(panel.locator('#conflict-list')).toContainText('database');
  // 3.5: options are role-labelled (Latest/Earlier) with turn numbers.
  await expect(panel.locator('#conflict-list')).toContainText(/Latest \(turn \d+\)/);
  await expect(panel.locator('#conflict-list')).toContainText(/Earlier \(turn \d+\)/);
  await expect(panel.locator('#conflict-list')).toContainText('postgres');
  await expect(panel.locator('#conflict-list')).toContainText('mysql');

  // Resolve: the default radio is "latest" (mysql). One confirm click → recompile.
  // Compaction itself downloads nothing — Copy XML / Save XML appear instead.
  const checked = panel.locator('#conflict-list input[type="radio"]:checked');
  await expect(checked).toHaveCount(1);
  await expect(checked).toBeChecked();
  await panel.click('#conflict-ok');
  await expect(panel.locator('#save-xml')).toBeVisible({ timeout: 20_000 });
  await expect(panel.locator('#copy-xml')).toBeVisible();

  // Save XML downloads the cached, resolved compaction.
  const [download] = await Promise.all([panel.waitForEvent('download'), panel.click('#save-xml')]);
  expect(download.suggestedFilename()).toMatch(/\.xml$/);
  const xmlPath = await download.path();
  const xml = readFileSync(xmlPath ?? '', 'utf8');
  expect(xml).toContain('<SYSTEM_MEMORY_FILE version="1">');
  expect(xml).toContain('database = mysql'); // resolved choice patched in
  expect(xml).not.toContain('database = postgres');
  expect(xml).toContain('rate limiting'); // constraint preserved

  // Trim diff: hidden when nothing was pruned (small fixture fits the budget);
  // visible with a "Trimmed (N)" toggle when the fitter had to cut content.
  // (Rendering + gating of this section is covered by dom tests in trim.test.ts.)
  const trimVisible = await panel.locator('#trim-diff:not(.hidden)').isVisible();
  if (trimVisible) {
    const trimLabel = await panel.locator('#trim-diff button').first().textContent();
    expect(trimLabel ?? '').toMatch(/Trimmed \(\d+\)/);
    await panel.locator('#trim-diff button').first().click();
    await expect(panel.locator('#trim-diff .trim-line').first()).toBeVisible();
  }
  await expect(panel.locator('#status')).toContainText(/Compacted:/);

  // Copy XML shortcut appeared and cached XML resolves through the IRS formats.
  await expect(panel.locator('#copy-xml')).toBeVisible();
  await panel.locator('#format-menu-btn').click();
  await panel.locator('[data-menu-format="irs-xml"]').click();
  await expect(panel.locator('#format-label-btn')).toContainText('IRS XML');
  const [irsDownload] = await Promise.all([panel.waitForEvent('download'), panel.click('#export-btn')]);
  expect(irsDownload.suggestedFilename()).toMatch(/\.xml$/);
  // Served from lastIrsXml cache — must contain the same resolved choice.
  const irsXml = readFileSync((await irsDownload.path()) ?? '', 'utf8');
  expect(irsXml).toContain('database = mysql');

  await context.close();
});
