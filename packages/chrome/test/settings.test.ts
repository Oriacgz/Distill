import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { resolveTheme } from '../src/panel/store.ts';
import { defaultSettings, mergeSettings, panelSourceTheme } from '../src/panel/store.ts';

describe('1.4: PDF service section is reachable in the settings markup', () => {
  const html = readFileSync(join(import.meta.dirname, '../public/panel.html'), 'utf8');
  const css = readFileSync(join(import.meta.dirname, '../public/panel.css'), 'utf8');

  it('exposes endpoint + JWK inputs (not hidden) with a placeholder warning', () => {
    expect(html).toContain('id="opt-pdf-endpoint"');
    expect(html).not.toContain('id="opt-pdf-endpoint" type="hidden"');
    expect(html).toContain('id="opt-pdf-jwk"');
    expect(html).toContain('PDF service (optional)');
    expect(html).toContain('placeholder');
  });

  it('panel.css styles the section (contract)', () => {
    expect(css).toContain('.settings-warning');
    expect(css).toContain('.pdf-jwk-input');
  });

  it('the settings bindings still bind both fields (Phase 4: now in bindings-settings.ts)', () => {
    const panel = readFileSync(join(import.meta.dirname, '../src/panel/bindings-settings.ts'), 'utf8');
    expect(panel).toContain("set('opt-pdf-endpoint'");
    expect(panel).toContain("set('opt-pdf-jwk'");
  });
});

describe('resolveTheme (1.3: Theme=System must reach exports)', () => {
  it('passes explicit light/dark through unchanged', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('resolves system against the OS preference, both directions', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});

describe('Phase 3.2 settings persistence (pure mergeSettings)', () => {
  it('returns defaults for empty or invalid storage', () => {
    expect(mergeSettings(undefined)).toEqual(defaultSettings);
    expect(mergeSettings('junk')).toEqual(defaultSettings);
    expect(mergeSettings(null)).toEqual(defaultSettings);
  });

  it('hydrates known keys with correct types and drops unknown fields', () => {
    const merged = mergeSettings({
      includeThinking: false,
      windowW: 20_000,
      theme: 'dark',
      hackerField: 'nope',
      marginsMm: 'not-a-number',
      toc: 1,
    });
    expect(merged.includeThinking).toBe(false);
    expect(merged.windowW).toBe(20_000);
    expect(merged.theme).toBe('dark');
    expect(merged.marginsMm).toBe(defaultSettings.marginsMm);
    expect(merged.toc).toBe(true);
    expect('hackerField' in merged).toBe(false);
  });

  it('clamps structurally invalid numbers back to defaults', () => {
    const merged = mergeSettings({ strideS: 0, windowW: 500, tokenBudget: 10, marginsMm: 500 });
    expect(merged.strideS).toBe(defaultSettings.strideS);
    expect(merged.windowW).toBe(defaultSettings.windowW);
    expect(merged.tokenBudget).toBe(defaultSettings.tokenBudget);
    expect(merged.marginsMm).toBe(defaultSettings.marginsMm);
  });

  it('round-trips through a serialized storage payload', () => {
    const patched = { ...defaultSettings, includeToolUse: false, marginsMm: 25, strideS: 2_000, theme: 'light' as const };
    const stored = JSON.parse(JSON.stringify(patched)) as unknown;
    expect(mergeSettings(stored)).toEqual(patched);
  });

  it('B2+: maps each conversation source to its panel theme key', () => {
    // Claude family collapses to 'chat'; adapters map to themselves; unknown is default ('').
    expect(panelSourceTheme('chat')).toBe('chat');
    expect(panelSourceTheme('shared')).toBe('chat');
    expect(panelSourceTheme('project')).toBe('chat');
    expect(panelSourceTheme('cowork')).toBe('chat');
    expect(panelSourceTheme('chatgpt')).toBe('chatgpt');
    expect(panelSourceTheme('gemini')).toBe('gemini');
    expect(panelSourceTheme('copilot')).toBe('copilot');
    expect(panelSourceTheme('unknown')).toBe('');
  });

  it('B2+: panel.css defines light + dark per-source palettes for every panel theme key', () => {
    // Contract test: the panel CSS must carry a dark palette block and a light
    // palette block for each [data-source] key the panel can set.
    const css = readFileSync(join(import.meta.dirname, '../public/panel.css'), 'utf8');
    for (const key of ['chatgpt', 'gemini', 'copilot'] as const) {
      expect(css, `dark palette for ${key}`).toContain(`[data-source='${key}'] {`);
      expect(css, `light palette for ${key}`).toContain(`[data-theme='light'][data-source='${key}'] {`);
      // Each palette must drive the accent the shared controls consume.
      expect(css, `accent var for ${key}`).toMatch(
        new RegExp(`\\[data-(theme='light')?\\]?\\[data-source='${key}'\\][^{]*\\{[^}]*--accent:`),
      );
    }
    // The default (Claude) palette stays accent-driven too.
    expect(css).toContain('--accent:       #e8754a');
  });

  it('2.6: hydrates includeConversationLink/includeTimestamps and keeps them boolean-only', () => {
    const merged = mergeSettings({ includeConversationLink: false, includeTimestamps: false });
    expect(merged.includeConversationLink).toBe(false);
    expect(merged.includeTimestamps).toBe(false);
    // Non-boolean values fall back to defaults.
    const junk = mergeSettings({ includeConversationLink: 'yes', includeTimestamps: 1 });
    expect(junk.includeConversationLink).toBe(true);
    expect(junk.includeTimestamps).toBe(true);
    expect(mergeSettings(undefined).includeConversationLink).toBe(true);
  });

  it('B2: validates filenameTemplate — length, path separators, fallback', () => {
    expect(mergeSettings({ filenameTemplate: '{title}-{date}' }).filenameTemplate).toBe('{title}-{date}');
    expect(mergeSettings({ filenameTemplate: 'x'.repeat(81) }).filenameTemplate).toBe(defaultSettings.filenameTemplate);
    expect(mergeSettings({ filenameTemplate: 'bad/../path' }).filenameTemplate).toBe(defaultSettings.filenameTemplate);
    expect(mergeSettings({ filenameTemplate: 'bad\\slash' }).filenameTemplate).toBe(defaultSettings.filenameTemplate);
    expect(mergeSettings({ filenameTemplate: 42 }).filenameTemplate).toBe(defaultSettings.filenameTemplate);
  });
});
