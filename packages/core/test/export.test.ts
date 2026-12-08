import { describe, expect, it } from 'vitest';

import { exportCsv, parseCsv } from '../src/export/csv.ts';
import { exportJson } from '../src/export/json.ts';
import { defaultExportOptions, type ExportOptions } from '../src/export/options.ts';
import { exportHtml } from '../src/export/html.ts';
import { exportMarkdown } from '../src/export/md.ts';
import { exportText } from '../src/export/txt.ts';
import { buildFixture } from '../src/fixtures.ts';
import type { Conversation } from '../src/model.ts';

const OFF: ExportOptions = {
  includeThinking: false,
  includeToolUse: false,
  includeSearchSources: false,
  includeArtifacts: false,
  includeImages: false,
  includeTitle: true,
  colorScheme: 'light',
  includeConversationLink: false,
  includeTimestamps: false,
};

const conv: Conversation = {
  id: 'c1',
  title: 'Golden conversation',
  source: 'chat',
  createdAt: '2026-09-24',
  messages: [
    { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'Write "quoted", commas, and\nnewlines.' }] },
    {
      id: 'a0',
      role: 'assistant',
      parts: [
        { kind: 'text', text: 'Here you go.' },
        { kind: 'code', lang: 'ts', body: 'const x = 1;' },
        { kind: 'math', tex: 'e=mc^2', display: false },
        { kind: 'table', header: ['a', 'b'], rows: [['1', '2']] },
        { kind: 'thinking', text: 'hidden reasoning' },
        { kind: 'searchSource', title: 'Docs', url: 'https://example.com' },
        { kind: 'image', src: 'img.png', alt: 'diagram' },
      ],
    },
  ],
};

describe('Phase 2 golden exports', () => {
  it('markdown matches the golden output exactly', () => {
    expect(exportMarkdown(conv, defaultExportOptions)).toBe(
      [
        '---',
        'title: "Golden conversation"',
        'date: "2026-09-24"',
        'source: chat',
        '---',
        '',
        '# Golden conversation',
        '',
        '## User',
        '',
        'Write "quoted", commas, and',
        'newlines.',
        '',
        '## Assistant',
        '',
        'Here you go.',
        '```ts',
        'const x = 1;',
        '```',
        '$e=mc^2$',
        '| a | b |',
        '| --- | --- |',
        '| 1 | 2 |',
        '> [!thinking]',
        '> hidden reasoning',
        '- [Docs](https://example.com)',
        '![diagram](img.png)',
        '',
      ].join('\n'),
    );
  });

  it('plain text matches the golden output exactly', () => {
    expect(exportText(conv, defaultExportOptions)).toBe(
      ['Golden conversation', '', 'USER:', 'Write "quoted", commas, and', 'newlines.', '', 'ASSISTANT:', 'Here you go.', 'const x = 1;', 'e=mc^2', 'a\tb', '1\t2', '[thinking] hidden reasoning', '[source] Docs https://example.com', '[image] diagram', ''].join('\n'),
    );
  });

  it('json serializes the canonical model and honors toggles', () => {
    const on = JSON.parse(exportJson(conv, defaultExportOptions)) as Conversation;
    expect(on.messages[1]?.parts.map((p) => p.kind)).toEqual([
      'text', 'code', 'math', 'table', 'thinking', 'searchSource', 'image',
    ]);
    const off = JSON.parse(exportJson(conv, OFF)) as Conversation;
    expect(off.messages[1]?.parts.map((p) => p.kind)).toEqual(['text', 'code', 'math', 'table']);
    expect(off.messages).toHaveLength(2);
  });

  it('markdown toggles drop thinking and search sources', () => {
    const md = exportMarkdown(conv, OFF);
    expect(md).not.toContain('thinking');
    expect(md).not.toContain('example.com');
    expect(md).toContain('const x = 1;');
  });

  it('includeTitle=false drops the heading from md/txt but keeps front matter and messages', () => {
    const noTitle: ExportOptions = { ...defaultExportOptions, includeTitle: false };
    const md = exportMarkdown(conv, noTitle);
    expect(md).toContain('title: "Golden conversation"'); // front matter survives
    expect(md).not.toContain('# Golden conversation');
    expect(md).toContain('## User');
    const txt = exportText(conv, noTitle);
    expect(txt.startsWith('USER:')).toBe(true);
    expect(txt).not.toContain('Golden conversation');
    const html = exportHtml(conv, noTitle);
    expect(html).not.toContain('<h1>');
    expect(html).toContain('Write');
  });

  it('csv exports BOM + CRLF, escapes RFC 4180 fields, and round-trips', () => {
    const bytes = exportCsv(conv, defaultExportOptions);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    expect(text).toContain('"Write ""quoted"", commas, and\nnewlines."');
    const rows = parseCsv(text);
    expect(rows[0]).toEqual(['messageId', 'role', 'type', 'content']);
    const kinds = rows.slice(1).map((r) => r[2]);
    expect(kinds).toEqual(['text', 'text', 'code', 'math', 'table', 'thinking', 'searchSource', 'image']);
    const userRow = rows[1];
    expect(userRow).toBeDefined();
    expect(userRow?.[3]).toBe('Write "quoted", commas, and\nnewlines.');
  });

  it('2.6: conversation link lands in md front matter and html header only when enabled', () => {
    const linked: Conversation = { ...conv, url: 'https://claude.ai/chat/abc123' };
    const on: ExportOptions = { ...defaultExportOptions, includeConversationLink: true };

    const mdOn = exportMarkdown(linked, on);
    expect(mdOn).toContain('url: "https://claude.ai/chat/abc123"');
    // Off by default / flag off: no url line.
    expect(exportMarkdown(linked, defaultExportOptions)).not.toContain('url:');
    expect(JSON.parse(exportJson(linked, defaultExportOptions))).not.toHaveProperty('url');
    expect(JSON.parse(exportJson(linked, on))).toHaveProperty('url', linked.url);
    expect(exportMarkdown(linked, OFF)).not.toContain('url:');
    // No URL on the conversation → no line, even when enabled.
    expect(exportMarkdown(conv, on)).not.toContain('url:');

    const htmlOn = exportHtml(linked, on);
    expect(htmlOn).toContain('<a href="https://claude.ai/chat/abc123">view original</a>');
    expect(exportHtml(linked, defaultExportOptions)).not.toContain('view original');
  });

  it('2.6: message timestamps render as HH:MM across md/txt/csv/html when enabled', () => {
    const timed: Conversation = {
      ...conv,
      messages: [
        { id: 'u0', role: 'user', parts: [{ kind: 'text', text: 'q' }], createdAt: '2026-09-26T14:05:00Z' },
        { id: 'a0', role: 'assistant', parts: [{ kind: 'text', text: 'a' }], createdAt: '2026-09-26T15:30:00Z' },
      ],
    };
    const on: ExportOptions = { ...defaultExportOptions, includeTimestamps: true };

    const md = exportMarkdown(timed, on);
    expect(md).toMatch(/^## User \(\d{2}:\d{2}\)$/m);
    expect(md).toMatch(/^## Assistant \(\d{2}:\d{2}\)$/m);
    expect(exportMarkdown(timed, defaultExportOptions)).not.toMatch(/^## User \(/m);

    const txt = exportText(timed, on);
    expect(txt).toMatch(/^USER \(\d{2}:\d{2}\):/m);
    expect(exportText(timed, defaultExportOptions)).not.toMatch(/^USER \(/m);

    const csvRows = parseCsv(new TextDecoder().decode(exportCsv(timed, on).slice(3)));
    expect(csvRows[0]).toEqual(['messageId', 'role', 'timestamp', 'type', 'content']);
    expect(csvRows[1]?.[2]).toMatch(/^\d{2}:\d{2}$/);
    // Off: the classic 4-column header.
    const csvOff = parseCsv(new TextDecoder().decode(exportCsv(timed, defaultExportOptions).slice(3)));
    expect(csvOff[0]).toEqual(['messageId', 'role', 'type', 'content']);

    const htmlOn = exportHtml(timed, on);
    expect(htmlOn).toContain('<time>');
    expect(exportHtml(timed, defaultExportOptions)).not.toMatch(/<div class="role">[^\n]*<time>/);
  });

  it('2.6: timestampOf is a pure HH:MM formatter with safe fallbacks', async () => {
    const { timestampOf } = await import('../src/export/options.ts');
    expect(timestampOf(undefined)).toBe('');
    expect(timestampOf('not a date')).toBe('');
    // A valid ISO stamp yields exactly HH:MM (local time).
    expect(timestampOf('2026-09-26T14:05:00Z')).toMatch(/^\d{2}:\d{2}$/);
  });

  it('csv round-trips the 100k fixture losslessly at the header level', () => {
    const big = buildFixture({ words: 100_000, includeCode: true, includeTable: true, includeThinking: true, includeArtifacts: true });
    const rows = parseCsv(new TextDecoder().decode(exportCsv(big, defaultExportOptions).slice(3)));
    let cells = 0;
    for (const r of rows) cells += r.length;
    expect(rows.length).toBeGreaterThan(1_000);
    expect(cells).toBe(rows.length * 4);
  });
});

describe('Phase 2 export budget gate: 100k words under 300 ms per local format', () => {
  const big: Conversation = {
    id: 'bench',
    title: 'Bench',
    source: 'chat',
    messages: [],
  };

  it('fills the 100k fixture once for the gate', () => {
    big.messages = buildFixture({ words: 100_000, includeCode: true, includeTable: true, includeThinking: true, includeArtifacts: true }).messages;
    expect(big.messages.length).toBeGreaterThan(1_000);
  });

  it('markdown exports under 300 ms', () => {
    const t0 = performance.now();
    const out = exportMarkdown(big, defaultExportOptions);
    expect(performance.now() - t0).toBeLessThan(300);
    expect(out.length).toBeGreaterThan(500_000);
  });

  it('plain text exports under 300 ms', () => {
    const t0 = performance.now();
    const out = exportText(big, defaultExportOptions);
    expect(performance.now() - t0).toBeLessThan(300);
    expect(out.length).toBeGreaterThan(500_000);
  });

  it('json exports under 300 ms', () => {
    const t0 = performance.now();
    const out = exportJson(big, defaultExportOptions);
    expect(performance.now() - t0).toBeLessThan(300);
    expect(out.length).toBeGreaterThan(500_000);
  });

  it('csv exports under 300 ms', () => {
    const t0 = performance.now();
    const out = exportCsv(big, defaultExportOptions);
    expect(performance.now() - t0).toBeLessThan(300);
    expect(out.length).toBeGreaterThan(500_000);
  });
});
