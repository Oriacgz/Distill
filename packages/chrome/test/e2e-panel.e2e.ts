// Full end-to-end smoke test: real Chromium, real extension from dist/, real messaging,
// real blob download. Serves the saved Claude + ChatGPT fixtures on their real hosts via
// routing so the manifest's content-script matches inject with zero test-specific manifest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchWithExtension } from './launch-extension.ts';

const FIXTURES = join(process.cwd(), 'packages', 'chrome', 'test', 'fixtures');
const CLAUDE_HTML = readFileSync(join(FIXTURES, 'chat.html'), 'utf8');
const CHATGPT_HTML = readFileSync(join(FIXTURES, 'chatgpt.html'), 'utf8');
const CONFLICT_HTML = readFileSync(join(FIXTURES, 'conflict.html'), 'utf8');
const GPT_VIRT_HTML = readFileSync(join(FIXTURES, 'chatgpt-virtualized.html'), 'utf8');
const GEMINI_HTML = readFileSync(join(FIXTURES, 'gemini.html'), 'utf8');
const COPILOT_HTML = readFileSync(join(FIXTURES, 'copilot.html'), 'utf8');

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

  // Wait for the initial load before changing selection.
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

test('ChatGPT Chat / Work layout: FAB SELECT loads both messages for export', async () => {
  const { context, extId } = await launchWithExtension();
  try {
    await context.route('https://chatgpt.com/**', (route) => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><title>Chat / Work conversation</title><main>
        <section data-turn-key="prompt">
          <div data-content-search-unit-key="prompt:0:user">
            <div data-user-message-bubble="true">Explain how rainbows form.</div>
          </div>
        </section>
        <section data-turn-key="reply">
          <div data-content-search-unit-key="reply:2:assistant" data-conversation-role="assistant">
            <p>Water droplets bend and reflect light.</p>
          </div>
        </section>
        <form data-chatgpt-composer><div contenteditable="true" role="textbox"></div></form>
      </main>`,
    }));
    const gpt = await context.newPage();
    await gpt.goto('https://chatgpt.com/c/chat-work');
    await gpt.locator('#aice-select-btn').click();
    const panelUrl = `chrome-extension://${extId}/panel.html`;
    const worker = context.serviceWorkers().find((candidate) => candidate.url().startsWith(`chrome-extension://${extId}/`));
    if (worker === undefined) throw new Error('Distill service worker missing');
    await expect.poll(() => worker.evaluate(async (documentUrl) => {
      const contexts = await chrome.runtime.getContexts({ documentUrls: [documentUrl] });
      return contexts.some((entry) => entry.contextType === 'SIDE_PANEL');
    }, panelUrl)).toBe(true);

    // Playwright can exercise the same panel document as a regular extension tab.
    const panel = await context.newPage();
    await panel.goto(panelUrl);
    await gpt.bringToFront();
    await expect(panel.locator('#status')).toContainText('2 messages · chatgpt', { timeout: 20_000 });
    await expect(panel.locator('#counter')).toContainText('2/2');
    const [download] = await Promise.all([
      panel.waitForEvent('download'),
      panel.click('button[data-format="md"]'),
    ]);
    const markdown = readFileSync(await download.path() ?? '', 'utf8');
    expect(markdown).toContain('Explain how rainbows form.');
    expect(markdown).toContain('Water droplets bend and reflect light.');
  } finally {
    await context.close();
  }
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
  await gpt.bringToFront();
  // Keep the chat in the foreground as it would be with the native side panel.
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

test('Batch IRS can cancel while waiting for a conflict choice', async () => {
  const { context, extId } = await launchWithExtension();
  try {
    await context.route('https://claude.ai/**', (route) =>
      route.fulfill({ body: CONFLICT_HTML, contentType: 'text/html; charset=utf-8' }),
    );
    const claude = await context.newPage();
    await claude.goto('https://claude.ai/chat/batch-conflict');
    await expect(claude.locator('#aice-select-btn')).toBeVisible();
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/panel.html`);
    await expect(panel.locator('#status')).toContainText('messages');
    await panel.locator('#format-menu-btn').click();
    await panel.locator('[data-menu-format="irs-xml"]').click();
    await panel.locator('#batch-btn').click();
    await expect(panel.locator('#conflict-cancel')).toHaveText('Skip chat', { timeout: 20_000 });
    await panel.locator('#conflict-cancel-batch').click();
    await expect(panel.locator('#status')).toContainText('0 exported, 0 failed (cancelled)');
    await expect(panel.locator('#conflict-dialog')).toBeHidden();
  } finally {
    await context.close();
  }
});

test('History upgrades legacy records and saves new selected exports separately', async () => {
  const { context, extId } = await launchWithExtension();
  try {
    const worker = context.serviceWorkers()[0];
    if (worker === undefined) throw new Error('Extension worker missing');
    await worker.evaluate(() => new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('aice-history', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('conversations', { keyPath: 'key' });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('conversations', 'readwrite');
        tx.objectStore('conversations').add({
          key: 'chat:legacy',
          exportedAt: '2025-01-01T00:00:00.000Z',
          conversation: { id: 'legacy', source: 'chat', title: 'Legacy transcript', messages: [] },
          formats: ['md'],
        });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    }));
    await context.route('https://claude.ai/**', (route) =>
      route.fulfill({ body: CLAUDE_HTML, contentType: 'text/html; charset=utf-8' }),
    );
    const chat = await context.newPage();
    await chat.goto('https://claude.ai/chat/history-snapshots');
    await expect(chat.locator('#aice-select-btn')).toBeVisible();
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/panel.html`);
    await expect(panel.locator('#counter')).toHaveText('4/4');
    await Promise.all([panel.waitForEvent('download'), panel.click('button[data-format="md"]')]);
    await panel.click('#user-btn');
    await expect(panel.locator('#counter')).toHaveText('2/4');
    await Promise.all([panel.waitForEvent('download'), panel.click('button[data-format="md"]')]);
    await panel.click('#history-btn');
    await expect(panel.locator('#history-list .history-row')).toHaveCount(3);
    await expect(panel.locator('#history-list')).toContainText('Legacy transcript');
    await expect(panel.locator('#history-list')).toContainText('4 msgs');
    await expect(panel.locator('#history-list')).toContainText('2 msgs');
  } finally {
    await context.close();
  }
});

test('Switching chats clears cached compaction even with the same selection indexes', async () => {
  const { context, extId } = await launchWithExtension();
  try {
    await context.route('https://claude.ai/**', (route) => {
      const body = route.request().url().endsWith('/second')
        ? CONFLICT_HTML.replaceAll('mysql', 'sqlite')
        : CONFLICT_HTML;
      return route.fulfill({ body, contentType: 'text/html; charset=utf-8' });
    });
    const first = await context.newPage();
    const second = await context.newPage();
    await second.goto('https://claude.ai/chat/second');
    await expect(second.locator('#aice-select-btn')).toBeVisible();
    await first.goto('https://claude.ai/chat/first');
    await expect(first.locator('#aice-select-btn')).toBeVisible();
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/panel.html`);
    await first.bringToFront();
    await expect(panel.locator('#counter')).toHaveText('4/4');
    await panel.click('#compact');
    await expect(panel.locator('#conflict-list')).toContainText('mysql');
    await panel.click('#conflict-ok');
    await expect(panel.locator('#save-xml')).toBeVisible();
    await second.bringToFront();
    await expect(panel.locator('#save-xml')).toBeHidden();
    await expect(panel.locator('#counter')).toHaveText('4/4');
    await panel.click('#compact');
    await expect(panel.locator('#conflict-list')).toContainText('sqlite');
    await panel.click('#conflict-ok');
    await expect(panel.locator('#save-xml')).toBeVisible();
    const [download] = await Promise.all([panel.waitForEvent('download'), panel.click('#save-xml')]);
    expect(readFileSync(await download.path() ?? '', 'utf8')).toContain('database = sqlite');
  } finally {
    await context.close();
  }
});

test('Search selects matching messages and preview redacts the export and print view', async () => {
  const { context, extId } = await launchWithExtension();
  try {
    await context.route('https://chatgpt.com/**', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<title>Preview fixture</title><main>' +
        '<div data-message-author-role="user">First question</div>' +
        '<div data-message-author-role="assistant"><p>Secret reference ALPHA-123</p></div>' +
        '<div data-message-author-role="user">Last question</div></main>',
    }));
    const chat = await context.newPage();
    await chat.goto('https://chatgpt.com/c/preview');
    await expect(chat.locator('#aice-select-btn')).toBeVisible();
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/panel.html`);
    await expect(panel.locator('#counter')).toHaveText('3/3');
    await panel.locator('#chat-search').fill('alpha-123');
    await expect(panel.locator('#chat-search-count')).toHaveText('1 match');
    await panel.locator('#chat-search-next').click();
    await expect(panel.locator('button.row[data-index="1"]')).toBeFocused();
    await panel.locator('#chat-search-context').selectOption('1');
    await panel.locator('#chat-search-select').click();
    await expect(panel.locator('#counter')).toHaveText('3/3');
    await panel.locator('#chat-search-context').selectOption('0');
    await panel.locator('#chat-search-select').click();
    await expect(panel.locator('#counter')).toHaveText('1/3');

    await panel.locator('#preview-btn').click();
    await expect(panel.locator('#preview-transcript')).toContainText('ALPHA-123');
    await panel.locator('#preview-redaction').fill('ALPHA-123');
    await panel.locator('#preview-redact').click();
    await expect(panel.locator('#preview-transcript')).toContainText('[REDACTED]');
    const [download] = await Promise.all([
      panel.waitForEvent('download'),
      panel.locator('#preview-export').click(),
    ]);
    const markdown = readFileSync(await download.path() ?? '', 'utf8');
    expect(markdown).toContain('[REDACTED]');
    expect(markdown).not.toMatch(/ALPHA-123|First question|Last question/);

    await panel.locator('#preview-btn').click();
    const [printView] = await Promise.all([
      context.waitForEvent('page'),
      panel.locator('#preview-print').click(),
    ]);
    await expect(printView.locator('.print-help')).toContainText('Save as PDF');
    await expect(printView.locator('body')).toContainText('[REDACTED]');
    await expect(printView.locator('body')).not.toContainText('ALPHA-123');
  } finally {
    await context.close();
  }
});

test('Compaction review links a decision to its source and keeps a pin under budget pressure', async () => {
  const { context, extId } = await launchWithExtension();
  try {
    const worker = context.serviceWorkers().find((candidate) => candidate.url().startsWith(`chrome-extension://${extId}/`));
    if (worker === undefined) throw new Error('Distill service worker missing');
    await worker.evaluate(async () => chrome.storage.local.set({ settings: { tokenBudget: 100 } }));
    const decision = "We decided to keep the original queue and include the complete diagnostic context with each work item.";
    await context.route('https://chatgpt.com/**', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<main><div data-message-author-role="user">' + decision +
        '</div><div data-message-author-role="assistant"><p>Understood.</p></div></main>',
    }));
    const chat = await context.newPage();
    await chat.goto('https://chatgpt.com/c/review');
    await expect(chat.locator('#aice-select-btn')).toBeVisible();
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/panel.html`);
    await expect(panel.locator('#counter')).toHaveText('2/2');
    await panel.locator('#compact-review').click();
    const item = panel.locator('.compaction-review-item').filter({ hasText: decision });
    await expect(item).toContainText('decision · removed');
    await item.locator('summary').click();
    await expect(item.locator('details pre')).toHaveText(decision);
    await item.getByLabel('Pin item').check();
    await panel.getByRole('button', { name: 'Compact with pins' }).click();
    await expect(panel.locator('#save-xml')).toBeVisible();
    const [download] = await Promise.all([panel.waitForEvent('download'), panel.locator('#save-xml').click()]);
    expect(readFileSync(await download.path() ?? '', 'utf8')).toContain(decision);
    await expect(panel.locator('#status')).toContainText('protected content exceeds');
  } finally {
    await context.close();
  }
});

test('History backup restores new snapshots and skips duplicate IDs', async () => {
  const { context, extId } = await launchWithExtension();
  try {
    await context.route('https://claude.ai/**', (route) =>
      route.fulfill({ body: CLAUDE_HTML, contentType: 'text/html; charset=utf-8' }),
    );
    const chat = await context.newPage();
    await chat.goto('https://claude.ai/chat/backup');
    await expect(chat.locator('#aice-select-btn')).toBeVisible();
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/panel.html`);
    await expect(panel.locator('#counter')).toHaveText('4/4');
    await Promise.all([panel.waitForEvent('download'), panel.locator('#export-btn').click()]);
    await panel.locator('#history-btn').click();
    await expect(panel.locator('.history-row')).toHaveCount(1);
    const [download] = await Promise.all([
      panel.waitForEvent('download'), panel.getByRole('button', { name: 'Back up history' }).click(),
    ]);
    const backup = JSON.parse(readFileSync(await download.path() ?? '', 'utf8'));
    expect(backup.format).toBe('distill-history');
    expect(backup.version).toBe(1);
    backup.entries.push({ ...backup.entries[0], key: 'copy', conversation: { ...backup.entries[0].conversation, title: 'Restored snapshot' } });
    await panel.locator('#history-restore-file').setInputFiles({
      name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
    });
    await expect(panel.locator('#history-body [role="status"]')).toContainText('1 restored · 1 duplicates');
    await expect(panel.locator('.history-row')).toHaveCount(2);
    await expect(panel.locator('.history-row').filter({ hasText: 'Restored snapshot' })).toHaveCount(1);
  } finally {
    await context.close();
  }
});
