import { describe, expect, it } from 'vitest';

import { exportHtml, escapeHtml } from '../src/export/html.ts';
import { defaultExportOptions, type ExportOptions } from '../src/export/options.ts';
import type { Conversation } from '../src/model.ts';

const OFF: ExportOptions = { ...defaultExportOptions, includeThinking: false, includeSearchSources: false };

it('offline HTML omits remote images and keeps embedded raster images', () => {
  const output = exportHtml({
    id: 'offline',
    source: 'chatgpt',
    title: 'Offline',
    messages: [{
      id: 'm1', role: 'assistant', parts: [
        { kind: 'image', src: 'https://example.test/remote.png', alt: 'remote' },
        { kind: 'image', src: 'data:image/png;base64,AAAA', alt: 'embedded' },
      ],
    }],
  }, { ...defaultExportOptions, offlineHtml: true });
  expect(output).not.toContain('example.test');
  expect(output).toContain('data:image/png;base64,AAAA');
  expect(output).toContain('Content-Security-Policy');
});

const conv: Conversation = {
  id: 'h1',
  title: 'HTML <golden> & "friends"',
  source: 'chat',
  createdAt: '2026-09-25',
  messages: [
    { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'Write <script>alert(1)</script> for me' }] },
    {
      id: 'a0',
      role: 'assistant',
      parts: [
        { kind: 'text', text: 'Sure.' },
        { kind: 'code', lang: 'ts', body: 'const x: number = 1; // answer' },
        { kind: 'table', header: ['a', 'b'], rows: [['1', '2']] },
        { kind: 'thinking', text: 'hidden reasoning' },
        { kind: 'searchSource', title: 'Docs', url: 'https://example.com' },
      ],
    },
  ],
};

describe('Phase C1: HTML export', () => {
  it('escapes all dynamic content — no raw script survives', () => {
    const html = exportHtml(conv);
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('HTML &lt;golden&gt; &amp; &quot;friends&quot;');
  });

  it('is a self-contained document: doctype, inline style, no external refs, no scripts', () => {
    const html = exportHtml(conv);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<style>');
    expect(html).not.toMatch(/<script/);
    expect(html).not.toMatch(/<link\s/);
    expect(html).not.toMatch(/src="https?:/);
  });

  it('emits highlight tokens for ts keywords and comments', () => {
    const html = exportHtml(conv);
    expect(html).toContain('tok-kw'); // const
    expect(html).toContain('tok-com'); // // answer
  });

  it('renders plain (escaped) code for unknown languages', () => {
    const c: Conversation = {
      ...conv,
      messages: [{ id: 'a', role: 'assistant', parts: [{ kind: 'code', lang: 'brainfuck', body: '++[--]<' }] }],
    };
    const html = exportHtml(c);
    const code = /<code data-lang="brainfuck">([\s\S]*?)<\/code>/.exec(html)?.[1] ?? '';
    expect(code).not.toContain('tok-kw');
    expect(code).toContain('++[--]&lt;');
  });

  it('honors toggles: thinking and search sources dropped', () => {
    const html = exportHtml(conv, OFF);
    expect(html).not.toContain('hidden reasoning');
    expect(html).not.toContain('example.com');
    expect(html).toContain('const');
  });

  it('applies the per-platform theme: each source carries its own accent', () => {
    const themes: Record<string, { accent: string; name: string }> = {
      chat: { accent: '#d97757', name: 'Claude' },
      chatgpt: { accent: '#10a37f', name: 'ChatGPT' },
      gemini: { accent: '#1a73e8', name: 'Gemini' },
      copilot: { accent: '#0f6cbd', name: 'Copilot' },
    };
    for (const [source, expected] of Object.entries(themes)) {
      const html = exportHtml({ ...conv, source: source as Conversation['source'] });
      expect(html).toContain(`--aice-accent:${expected.accent}`);
      expect(html).toContain(`<span class="source-badge">${expected.name}</span>`);
    }
  });

  it('user message rows are tinted with the theme accent via border-left', () => {
    const html = exportHtml({ ...conv, source: 'gemini' });
    expect(html).toMatch(/section\.msg\.user\{background:[^}]*border-left-color:#1a73e8\}/);
  });

  it('colorScheme=dark renders the dark palette per source (2.5)', () => {
    const dark = exportHtml(conv, { ...defaultExportOptions, colorScheme: 'dark' });
    // Claude dark surface + adjusted accent.
    expect(dark).toContain('background:#1a1917');
    expect(dark).toContain('--aice-accent:#e8956f');
    expect(dark).toContain('color-scheme:dark');
    // Badge identity survives.
    expect(dark).toContain('<span class="source-badge">Claude</span>');
    const light = exportHtml(conv, { ...defaultExportOptions, colorScheme: 'light' });
    expect(light).toContain('background:#faf9f5');
    expect(light).not.toContain('color-scheme:dark');
  });

  it('every source has a distinct dark palette (2.5)', () => {
    for (const source of ['chat', 'chatgpt', 'gemini', 'copilot'] as const) {
      const dark = exportHtml({ ...conv, source }, { ...defaultExportOptions, colorScheme: 'dark' });
      expect(dark, source).toContain('color-scheme:dark');
      // Dark surfaces must not contain the light-mode body background.
      expect(dark, source).not.toContain('background:#faf9f5');
      expect(dark, source).not.toContain('background:#ffffff');
    }
  });
});

describe('escapeHtml', () => {
  it('escapes the dangerous five', () => {
    expect(escapeHtml('<>&"\'')).toBe('&lt;&gt;&amp;&quot;\'');
  });
});
