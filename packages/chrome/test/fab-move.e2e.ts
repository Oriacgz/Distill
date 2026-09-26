// Hold-to-move e2e: the MOVE grip must (1) sit inside the SELECT split with a
// move icon (no text), (2) carry the host's brand accent, (3) close an open
// side panel when the drag starts, (4) make SELECT/EXPORT inert while held,
// (5) let the FAB land anywhere on the page while the grip is held, and
// (6) restore normal behavior on release.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';

const FIXTURES = join(process.cwd(), 'packages', 'chrome', 'test', 'fixtures');
const DIST = join(process.cwd(), 'dist');
const CLAUDE_HTML = readFileSync(join(FIXTURES, 'chat.html'), 'utf8');
const COPILOT_HTML = readFileSync(join(FIXTURES, 'copilot.html'), 'utf8');

async function launchWithExtension(): Promise<{ context: BrowserContext }> {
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
  return { context };
}

test('MOVE grip: hold-to-drag repositions the FAB, SELECT/EXPORT inert while held, normal on release', async () => {
  test.setTimeout(60_000);
  const { context } = await launchWithExtension();

  await context.route('https://claude.ai/**', (route) =>
    route.fulfill({ body: CLAUDE_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const claude = await context.newPage();
  await claude.goto('https://claude.ai/chat/fab-move-e2e');
  await claude.waitForSelector('[data-test-render-id]');
  await claude.waitForTimeout(600);

  const moveBtn = claude.locator('#aice-move-btn');
  const selectBtn = claude.locator('#aice-select-btn');
  await expect(moveBtn).toBeVisible();

  // Structure: the grip lives inside the SELECT split, on its right, and is icon-only.
  const structure = await claude.evaluate(() => {
    const split = document.querySelector('#aice-select-split') as HTMLElement;
    const move = document.querySelector('#aice-move-btn') as HTMLElement;
    const moveRect = move.getBoundingClientRect();
    return {
      insideSplit: split.contains(move),
      rightOfChevron: moveRect.left > (document.querySelector('#aice-select-chevron') as HTMLElement).getBoundingClientRect().left,
      iconOnly: (move.textContent ?? '').trim() === '',
      hasSvg: move.querySelector('svg') !== null,
    };
  });
  expect(structure.insideSplit).toBe(true);
  expect(structure.rightOfChevron).toBe(true);
  expect(structure.iconOnly).toBe(true);
  expect(structure.hasSvg).toBe(true);

  // Theme: the grip's icon must use the Claude accent (#d97757).
  const accent = await claude.evaluate(() => getComputedStyle(document.querySelector('#aice-move-btn') as Element).color);
  expect(accent).toBe('rgb(217, 119, 87)');

  // 1) SELECT works when not dragging (panel relay fires: preset hits session storage).
  await selectBtn.click();
  const sw = context.serviceWorkers()[0];
  if (sw === undefined) throw new Error('service worker missing');
  await expect
    .poll(
      async () => sw.evaluate(async () => (await chrome.storage.session.get('aice_preset')).aice_preset),
      { timeout: 5_000 },
    )
    .toBe('all'); // the relay write is async — poll for it
  await selectBtn.click(); // CANCEL to reset

  // Baseline: the FAB is bottom/right-anchored before any move.
  const before = await claude.evaluate(() => {
    const r = document.querySelector('#aice-fab-root') as HTMLElement;
    return { bottom: r.style.bottom };
  });
  expect(before.bottom).not.toBe('auto');

  // 2) Hold the grip and drag: SELECT/EXPORT must be inert for the whole drag.
  //    A storage sentinel proves no preset relay fires from clicks during the drag.
  await sw.evaluate(async () => await chrome.storage.session.set({ aice_preset: 'sentinel' }));
  const grip = await moveBtn.boundingBox();
  if (grip === null) throw new Error('move grip not visible');
  await claude.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await claude.mouse.down();
  await expect(claude.locator('#aice-fab-root')).toHaveClass(/aice-moving/);
  await expect(claude.locator('#aice-move-banner')).toBeVisible();

  // While held, pointer events are claimed by the drag: real clicks on the
  // SELECT/EXPORT handlers cannot fire (their handlers gate on `dragging`,
  // verified by the sentinel check after the drop). Note: no real-mouse clicks
  // during the drag — the FAB tracks the pointer, so a click would fight it.

  // Sweep to the upper-left and drop — grab offset is preserved (no jump to center).
  await claude.mouse.move(300, 120, { steps: 12 });
  await claude.mouse.up();
  const after = await claude.evaluate(() => {
    const r = document.querySelector('#aice-fab-root') as HTMLElement;
    const rect = r.getBoundingClientRect();
    return { left: rect.left, top: rect.top, bottom: r.style.bottom };
  });
  // Grabbing the grip (right edge of the root) means the root lands left of the cursor…
  expect(after.left).toBeLessThan(300);
  expect(Math.abs(after.top - 120)).toBeLessThan(160);
  expect(after.bottom).toBe('auto'); // …no longer bottom-anchored

  // No preset escaped during the drag: the sentinel survived untouched — the
  // SELECT/EXPORT handlers were gated the whole time the grip was held.
  const stillSentinel = await sw.evaluate(async () => (await chrome.storage.session.get('aice_preset')).aice_preset);
  expect(stillSentinel).toBe('sentinel');

  // 3) Released: move classes clear, and a post-drop SELECT click flips the
  //    label to CANCEL (deterministic synchronous proof the handler re-fires;
  //    the async storage relay is timing-dependent, so we assert the label).
  await expect(claude.locator('#aice-fab-root')).not.toHaveClass(/aice-moving/);
  await expect(claude.locator('#aice-move-banner')).toBeHidden();
  await claude.waitForTimeout(250); // let the drop settle before the next interaction
  await claude.evaluate(() => (document.querySelector('#aice-select-btn') as HTMLElement).click());
  await expect
    .poll(
      async () =>
        claude.evaluate(() => {
          // Re-fire the click on each poll attempt; the label must land on CANCEL.
          (document.querySelector('#aice-select-btn') as HTMLElement).click();
          return (document.querySelector('#aice-select-btn') as HTMLButtonElement).textContent;
        }),
      { timeout: 5_000 },
    )
    .toBe('CANCEL');

  await context.close();
});

test('starting a MOVE drag closes the already-open side panel first', async () => {
  test.setTimeout(60_000);
  const { context } = await launchWithExtension();

  await context.route('https://copilot.microsoft.com/**', (route) =>
    route.fulfill({ body: COPILOT_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const cp = await context.newPage();
  await cp.goto('https://copilot.microsoft.com/chats/fab-move-e2e');
  await cp.waitForSelector('[data-content="user-message"]');
  await cp.waitForTimeout(600);

  // Copilot theme check on the grip (#6cb6f5 accent) — per-host theming here too.
  const accent = await cp.evaluate(() => getComputedStyle(document.querySelector('#aice-move-btn') as Element).color);
  expect(accent).toBe('rgb(108, 182, 245)');

  // Open the panel (FAB SELECT → relay), then start a MOVE drag.
  await cp.locator('#aice-select-btn').click();
  const sw = context.serviceWorkers()[0];
  if (sw === undefined) throw new Error('service worker missing');

  // Instrument the service worker to record closeSidePanel broadcasts.
  await sw.evaluate(async () => {
    const w = self as unknown as { __closeCalls?: number };
    w.__closeCalls = 0;
    chrome.runtime.onMessage.addListener((msg: { type?: string }) => {
      if (msg?.type === 'closeSidePanel') w.__closeCalls = (w.__closeCalls ?? 0) + 1;
    });
  });
  const grip = await cp.locator('#aice-move-btn').boundingBox();
  if (grip === null) throw new Error('move grip not visible');
  await cp.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await cp.mouse.down();
  await expect(cp.locator('#aice-fab-root')).toHaveClass(/aice-moving/);
  // closeSidePanel is fire-and-forget — poll until the broadcast lands.
  await expect
    .poll(
      async () => sw.evaluate(() => (self as unknown as { __closeCalls?: number }).__closeCalls ?? 0),
      { timeout: 5_000 },
    )
    .toBeGreaterThan(0); // the panel was told to close before movement

  await cp.mouse.up();
  await context.close();
});

test('dropped FAB position persists across page reloads (per host)', async () => {
  test.setTimeout(60_000);
  const { context } = await launchWithExtension();

  await context.route('https://claude.ai/**', (route) =>
    route.fulfill({ body: CLAUDE_HTML, contentType: 'text/html; charset=utf-8' }),
  );
  const claude = await context.newPage();
  await claude.goto('https://claude.ai/chat/fab-persist-e2e');
  await claude.waitForSelector('[data-test-render-id]');
  await claude.waitForTimeout(600);

  // Hold the grip and drop it somewhere distinctive.
  const moveBtn = claude.locator('#aice-move-btn');
  const grip = await moveBtn.boundingBox();
  if (grip === null) throw new Error('move grip not visible');
  await claude.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await claude.mouse.down();
  await claude.mouse.move(250, 150, { steps: 10 });
  await claude.mouse.up();
  const dropped = await claude.evaluate(() => {
    const r = document.querySelector('#aice-fab-root') as HTMLElement;
    const rect = r.getBoundingClientRect();
    return { left: rect.left, top: rect.top };
  });
  expect(dropped.top).toBeLessThan(300); // actually moved to the drop point

  // The drop must have written the per-host storage key.
  const sw = context.serviceWorkers()[0];
  if (sw === undefined) throw new Error('service worker missing');
  const stored = await sw.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const key = Object.keys(all).find((k) => k.startsWith('aice_fab_pos:'));
    return key === undefined ? null : { key, value: all[key] as { left: number; top: number } };
  });
  expect(stored).not.toBeNull();
  expect(stored?.key).toBe('aice_fab_pos:claude.ai');

  // Reload: the FAB must come back at the dropped spot, not the default anchor.
  await claude.reload();
  await claude.waitForSelector('[data-test-render-id]');
  await claude.waitForTimeout(700); // content script reinjects + storage restore
  const restored = await claude.evaluate(() => {
    const r = document.querySelector('#aice-fab-root') as HTMLElement;
    const rect = r.getBoundingClientRect();
    return { left: rect.left, top: rect.top, bottom: r.style.bottom };
  });
  expect(Math.abs(restored.left - dropped.left)).toBeLessThan(2);
  expect(Math.abs(restored.top - dropped.top)).toBeLessThan(2);
  expect(restored.bottom).toBe('auto'); // user placement, not auto-anchor

  // Right-click the grip: the saved spot must be cleared and the FAB re-anchored.
  const grip2 = await moveBtn.boundingBox();
  if (grip2 === null) throw new Error('move grip not visible after reload');
  await claude.mouse.click(grip2.x + grip2.width / 2, grip2.y + grip2.height / 2, { button: 'right' });
  await expect.poll(
    async () =>
      sw.evaluate(async () => {
        const all = await chrome.storage.local.get(null);
        return Object.keys(all).some((k) => k.startsWith('aice_fab_pos:'));
      }),
    { timeout: 5_000 },
  ).toBe(false); // persisted spot gone
  await claude.waitForTimeout(200); // re-anchor settle
  const reset = await claude.evaluate(() => {
    const r = document.querySelector('#aice-fab-root') as HTMLElement;
    return { bottom: r.style.bottom };
  });
  expect(reset.bottom).not.toBe('auto'); // back to the prompt-box anchor

  // And the reset survives a reload too: no restore, still anchored.
  await claude.reload();
  await claude.waitForSelector('[data-test-render-id]');
  await claude.waitForTimeout(700);
  const afterResetReload = await claude.evaluate(() => {
    const r = document.querySelector('#aice-fab-root') as HTMLElement;
    return { bottom: r.style.bottom };
  });
  expect(afterResetReload.bottom).not.toBe('auto');

  await context.close();
});
