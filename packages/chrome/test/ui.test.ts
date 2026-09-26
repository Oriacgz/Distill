// Phase 3 UI pass: contract tests for markup/CSS/panel wiring that no other suite pins.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const HTML = readFileSync(join(import.meta.dirname, '../public/panel.html'), 'utf8');
const CSS = readFileSync(join(import.meta.dirname, '../public/panel.css'), 'utf8');
// Phase 4 split the panel: bindings-actions/bindings-settings carry the header + drawer wiring.
const PANEL = readFileSync(join(import.meta.dirname, '../src/panel/panel.ts'), 'utf8');
const BINDINGS_ACTIONS = readFileSync(join(import.meta.dirname, '../src/panel/bindings-actions.ts'), 'utf8');
const BINDINGS_SETTINGS = readFileSync(join(import.meta.dirname, '../src/panel/bindings-settings.ts'), 'utf8');
const FAB = readFileSync(join(import.meta.dirname, '../src/content/fab.ts'), 'utf8');

describe('3.1: error/status separation', () => {
  it('markup has a dismissible, aria-live error banner and an aria-live status line', () => {
    expect(HTML).toContain('id="error-banner"');
    expect(HTML).toMatch(/id="error-banner"[^>]*aria-live="polite"/s);
    expect(HTML).toContain('id="error-banner-dismiss"');
    expect(HTML).toMatch(/id="status"[^>]*aria-live="polite"/s);
  });

  it('panel.css styles the banner as danger-colored', () => {
    expect(CSS).toMatch(/\.error-banner\s*\{[^}]*--danger/s);
  });

  it('the action bindings route failure statuses to the banner and dismiss on new work', () => {
    expect(BINDINGS_ACTIONS).toContain('function isErrorStatus');
    expect(BINDINGS_ACTIONS).toContain('function showErrorBanner');
    expect(BINDINGS_ACTIONS).toContain('function dismissErrorBanner');
    expect(PANEL).toContain('isErrorStatus(s.status)');
    // Drift messages (⚠) and export/copy/batch failures must match the banner gate.
    const m = BINDINGS_ACTIONS.match(/return \/\^[^\n]+\/i\.test\(status\);/);
    expect(m).not.toBeNull();
    const re = m?.[0] ?? '';
    for (const sample of ['Export failed: x', 'Copy failed: x', 'Batch failed: x', 'Compaction failed: x', '⚠ drift message']) {
      // Evaluate the same regex the panel uses against representative failures.
      const body = re.slice('return '.length).replace(/\.test\(status\);$/, '');
      expect(new RegExp(body.slice(1, -2), 'i').test(sample), sample).toBe(true);
    }
    // Success statuses never match.
    const body = re.slice('return '.length).replace(/\.test\(status\);$/, '');
    const ok = new RegExp(body.slice(1, -2), 'i');
    expect(ok.test('Batch finished: 3 exported, 0 failed')).toBe(false);
    expect(ok.test('Compacted: 900 → 300 tokens (3×)')).toBe(false);
  });
});

describe('3.2: empty state', () => {
  it('list carries the hint and panel.ts toggles it off once a conversation loads', () => {
    expect(HTML).toContain('Open a conversation, then press Load');
    expect(HTML).toContain('id="list-empty"');
    expect(PANEL).toContain("getElementById('list-empty')");
    expect(CSS).toContain('.list-empty');
  });
});

describe('3.3: header actions stay directly reachable (user decision, reverted AI ▾ grouping)', () => {
  it('Compact / Save XML / Copy XML are direct header buttons again', () => {
    const header = HTML.slice(HTML.indexOf('<header>'), HTML.indexOf('</header>'));
    expect(header).toContain('id="compact"');
    expect(header).toContain('id="save-xml"');
    expect(header).toContain('id="copy-xml"');
    // No AI dropdown anywhere in the markup.
    expect(HTML).not.toContain('id="ai-menu"');
    expect(HTML).not.toContain('AI ▾');
  });

  it('bindings-actions still wires compact/save-xml/copy-xml without a menu toggle', () => {
    expect(BINDINGS_ACTIONS).toContain("getElementById('compact')");
    expect(BINDINGS_ACTIONS).toContain("getElementById('save-xml')");
    expect(BINDINGS_ACTIONS).toContain("getElementById('copy-xml')");
    expect(BINDINGS_ACTIONS).not.toContain("toggleMenu('ai-menu'");
  });

  it('panel.css no longer carries the ai-menu anchoring rules', () => {
    expect(CSS).not.toContain('.ai-menu');
  });
});

describe('3.4: FAB first-run hint', () => {
  it('fab.ts shows a one-time hint, dismissed on move and right-click, flagged in storage', () => {
    expect(FAB).toContain('aice-first-run-hint');
    expect(FAB).toContain('Hold ⠿ to move · right-click to reset');
    expect(FAB).toContain('aice_fab_hint_seen');
    // Dismissal hooks: pointerdown on the grip and the contextmenu reset.
    expect(FAB).toMatch(/pointerdown[\s\S]{0,400}dismissFirstRunHint/);
    expect(FAB).toMatch(/dismissFirstRunHint\(\);[\s\S]{0,200}updateFabPosition/);
  });
});

describe('3.6: About footer', () => {
  it('settings view has a version row wired to the manifest and a changelog link', () => {
    expect(HTML).toContain('id="about-version"');
    expect(HTML).toContain('id="about-changelog"');
    expect(BINDINGS_SETTINGS).toContain('chrome.runtime.getManifest()');
    expect(BINDINGS_SETTINGS).toContain("aboutVersion.textContent = `Distill v${manifest.version}`");
    expect(CSS).toContain('.about-footer');
  });
});
